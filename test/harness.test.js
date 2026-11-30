// Runs the real userscript logic against a fake copy of the game's page objects.
// Usage: node test/harness.test.js
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'tw-autofarm.user.js');

// ---------------------------------------------------------------- fake game
const ITEMS = { 2101: 'Berries', 2102: 'Sugar', 2103: 'T-Bone-Steak', 2104: 'Union flag', 2105: 'Black headband', 2106: 'Cotton' };
const HOME = { town_id: 55, x: 1100, y: 1000, name: 'Hometown' };

function dur(duration, cost, xp, money, items) {
  return { duration, cost, xp, money, luck: 0, items: (items || []).map(([id, prop]) => ({ itemid: id * 1000, prop, probBonus: 0, random: false })) };
}
const JOBS = {
  // id: [name, groupid, malus, workIndex durations, jobSkillPoints]
  1: ['Picking berries', 11, 0, [dur(15, 1, 2, 1, [[2101, 3]]), dur(600, 5, 15, 8, [[2101, 40]]), dur(3600, 12, 40, 20, [[2101, 150]])], 20],
  2: ['Sugar cane', 12, 5, [dur(15, 1, 3, 1, [[2102, 2]]), dur(600, 5, 20, 9, [[2102, 30]]), dur(3600, 12, 50, 25, [[2102, 100]])], 30],
  3: ['Hunting turkey', 13, 10, [dur(15, 1, 4, 2), dur(600, 5, 25, 10), dur(3600, 12, 60, 30)], 40], // drops T-bone only via JobList
  4: ['Gold prospecting', 14, 15, [dur(15, 1, 30, 5), dur(600, 5, 150, 20), dur(3600, 12, 400, 50)], 60], // best XP, far away
  5: ['Guarding the fort', 15, 5, [dur(15, 1, 3, 1), dur(600, 5, 22, 9), dur(3600, 12, 55, 22)], 30],
  6: ['Bank robbery', 16, 900, [dur(15, 1, 99, 99), dur(600, 5, 999, 999), dur(3600, 12, 9999, 9999)], 10], // not doable
  7: ['Tending cotton', 17, 0, [dur(15, 1, 10, 3, [[2106, 5]]), dur(600, 5, 70, 15, [[2106, 50]]), dur(3600, 12, 180, 40, [[2106, 200]])], 25], // good XP, near
};
const GROUPS = {
  11: [[1050, 1000], [3000, 3000]],
  12: [[1000, 1080]],
  13: [[900, 1000]],
  14: [[9000, 9000]], // 2 h+ away
  15: [[1200, 1200]],
  16: [[1010, 1010]],
  17: [[1020, 1000]],
};

function makeGame() {
  const calls = [];
  let qid = 100;
  const bag = {};
  const g = {
    calls,
    bag,
    quests: [],
    hotel: { hotel_level: 3, own_hotel: true, rooms: { cubby: { level: 1, available: true, free: true }, bedroom: { level: 2, available: true, free: true }, hotel_room: { level: 3, available: true, free: true } } },
    reloads: 0,
    itemDefs: {}, // full item id -> ItemManager item (recipes, products with prices, clothes)
    bagList: false, // true: Bag.items_by_id lists the bag (selling, report)
    learned: [], // crafting: [{item_id, last_craft}]
    worn: {}, // slot -> item id
    bestSet: {}, // job id -> item ids (the game's best-items calculator)
    employers: {}, // quest giver key -> open quests
    presence: {}, // quest id -> {x, y}: has to be accepted standing there
    bestSkillSet: [], // the calculator's answer for skill weights without a job (duel / adventure sets)
    duelResults: [],
  };
  const Character = {
    playerId: 4242,
    level: 17,
    energy: 119,
    maxEnergy: 150,
    health: 319,
    maxHealth: 440,
    money: 33,
    position: { x: 1000, y: 1000 },
    homeTown: Object.assign({}, HOME),
    experience: 5000,
    professionId: 0,
    professionSkill: 0,
    setMoney(v) {
      this.money = v;
    },
    setProfessionSkill(v) {
      this.professionSkill = v;
    },
    setHealth(v) {
      this.health = v;
    },
    setEnergy(v) {
      this.energy = v;
    },
  };
  const costOf = (jobId, duration) => {
    const d = JOBS[jobId][3].find((x) => x.duration === duration);
    return d ? d.cost : 0;
  };
  const TaskQueue = {
    queue: [],
    add(task) {
      const list = Array.isArray(task) ? task : [task];
      for (const t of list) {
        if (g.maxQueue && this.queue.length >= g.maxQueue) continue; // the game's real limit
        if (g.refuse && g.refuse(t)) continue;
        if (t.type === 'job') {
          const c = costOf(t.data.job.id, t.data.duration);
          if (Character.energy < c) continue; // the server refuses
          Character.energy -= c;
        } else if (t.type === 'build') {
          const c = Math.ceil((12 * t.data.duration) / 3600);
          if (Character.energy < c) continue;
          Character.energy -= c;
        }
        t.queueId = ++qid;
        this.queue.push(t);
        calls.push(['add', t.type, t.data]);
      }
    },
  };
  function TaskJob(jobId, x, y, duration) {
    return { type: 'job', data: { job: { id: Number(jobId) }, duration, x, y }, wayData: { x, y } };
  }
  function TaskSleep(townId, room) {
    return { type: 'sleep', data: { town_id: townId, room }, wayData: { x: HOME.x, y: HOME.y } };
  }
  function TaskBuild(x, y, building, duration, deposit) {
    return { type: 'build', data: { x, y, building_key: building, duration, deposit }, wayData: { x, y } };
  }
  function TaskWalk(unitId, type, x, y) {
    return { type: 'walk', post: { unitId, type, x, y, taskType: 'walk' }, data: { unitId, type }, wayData: { x: x || HOME.x, y: y || HOME.y } };
  }
  const workIndex = () => {
    const jobs = {};
    for (const [id, j] of Object.entries(JOBS)) jobs[id] = { id: Number(id), jobSkillPoints: (g.jsp || {})[id] != null ? g.jsp[id] : j[4], motivation: 1, durations: j[3] };
    return { error: false, jobs };
  };
  const Ajax = {
    remoteCallMode(win, action, params, cb) {
      calls.push(['mode', win, action, params]);
      if (win === 'work' && action === 'index') return cb(workIndex());
      if (win === 'building_quest' && action === 'get_open_quests') return cb({ quests: g.quests, capacity: 30 });
      if (win === 'building_quest' && action === '') return cb({ questEmployer: g.saloon || [] });
      if (win === 'building_hotel') return cb(g.hotel);
      if (win === 'building_bank' && action === 'get_data') return cb(g.fees && g.fees[params.town_id] != null ? { deposit_fee: g.fees[params.town_id], town_name: 'town ' + params.town_id } : { error: true, msg: 'no bank' });
      if (win === 'job' && action === 'job') return cb({ danger: (g.danger || {})[params.jobId] || 0 });
      if (win === 'skill' && action === 'overview') return cb(g.skills || { error: true, msg: 'no skills here' });
      if (/^building_(tailor|general|gunsmith)&town_id=/.test(win)) return cb((g.shops || {})[win.split('&')[0].replace('building_', '')] || { trader_inv: [], charge: 1 });
      if (win === 'cityhall_build' && action === 'build') return cb(g.construction ? Object.assign({ build_key: params.building }, g.construction) : { error: true, msg: 'no construction' });
      cb({ error: true, msg: 'unknown ' + win + '/' + action });
    },
    remoteCall(win, action, params, cb) {
      calls.push(['call', win, action, params]);
      if (win === 'task' && action === 'cancel') {
        TaskQueue.queue.shift();
        return cb({ tasks: { 0: {} }, queue: [] });
      }
      if (win === 'building_bank' && action === 'deposit') {
        return cb({ error: false, deposit: 1000 + params.amount, own_money: Character.money - params.amount, fee: Math.ceil(params.amount * 0.05) });
      }
      if (win === 'building_bank' && action === 'city_deposit') {
        Character.money -= params.amount;
        return cb({ error: false });
      }
      if (win === 'quest' && action === 'finish_quest') return cb({ error: false, msg: 'ok' });
      if (win === 'quest_employer') return cb({ employer: { key: params.employer, name: (g.locNames || {})[params.employer], open: g.employers[params.employer] || g.employerOpen || [] } });
      if (win === 'quest' && action === 'accept_quest') {
        const at = g.presence[params.quest_id];
        if (at && !(Character.position.x === at.x && Character.position.y === at.y)) return cb({ error: true, msg: 'You have to be present to accept this quest.' });
        return cb({ error: false });
      }
      if (win === 'building_cityhall' && action === '') return cb({ buildings: g.townhall || [] });
      if (win === 'duel' && action === 'search_op') return cb({ oplist: { pclist: g.opponents || [] } });
      if (win === 'duel' && action === 'get_data') return cb(g.duelData || { error: true, msg: 'no duels here' });
      if (win === 'duel' && action === 'duel_npc') {
        const r = g.duelResults.shift();
        Character.health = r.health;
        return cb(r);
      }
      if (win === 'crafting' && action === '') return cb({ recipes_content: g.learned, profession_skill: Character.professionSkill, profession_maxskill: 600 });
      if (win === 'crafting' && action === 'start_craft') {
        const r = g.itemDefs[params.recipe_id];
        for (const x of r.resources) {
          if ((bag[x.item] || 0) < x.count * params.amount) return cb({ error: true, msg: 'Not enough resources' });
        }
        for (const x of r.resources) bag[x.item] -= x.count * params.amount;
        bag[r.craftitem] = (bag[r.craftitem] || 0) + params.amount;
        Character.professionSkill += params.amount;
        return cb({ error: false, msg: { profession_skill: Character.professionSkill, count: params.amount, msg: 'Crafted' } });
      }
      if (win === 'loginbonus' && action === 'collect') {
        if (g.bonusTaken) return cb({ error: true, msg: 'already collected' });
        g.bonusTaken = true;
        return cb({ error: false, rewards: { xp: 120 } });
      }
      if (win === 'itemuse' && action === 'use_item') {
        const res = (g.useResults || {})[params.item_id] || { items: [] };
        bag[params.item_id] -= 1;
        const changes = [];
        for (const x of res.items) {
          bag[x.item_id] = (bag[x.item_id] || 0) + x.count;
          changes.push({ item_id: x.item_id, count: bag[x.item_id] });
        }
        if (res.learn) g.learned.push({ item_id: params.item_id, last_craft: null });
        return cb({ error: false, msg: { changes, effects: [{ type: 'content', items: res.items }] } });
      }
      if (win === 'skill' && action === 'save_skill_changes') {
        g.skillSaved = JSON.parse(params.data);
        return cb({ error: false, msg: 'saved' });
      }
      if (/^building_(tailor|gunsmith)$/.test(win) && action === 'buy') {
        bag[params.item_id] = (bag[params.item_id] || 0) + 1;
        Character.money -= g.itemDefs[params.item_id].price;
        return cb({ error: false, changes: [] });
      }
      if (win === 'building_market' && action === 'search') {
        const src = params.direction_buy ? g.marketBuy || [] : g.market || [];
        return cb({ error: false, msg: { search_result: src.filter((o) => (!params.pattern || ItemManager.get(o.item_id).name === params.pattern) && (!params.type || ItemManager.get(o.item_id).type === params.type)) } });
      }
      if (win === 'building_market' && action === 'bid') {
        const src = (params.direction === 'BUY' ? g.marketBuy : g.market) || [];
        const o = src.find((x) => x.market_offer_id === params.market_offer_id);
        if (params.direction === 'BUY') {
          bag[o.item_id] -= o.item_count;
          Character.money += o.max_price;
        } else g.pickup = (g.pickup || []).concat([o]);
        return cb({ error: false, msg: { instantBuy: true } });
      }
      if (win === 'building_market' && action === 'fetch_all') {
        for (const o of g.pickup || []) bag[o.item_id] = (bag[o.item_id] || 0) + o.item_count;
        g.pickup = [];
        return cb({ error: false, msg: { money: 0 } });
      }
      if (win === 'building_market' && action === 'putup') return cb({ error: false, msg: { costs: 3 } });
      if (win === 'building_general' && action === 'sell') {
        const it = g.itemDefs[params.item_id];
        bag[params.item_id] -= params.count;
        Character.money += params.count * it.sell_price;
        return cb({ error: false, money: Character.money });
      }
      cb({ error: true, msg: 'unknown' });
    },
    get(win, action, params, cb) {
      calls.push(['get', win, action, params]);
      if (win === 'map' && action === 'get_minimap') return cb({ job_groups: GROUPS, towns: g.towns || {}, quest_locations: g.questLocs || {} });
      cb({ error: true });
    },
  };
  const JobList = {
    getJobById: (id) => (JOBS[id] ? { id: Number(id), name: JOBS[id][0], groupid: JOBS[id][1], malus: JOBS[id][2], skills: { aim: 1, reflex: 1 } } : undefined),
    getJobsIdsByItemId: (itemId) => (itemId === 2103000 ? [3] : []),
  };
  const ItemManager = {
    get: (id) => {
      if (g.itemDefs[id]) return g.itemDefs[id];
      if (g.strictItems && id < 100000) throw new Error('unknown item ' + id); // like the live game for base ids
      return { name: ITEMS[Math.floor(id / 1000)] || 'item' };
    },
  };
  const invItem = (k) => ({ obj: Object.assign({ item_id: Number(k) }, ItemManager.get(Number(k))), inv_id: 900000 + (Number(k) % 100000), getCount: () => bag[k] || 0 });
  const Bag = {
    getItemCount: (id) => bag[id] || 0,
    getItemByItemId: (id) => (bag[id] > 0 ? invItem(id) : null),
    getLastInvId: () => 777,
  };
  Object.defineProperty(Bag, 'items_by_id', {
    get() {
      if (!g.bagList) return undefined;
      const o = {};
      for (const k of Object.keys(bag)) if (bag[k] > 0) o[k] = invItem(k);
      return o;
    },
  });
  const Wear = {
    get: (slot) => (g.worn[slot] ? { obj: { item_id: g.worn[slot] } } : null),
    carry(bi) {
      const id = bi.obj.item_id;
      const slot = ItemManager.get(id).type;
      const old = g.worn[slot];
      if (old) bag[old] = (bag[old] || 0) + 1;
      bag[id] -= 1;
      g.worn[slot] = id;
      calls.push(['carry', id]);
    },
  };
  const west = { item: { Calculator: { getBestSet: (skills, jobId) => ({ getItems: () => (jobId ? g.bestSet[jobId] || [] : g.bestSkillSet) }) } } };
  const GameMap = { calcWayTime: (a, b) => Math.hypot(a.x - b.x, a.y - b.y) }; // 1 s per pixel
  Object.assign(g, { Character, TaskQueue, TaskJob, TaskSleep, TaskWalk, TaskBuild, Ajax, JobList, Bag, ItemManager, GameMap, Wear, west });
  return g;
}

const memStore = {};
function boot(setup, presaved) {
  const g = makeGame();
  if (setup) setup(g);
  for (const k of Object.keys(memStore)) delete memStore[k];
  if (presaved) memStore['TWAF:en13.the-west.net:4242'] = JSON.stringify(presaved);
  Object.assign(globalThis, {
    window: globalThis,
    __TWAF_TEST__: true,
    TWAF: undefined,
    location: { host: 'en13.the-west.net', reload: () => g.reloads++ },
    localStorage: { getItem: (k) => (k in memStore ? memStore[k] : null), setItem: (k, v) => (memStore[k] = String(v)), removeItem: (k) => delete memStore[k] },
    Game: { version: 'test', travelSpeed: 1 },
    Premium: { hasBonus: () => false },
    UserMessage: function () {
      return { show() {} };
    },
    Character: g.Character,
    TaskQueue: g.TaskQueue,
    TaskJob: g.TaskJob,
    TaskSleep: g.TaskSleep,
    TaskWalk: g.TaskWalk,
    TaskBuild: g.TaskBuild,
    Ajax: g.Ajax,
    JobList: g.JobList,
    Bag: g.Bag,
    ItemManager: g.ItemManager,
    GameMap: g.GameMap,
    Wear: g.Wear,
    west: g.west,
  });
  delete require.cache[SCRIPT];
  // Load the userscript; the wrapper stores the page function in window.__TWAF_MAIN__ in test mode.
  new Function(fs.readFileSync(SCRIPT, 'utf8'))();
  globalThis.__TWAF_MAIN__();
  const T = globalThis.TWAF;
  T.state.running = true;
  T.state.settings.tickSeconds = 1;
  T.state.settings.addTimeoutSec = 1;
  T.state.settings.farNight = false; // tests must not depend on the time of day
  T.state.settings.meetHourUtc = -1; // (the daily meeting neither)
  // The public copy ships with the helper off and unnamed; the helper tests run with one named HelperChar.
  Object.assign(T.state.settings, { helperAsk: true, helperName: "HelperChar" });
  // Crafting is off by default since v1.4 (quests only); the crafting tests switch it back on.
  if (g.craftOn) Object.assign(T.state.settings, { autoCraft: true, farmMaterials: true, craftSharePct: 25, learnRecipes: true });
  return { g, T };
}

function req(info, type, id, count, solved) {
  return { solved: !!solved, info, jsInfo: type ? { type, id, count } : null };
}
const QUESTS = [
  { id: 1, title: 'The right outfit (Unforgiven)', accepted: true, finishable: false, requirements: [req('Equip Black headband 0/1', 'wear_changed', 2105000, 1)] },
  { id: 2, title: "Union flag (Henry's Birthday)", accepted: true, finishable: false, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1)] },
  { id: 3, title: 'Juicy steaks (Well organized)', accepted: true, finishable: false, requirements: [req('T-Bone-Steak 0/5', 'inventory_changed', 2103000, 5)] },
  { id: 4, title: 'There is something to celebrate I (How ...)', accepted: true, finishable: false, requirements: [req('Berries 0/3', 'inventory_changed', 2101000, 3), req('Sugar 0/3', 'inventory_changed', 2102000, 3)] },
  { id: 5, title: 'Bravery (The avenger)', accepted: true, finishable: false, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] },
];

const logText = (T) => T.state.log.map((l) => l.m).join('\n');
const queued = (g) => g.TaskQueue.queue.map((t) => (t.type === 'job' ? JOBS[t.data.job.id][0] + '@' + t.data.duration : t.type));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---------------------------------------------------------------- scenarios
test('quest tracker: farms quest items and the quest job, skips what a job cannot give', async () => {
  const { g, T } = boot((g) => {
    g.quests = JSON.parse(JSON.stringify(QUESTS));
    g.Character.energy = 150;
  });
  globalThis.Premium = { hasBonus: () => true }; // 9 slots, so every need fits
  T.state.settings.queueSlots = 9;
  T.state.settings.shortRunEnergy = 1; // (this test: the cheapest runs per energy)
  await T.step();
  const q = queued(g);
  assert.equal(q.length, 9, 'fills the queue: ' + q.join(', '));
  assert.equal(q.filter((x) => x === 'Hunting turkey@3600').length, 1, 'unknown drop rate: one run at a time');
  assert.ok(q.includes('Picking berries@3600'), 'berries at 1 h (best per energy): ' + q);
  assert.ok(q.includes('Sugar cane@3600'), 'sugar: ' + q);
  assert.ok(q.includes('Hunting turkey@3600'), 'T-bone via JobList fallback: ' + q);
  // "(30 minutes)": three 10 min runs (15 energy, 30 min) beat one 1 h run (12 energy, but an hour) and 15 s runs.
  assert.equal(q.filter((x) => x === 'Guarding the fort@600').length, 3, '"(30 minutes)" = 3 × 10 min, queued at once: ' + q);
  const log = logText(T);
  assert.match(log, /No job you can do drops Union flag/);
  assert.match(log, /"The right outfit \(Unforgiven\)": Equip Black headband 0\/1: looking for it in the home-town shops and market/);
  assert.doesNotMatch(log, /Do this one yourself: quest "The right outfit/);
});

test('quest items: queues just enough runs, then fills with XP grind', async () => {
  const { g, T } = boot((g) => {
    g.quests = [JSON.parse(JSON.stringify(QUESTS[3]))];
    g.bag[2102000] = 3; // sugar done already
    g.Character.energy = 150;
  });
  T.state.settings.shortRunEnergy = 1; // (this test: the cheapest runs per energy)
  await T.step();
  const q = queued(g);
  // Berries 1.5 per 1 h run, need 3 -> 2 runs; the rest is XP grind (best XP/energy within reach: cotton).
  assert.deepEqual(q.filter((x) => x.startsWith('Picking berries')).length, 2, q.join(', '));
  assert.ok(q.slice(2).every((x) => x.startsWith('Tending cotton')), 'XP filler: ' + q.join(', '));
  assert.ok(!q.some((x) => x.startsWith('Gold prospecting')), 'far job excluded by max travel');
  assert.ok(!q.some((x) => x.startsWith('Bank robbery')), 'job without labor points excluded');
});

test('out of energy: sleeps at the home-town hotel in the best room', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 3));
  await T.step();
  const last = g.calls.filter((c) => c[0] === 'add').pop();
  assert.equal(last[1], 'sleep');
  assert.deepEqual(last[2], { town_id: 55, room: 'hotel_room' });
  await T.step(); // nothing more while a sleep is queued
  assert.equal(g.TaskQueue.queue.length, 1);
});

test('sleeping: waits, then wakes at the target with the game\'s cancel request', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 3));
  await T.step();
  g.Character.energy = 100; // 67 % < 95 %
  await T.step();
  assert.equal(g.calls.filter((c) => c[1] === 'task' && c[2] === 'cancel').length, 0, 'still sleeping');
  g.Character.energy = 145;
  g.Character.health = 430;
  await T.step();
  const cancel = g.calls.find((c) => c[1] === 'task' && c[2] === 'cancel');
  assert.ok(cancel, 'cancel sent');
  assert.deepEqual(cancel[3], { tasks: { 0: { queueId: 101, type: 'sleep' } } });
  assert.ok(T.state.lastReloadAt > 0, 'reload scheduled to resync the queue');
});

test('low HP: goes to sleep even with energy left', async () => {
  const { g, T } = boot((g) => (g.Character.health = 30)); // 7 % (under the 10 % default)
  await T.step();
  assert.deepEqual(queued(g), ['sleep']);
});

test('bank: deposits cash while sleeping in the home town', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 3;
    g.Character.money = 500;
  });
  await T.step(); // queues the sleep
  g.Character.position = { x: HOME.x, y: HOME.y }; // arrived, sleeping
  await T.step();
  // 10 % into the town treasury (you asked for it), the rest into your account.
  const town = g.calls.find((c) => c[1] === 'building_bank' && c[2] === 'city_deposit');
  assert.ok(town, 'town share sent');
  assert.deepEqual(town[3], { town_id: 55, amount: 50 });
  const dep = g.calls.find((c) => c[1] === 'building_bank' && c[2] === 'deposit');
  assert.ok(dep, 'deposit sent');
  assert.deepEqual(dep[3], { town_id: 55, amount: 450 });
  assert.equal(g.Character.money, 0);
  await T.step();
  assert.equal(g.calls.filter((c) => c[1] === 'building_bank').length, 2, 'only once');
  assert.match(logText(T), /Paid \$50 into the Hometown treasury \(10% of \$500\)/);
});

test('bank: no deposit outside the home town or under the limit', async () => {
  const { g, T } = boot((g) => (g.Character.money = 500));
  await T.step();
  assert.equal(g.calls.filter((c) => c[1] === 'building_bank').length, 0);
});

test('bank: walks home to deposit when over the walk limit, pauses jobs meanwhile', async () => {
  const { g, T } = boot((g) => (g.Character.money = 800));
  T.state.settings.bankWalkAbove = 600;
  await T.step();
  assert.deepEqual(queued(g), ['walk']);
  await T.step();
  assert.deepEqual(queued(g), ['walk'], 'no jobs while walking to the bank');
  g.TaskQueue.queue = [];
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T.step();
  assert.ok(g.calls.find((c) => c[1] === 'building_bank'), 'deposited on arrival');
  assert.equal(T.state.bankTrip, 0);
  assert.ok(queued(g).length > 0, 'back to work');
});

test('bank: a queue that is topped up all day still walks home (after the queued tasks); a waiting trip does not block it', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 50;
    g.Character.position = { x: 1150, y: 1000 };
  });
  T.state.settings.queueSlots = 4;
  T.state.trip = { key: 'x', x: 5000, y: 5000, name: 'Far place', when: 'away', bank: true, phase: 'wait', walks: 0, at: Date.now() };
  await T.step(); // the bot fills its queue
  assert.equal(g.TaskQueue.queue.length, 4);
  g.TaskQueue.queue.shift(); // one job done: the bot tops it up again, as it does all day
  const jobs = g.TaskQueue.queue.slice();
  g.Character.money = 56000;
  await T.step();
  const q = g.TaskQueue.queue;
  assert.deepEqual(q.slice(0, 3), jobs, 'the queued tasks are left as they are');
  assert.equal(q.length, 4);
  assert.deepEqual(q[3].data, { unitId: 55, type: 'town' }, 'the walk home goes after them');
  q.shift();
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 3, 'no new jobs, and no second walk, while heading to the bank');
  // arrived; the last deposit was a few minutes ago: it banks anyway (walked here for it)
  g.TaskQueue.queue = [];
  g.Character.position = { x: HOME.x, y: HOME.y };
  T.state.lastDepositAt = Date.now() - 3 * 60000;
  await T.step();
  assert.ok(g.calls.find((c) => c[1] === 'building_bank' && c[2] === 'deposit'), 'deposited on arrival');
  assert.equal(T.state.bankTrip, 0);
});

test('chain: job N runs -> farm item to a count -> XP grind', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 150));
  const S = T.state;
  S.settings.questPriority = false;
  S.settings.queueSlots = 9;
  S.chain = [
    { id: 'a', type: 'job', jobId: 5, duration: 'middle', stop: 'runs', runs: 2 },
    { id: 'b', type: 'item', itemId: 2106, count: 2, duration: 'auto' },
    { id: 'c', type: 'xp', metric: 'xp', duration: 'short', stop: 'forever' },
  ];
  S.idx = 0;
  g.Premium = { hasBonus: () => true };
  globalThis.Premium = g.Premium;
  await T.step();
  let q = queued(g);
  assert.deepEqual(q.slice(0, 2), ['Guarding the fort@600', 'Guarding the fort@600'], q.join(', '));
  // Cotton: 0.6 per 15 s run (best per energy, and short) -> 4 runs cover 2.
  assert.deepEqual(q.slice(2), ['Picking cotton@15', 'Picking cotton@15', 'Picking cotton@15', 'Picking cotton@15'], q.join(', '));
  // Enough cotton already queued -> the item objective waits instead of over-farming.
  assert.equal(S.idx, 1);
  g.bag[2106000] = 2;
  await T.step();
  q = queued(g);
  assert.equal(S.idx, 2, 'moved on to XP grind');
  assert.ok(q.length > 6 && q.slice(6).every((x) => x.endsWith('@15')), 'XP grind with 15 s runs: ' + q.join(', '));
});

test('chain: stops at the end when loop is off', async () => {
  const { g, T } = boot();
  T.state.settings.questPriority = false;
  T.state.loop = false;
  T.state.chain = [{ id: 'w', type: 'job', jobId: 1, duration: 'short', stop: 'runs', runs: 1 }];
  T.state.idx = 0;
  await T.step();
  assert.deepEqual(queued(g), ['Picking berries@15']);
  await T.step();
  assert.equal(T.state.running, false);
  assert.match(logText(T), /Stopping: the chain is finished/);
});

test('dry run: plans and logs, queues nothing', async () => {
  const { g, T } = boot((g) => (g.quests = JSON.parse(JSON.stringify(QUESTS))));
  T.state.settings.dryRun = true;
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 0);
  assert.match(logText(T), /\[dry run\] would queue: quest/);
});

test('auto-finish: turns in quests without a reward choice only', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y }; // saloon quests are turned in from a town
    g.quests = [
      { id: 7, title: 'Easy one', accepted: true, finishable: true, requirements: [req('Berries 3/3', 'inventory_changed', 2101000, 3, true)] },
      { id: 8, title: 'Pick a reward', accepted: true, finishable: true, questRewardsOptions: { 1: {}, 2: {} }, requirements: [] },
    ];
  });
  T.state.settings.autoFinishQuests = true;
  T.state.settings.pickFirstReward = false;
  await T.step();
  await T.step();
  const fin = g.calls.filter((c) => c[1] === 'quest' && c[2] === 'finish_quest');
  assert.equal(fin.length, 1);
  assert.deepEqual(fin[0][3], { quest_id: 7 });
  assert.match(logText(T), /"Pick a reward" is done, but you have to pick the reward yourself/);
});

test('auto-finish off: only reports quests that are ready', async () => {
  const { g, T } = boot((g) => (g.quests = [{ id: 7, title: 'Easy one', accepted: true, finishable: true, requirements: [] }]));
  T.state.settings.autoFinishQuests = false;
  await T.step();
  assert.equal(g.calls.filter((c) => c[1] === 'quest').length, 0);
  assert.match(logText(T), /Quest ready to turn in: "Easy one"/);
});

test('failing job gets blacklisted after 3 tries', async () => {
  const { g, T } = boot();
  T.state.settings.questPriority = false;
  g.TaskQueue.add = () => {}; // the game silently refuses
  for (let i = 0; i < 3; i++) await T.step();
  const bl = Object.keys(T.state.blacklist);
  assert.equal(bl.length, 1, 'one job blacklisted');
  assert.match(logText(T), /failed 3 times: skipping it for 30 minutes/);
});

test('state survives a page reload', async () => {
  const { T } = boot();
  T.state.chain.push({ id: 'z', type: 'wait', minutes: 5 });
  T.state.idx = 1;
  T._.save(true);
  const saved = JSON.parse(memStore['TWAF:en13.the-west.net:4242']);
  assert.equal(saved.idx, 1);
  assert.equal(saved.chain.length, 2);
  assert.equal(saved.running, true);
});

// ---------------------------------------------------------------- your own tasks are never touched
// Tasks queued by the player before the bot starts (like "Guarding the fort" + two corn jobs).
function userQueue(g) {
  const mk = (jobId, x, y, duration, id) => Object.assign(g.TaskJob(jobId, x, y, duration), { queueId: id });
  g.TaskQueue.queue = [mk(5, 1200, 1200, 600, 501), mk(1, 1050, 1000, 3600, 502), mk(1, 1050, 1000, 3600, 503)];
  return g.TaskQueue.queue.slice();
}
const touchedQueue = (g) => g.calls.filter((c) => c[0] === 'add' || (c[1] === 'task' && c[2] === 'cancel'));

test('your tasks queued: by default the bot waits and touches nothing', async () => {
  let mine;
  const { g, T } = boot((g) => {
    g.quests = JSON.parse(JSON.stringify(QUESTS));
    g.Character.position = { x: HOME.x, y: HOME.y }; // even standing in town with cash
    g.Character.money = 900;
    mine = userQueue(g);
  });
  T.state.settings.autoFinishQuests = true;
  for (let i = 0; i < 3; i++) await T.step();
  assert.deepEqual(touchedQueue(g), [], 'no add / cancel');
  assert.equal(g.calls.filter((c) => c[1] === 'quest').length, 0, 'no quest calls');
  // banking while standing in town is allowed: it doesn't touch the queue
  assert.equal(g.TaskQueue.queue.length, 3);
  g.TaskQueue.queue.forEach((t, i) => assert.equal(t, mine[i], 'same task, same place'));
  // Your tasks finish -> the bot takes over.
  g.TaskQueue.queue = [];
  g.Character.position = { x: 1000, y: 1000 };
  await T.step();
  assert.ok(g.TaskQueue.queue.length > 0, 'bot starts once your tasks are done');
});

test('your tasks queued, waiting turned off: bot only appends behind them', async () => {
  let mine;
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    mine = userQueue(g);
  });
  T.state.settings.waitForMyTasks = false;
  await T.step();
  const q = g.TaskQueue.queue;
  assert.equal(q.length, 4, 'one bot task in the free slot');
  mine.forEach((t, i) => assert.equal(q[i], t, 'your task ' + (i + 1) + ' untouched and first'));
  assert.equal(g.calls.filter((c) => c[1] === 'task' && c[2] === 'cancel').length, 0, 'nothing cancelled');
  assert.equal(T._.isOwnTask(q[3]), true);
  assert.equal(T._.userTasks(q).length, 3);
});

test('wake-my-sleeps off: your own sleep is never cancelled, even at full energy', async () => {
  for (const wait of [true, false]) {
    const { g, T } = boot((g) => {
      g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'hotel_room'), { queueId: 777 })];
      g.Character.energy = 150;
      g.Character.health = 440;
    });
    T.state.settings.waitForMyTasks = wait;
    T.state.settings.wakeMySleeps = false;
    for (let i = 0; i < 3; i++) await T.step();
    assert.deepEqual(touchedQueue(g), [], 'waitForMyTasks=' + wait);
    assert.equal(g.TaskQueue.queue.length, 1);
  }
});

test('the bot still recognises its own sleep after a page reload', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 3));
  await T.step(); // bot queues a sleep
  const sleep = g.TaskQueue.queue[0];
  delete sleep.__twaf; // a reload loses the in-page marker; the saved queue id remains
  g.Character.energy = 150;
  g.Character.health = 440;
  await T.step();
  assert.equal(g.calls.filter((c) => c[1] === 'task' && c[2] === 'cancel').length, 1, 'own sleep woken');
});

test('without queue ids, ownership falls back to the task signature', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 150));
  T.state.settings.questPriority = false;
  T.state.settings.queueSlots = 1;
  const realAdd = g.TaskQueue.add.bind(g.TaskQueue);
  g.TaskQueue.add = (t) => {
    realAdd(t);
    g.TaskQueue.queue.forEach((x) => delete x.queueId); // game gives no ids
  };
  await T.step();
  const botTask = g.TaskQueue.queue[0];
  delete botTask.__twaf;
  assert.equal(T._.isOwnTask(botTask), true, 'matched by signature');
  const yours = g.TaskJob(5, 1200, 1200, 600);
  assert.equal(T._.isOwnTask(yours), false, 'a different task is yours');
});

// ---------------------------------------------------------------- quest order, cross-referencing, turn-ins
const ITEMS_EXTRA = { 2107: 'Needle', 2108: 'Thread' };
Object.assign(ITEMS, ITEMS_EXTRA);
// A cotton job with a high drop chance on the 15 s run, farther away than the berry job.
JOBS[9] = ['Picking cotton', 19, 0, [dur(15, 1, 2, 1, [[2106, 60]]), dur(600, 5, 12, 6, [[2106, 200]]), dur(3600, 12, 30, 15, [[2106, 500]])], 20];
GROUPS[19] = [[1300, 1000]];

test('cross-reference: two quests that each need Berries 0/3 get 6 farmed', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 21, title: 'Pie', accepted: true, requirements: [req('Berries 0/3', 'inventory_changed', 2101000, 3)] },
      { id: 22, title: 'Jam', accepted: true, requirements: [req('Berries 0/3', 'inventory_changed', 2101000, 3)] },
    ];
  });
  globalThis.Premium = { hasBonus: () => true };
  T.state.settings.queueSlots = 9;
  T.state.settings.shortRunEnergy = 1;
  await T.step();
  const berries = queued(g).filter((x) => x.startsWith('Picking berries'));
  assert.equal(berries.length, 4, '4 × 1.5 = 6 berries: ' + queued(g).join(', '));
  assert.match(logText(T), /Berries 0\/6/);
});

test('almost-done quest first: last missing cotton, 15 s runs with a high drop chance', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.bag[2107000] = 1; // needle
    g.bag[2108000] = 1; // thread
    g.quests = [
      { id: 31, title: 'Something to celebrate', accepted: true, requirements: [req('Berries 0/3', 'inventory_changed', 2101000, 3)] },
      {
        id: 32,
        title: 'Arming up',
        accepted: true,
        requirements: [req('Needle 1/1', 'inventory_changed', 2107000, 1, true), req('Thread 1/1', 'inventory_changed', 2108000, 1, true), req('Cotton 0/2', 'inventory_changed', 2106000, 2)],
      },
    ];
  });
  await T.step();
  const q = queued(g);
  // 0.6 cotton per 15 s run, need 2 -> 4 runs; they go before the (nearer) berry job.
  assert.deepEqual(q, ['Picking cotton@15', 'Picking cotton@15', 'Picking cotton@15', 'Picking cotton@15'], q.join(', '));
  assert.match(logText(T), /Cotton 0\/2 → Picking cotton 15s .*finishes a quest/);
});

test('turn-in: walks to the quest giver, waits, turns the quest in on arrival', async () => {
  const { g, T } = boot((g) => {
    g.quests = [{ id: 41, title: 'Chief\'s errand', accepted: true, finishable: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: { x: 1400, y: 1000 }, requirements: [] }];
  });
  T.state.settings.autoFinishQuests = true;
  await T.step();
  assert.deepEqual(queued(g), ['walk']);
  assert.deepEqual(g.TaskQueue.queue[0].data, { unitId: 'tecumseh', type: 'questgiver' });
  assert.equal(g.calls.filter((c) => c[1] === 'quest').length, 0, 'not turned in from afar');
  await T.step();
  assert.deepEqual(queued(g), ['walk'], 'nothing else queued while walking there');
  g.TaskQueue.queue = []; // arrived
  g.Character.position = { x: 1400, y: 1000 };
  await T.step();
  const fin = g.calls.filter((c) => c[1] === 'quest' && c[2] === 'finish_quest');
  assert.equal(fin.length, 1);
  assert.deepEqual(fin[0][3], { quest_id: 41 });
});

test('turn-in: walk cancelled -> carries on without turning in', async () => {
  const { g, T } = boot((g) => {
    g.quests = [{ id: 42, title: 'Errand', accepted: true, finishable: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: { x: 1400, y: 1000 }, requirements: [] }];
  });
  T.state.settings.autoFinishQuests = true;
  await T.step();
  g.TaskQueue.queue = []; // walk cancelled, still at the start
  T.state.finishTried[42] = Date.now(); // and do not retry right away
  await T.step();
  assert.equal(g.calls.filter((c) => c[1] === 'quest').length, 0);
  assert.match(logText(T), /Did not get there \(walk cancelled\?\)/);
  assert.ok(g.TaskQueue.queue.length > 0, 'back to work');
});

test('order: default does the quest with one thing left first; "my order" follows your list', async () => {
  const setup = (g) => {
    g.Character.energy = 150;
    g.quests = JSON.parse(JSON.stringify([QUESTS[3], QUESTS[4]])); // berries+sugar (near, 2 left) · fort (far, 1 left)
  };
  const a = boot(setup);
  a.T.state.settings.queueSlots = 1;
  await a.T.step();
  assert.deepEqual(queued(a.g), ['Guarding the fort@600'], 'default: the fort finishes a quest');
  const b = boot(setup);
  b.T.state.settings.shortRunEnergy = 1;
  b.T.state.settings.questOrderMode = 'list';
  b.T.state.questOrder = [4, 5];
  b.T.state.settings.queueSlots = 1;
  await b.T.step();
  assert.deepEqual(queued(b.g), ['Picking berries@3600'], 'my order: berries quest is first on my list');
});

// ---------------------------------------------------------------- from live diagnostics (a level-18 character)
ITEMS[2110] = 'Bale of cotton';
ITEMS[2111] = 'Pig';
JOBS[10] = ['Tending pigs', 20, 0, [dur(15, 1, 5, 16, [[2111, 27]]), dur(600, 5, 22, 72, [[2111, 153]])], 57]; // no 1 h run yet
GROUPS[20] = [[1010, 1030]];

test('Arming up: quest-only drop + "Picking cotton (0/1)" -> Picking cotton goes first', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.bag[2107000] = 1; // Needle and thread
    g.quests = [
      { id: 190, title: 'Juicy steaks', accepted: true, requirements: [req('T-Bone-Steak 0/5', 'inventory_changed', 2103000, 5)] },
      {
        id: 532,
        title: 'Arming up (Save the saloon, part 2)',
        accepted: true,
        requirements: [req('Needle and thread 1/1', 'inventory_changed', 2107000, 1, true), req('Bale of cotton 0/1', 'inventory_changed', 2110000, 1), req('Picking cotton (0/1)', 'task-finish-job', 9, 1)],
      },
    ];
  });
  await T.step();
  const q = queued(g);
  assert.equal(q[0], 'Picking cotton@15', q.join(', '));
  assert.equal(q.filter((x) => x === 'Picking cotton@15').length, 1, 'unknown drop: one run at a time');
  const log = logText(T);
  assert.match(log, /No drop table lists Bale of cotton: trying the quest's own job Picking cotton/);
  assert.doesNotMatch(log, /No job you can do drops Bale of cotton/);
  assert.match(log, /finishes a quest/);
});

test('forced 1 h on jobs that only have 15 s / 10 min yet -> uses 10 min', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 61, title: 'Pigs', accepted: true, requirements: [req('Pig 0/2', 'inventory_changed', 2111000, 2)] }];
  });
  T.state.settings.questDuration = 'long';
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.deepEqual(queued(g), ['Tending pigs@600']);
  assert.doesNotMatch(logText(T), /No job you can do drops Pig/);
});

test('wake my own sleeps: on by default, wakes at the wake levels only; off leaves it alone', async () => {
  // off: never woken
  let r = boot((g) => {
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 })];
    g.Character.energy = 150;
    g.Character.health = 465;
  });
  r.T.state.settings.wakeMySleeps = false;
  await r.T.step();
  assert.equal(r.g.calls.filter((c) => c[2] === 'cancel').length, 0, 'off: left alone');
  // on, HP still low: keeps sleeping
  r = boot((g) => {
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 })];
    g.Character.energy = 150;
    g.Character.health = 200;
  });
  r.T.state.settings.wakeMySleeps = true;
  await r.T.step();
  assert.equal(r.g.calls.filter((c) => c[2] === 'cancel').length, 0, 'on, HP 43 %: keeps sleeping');
  // on, rested enough: woken with the game's cancel request
  r = boot((g) => {
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 })];
    g.Character.energy = 145;
    g.Character.health = 430;
  });
  assert.equal(r.T.state.settings.wakeMySleeps, true, 'on by default');
  await r.T.step();
  const cancel = r.g.calls.find((c) => c[2] === 'cancel');
  assert.ok(cancel, 'on, rested: woken');
  assert.deepEqual(cancel[3], { tasks: { 0: { queueId: 358331888, type: 'sleep' } } });
});

test('your live queue: your sleep + your Picking cotton -> wakes the sleep only, then waits for your job', async () => {
  const { g, T } = boot((g) => {
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 }), Object.assign(g.TaskJob(9, 1300, 1000, 600), { queueId: 358332637 })];
    g.Character.energy = 145;
    g.Character.health = 430;
  });
  await T.step();
  const cancels = g.calls.filter((c) => c[2] === 'cancel');
  assert.equal(cancels.length, 1);
  assert.deepEqual(cancels[0][3], { tasks: { 0: { queueId: 358331888, type: 'sleep' } } }, 'only the sleep');
  assert.equal(g.TaskQueue.queue.length, 1);
  assert.equal(g.TaskQueue.queue[0].queueId, 358332637, 'your job is still there');
  await T.step();
  assert.deepEqual(touchedQueue(g).length, 1, 'nothing added while your job is queued');
});

test('quest-only drop: your queued Picking cotton counts, no second run is added', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.bag[2107000] = 1;
    g.TaskQueue.queue = [Object.assign(g.TaskJob(9, 1300, 1000, 600), { queueId: 358332637 })];
    g.quests = [
      {
        id: 532,
        title: 'Arming up',
        accepted: true,
        requirements: [req('Needle and thread 1/1', 'inventory_changed', 2107000, 1, true), req('Bale of cotton 0/1', 'inventory_changed', 2110000, 1), req('Picking cotton (0/1)', 'task-finish-job', 9, 1)],
      },
    ];
  });
  T.state.settings.waitForMyTasks = false; // even when the bot may fill the free slots
  await T.step();
  const q = queued(g);
  assert.equal(q.filter((x) => x.startsWith('Picking cotton')).length, 1, 'only your run: ' + q.join(', '));
  assert.ok(q.length > 1, 'free slots used for other work: ' + q.join(', '));
});

// ---------------------------------------------------------------- v0.4: full quest loop
const ARMING_UP_DONE = {
  id: 532,
  title: 'Arming up (Save the saloon, part 2)',
  accepted: true,
  finishable: true,
  employer: 'barkeeper',
  employer_name: 'Barkeeper',
  employer_coords: false,
  requirements: [req('Needle and thread 1/1', 'inventory_changed', 2107000, 1, true), req('Bale of cotton 1/1', 'inventory_changed', 2110000, 1, true), req('Picking cotton (1/1)', 'task-finish-job', 9, 1, true)],
};

test('saloon quest done while you sleep at home: turned in, next quest accepted, your sleep untouched', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.energy = 5;
    g.Character.health = 30;
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 })];
    g.quests = [JSON.parse(JSON.stringify(ARMING_UP_DONE))];
    g.employerOpen = [{ id: 533, title: 'Save the saloon, part 3', accepted: false, acceptable: true }];
  });
  await T.step();
  const fin = g.calls.filter((c) => c[2] === 'finish_quest');
  assert.equal(fin.length, 1);
  assert.deepEqual(fin[0][3], { quest_id: 532 });
  assert.deepEqual(g.calls.find((c) => c[1] === 'quest_employer')[3], { employer: 'barkeeper' }, 'saloon employer: no map spot sent');
  assert.deepEqual(g.calls.find((c) => c[2] === 'accept_quest')[3], { quest_id: 533 });
  assert.equal(g.calls.filter((c) => c[2] === 'cancel').length, 0, 'sleep not touched');
  assert.equal(g.TaskQueue.queue.length, 1);
});

test('saloon quest done out on the map: walks home, then turns it in', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [JSON.parse(JSON.stringify(ARMING_UP_DONE))];
  });
  await T.step();
  assert.deepEqual(queued(g), ['walk']);
  assert.deepEqual(g.TaskQueue.queue[0].data, { unitId: 55, type: 'town' });
  assert.equal(g.calls.filter((c) => c[2] === 'finish_quest').length, 0);
  g.TaskQueue.queue = [];
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'finish_quest').length, 1, 'turned in on arrival');
});

test('smart wake: your sleep ends early when quest work is waiting and there is enough for it', async () => {
  const sleeping = (energy, health, quests) =>
    boot((g) => {
      g.Character.position = { x: HOME.x, y: HOME.y };
      g.Character.energy = energy;
      g.Character.health = health;
      g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 })];
      g.bag[2107000] = 1;
      g.quests = quests;
    });
  const arming = () => [
    {
      id: 532,
      title: 'Arming up',
      accepted: true,
      requirements: [req('Needle and thread 1/1', 'inventory_changed', 2107000, 1, true), req('Bale of cotton 0/1', 'inventory_changed', 2110000, 1), req('Picking cotton (0/1)', 'task-finish-job', 9, 1)],
    },
  ];
  // energy 25 (≥ 20) and HP 43 % (≥ 40 %) with quest work -> wake
  let r = sleeping(25, 200, arming());
  await r.T.step();
  assert.equal(r.g.calls.filter((c) => c[2] === 'cancel').length, 1, 'woke early for quest work');
  assert.match(logText(r.T), /Waking up early for quest work waiting: .*Picking cotton/);
  // HP 15 % (under the 20 % quest-wake level) -> keep sleeping
  r = sleeping(25, 70, arming());
  await r.T.step();
  assert.equal(r.g.calls.filter((c) => c[2] === 'cancel').length, 0, 'HP too low: keeps sleeping');
  // no quest work: full wake levels (95 % / 90 %)
  r = sleeping(25, 200, []);
  await r.T.step();
  assert.equal(r.g.calls.filter((c) => c[2] === 'cancel').length, 0, 'only XP left: sleeps until rested');
});

test('"Go to Tecumseh": walks to Tecumseh (known from another quest), visits him, re-reads quests', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 1, title: 'Peace pipe', accepted: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: { x: 1400, y: 1000 }, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1)] },
      { id: 1582, title: 'Defense (Education)', accepted: true, employer: 'teacher', employer_coords: false, requirements: [req('Go to Tecumseh', null), req('Skill points distributed 0 / 1', null)] },
    ];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false; // (work on the way has its own test)
  await T.step();
  assert.deepEqual(queued(g), ['walk']);
  assert.deepEqual(g.TaskQueue.queue[0].data, { unitId: 'tecumseh', type: 'questgiver' });
  g.TaskQueue.queue = [];
  g.Character.position = { x: 1400, y: 1000 };
  const before = g.calls.filter((c) => c[2] === 'get_open_quests').length;
  await T.step();
  assert.deepEqual(g.calls.find((c) => c[1] === 'quest_employer')[3], { employer: 'tecumseh', x: 1400, y: 1000 });
  assert.match(logText(T), /At Tecumseh./);
  await T.step();
  assert.ok(g.calls.filter((c) => c[2] === 'get_open_quests').length > before, 'quests re-read');
  assert.equal(g.TaskQueue.queue.filter((t) => t.type === 'walk').length, 0, 'does not walk there again right away');
});

test('reward choice: left for you when unticked, first option when ticked (the default)', async () => {
  const q = () => [{ id: 9, title: 'Pick one', accepted: true, finishable: true, questRewardsOptions: { 11: { id: 11 }, 12: { id: 12 } }, requirements: [] }];
  let r = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.quests = q();
  });
  r.T.state.settings.pickFirstReward = false;
  await r.T.step();
  assert.equal(r.g.calls.filter((c) => c[2] === 'finish_quest').length, 0);
  r = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.quests = q();
  });
  r.T.state.settings.pickFirstReward = true;
  await r.T.step();
  assert.deepEqual(r.g.calls.find((c) => c[2] === 'finish_quest')[3], { quest_id: 9, reward_option_id: 11 });
});

test('your whole loop: wake early -> your cotton job -> bale -> walk home -> turn in -> accept part 3', async () => {
  const arming = (done) => ({
    id: 532,
    title: 'Arming up (Save the saloon, part 2)',
    accepted: true,
    finishable: done,
    employer: 'barkeeper',
    employer_name: 'Barkeeper',
    employer_coords: false,
    requirements: [
      req('Needle and thread 1/1', 'inventory_changed', 2107000, 1, true),
      req('Bale of cotton ' + (done ? '1' : '0') + '/1', 'inventory_changed', 2110000, 1, done),
      req('Picking cotton (' + (done ? '1' : '0') + '/1)', 'task-finish-job', 9, 1, done),
    ],
  });
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.energy = 25;
    g.Character.health = 200;
    g.bag[2107000] = 1;
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 }), Object.assign(g.TaskJob(9, 1300, 1000, 600), { queueId: 358332637 })];
    g.quests = [arming(false)];
    g.employerOpen = [{ id: 533, title: 'Save the saloon, part 3', accepted: false, acceptable: true }];
  });
  // 1. Your sleep ends early (quest work waiting, energy 25, HP 43 %); your cotton job is left alone.
  await T.step();
  assert.deepEqual(g.calls.filter((c) => c[2] === 'cancel').map((c) => c[3]), [{ tasks: { 0: { queueId: 358331888, type: 'sleep' } } }]);
  assert.equal(g.TaskQueue.queue[0].queueId, 358332637);
  // 2. Your job runs: the bot waits.
  await T.step();
  assert.equal(g.calls.filter((c) => c[0] === 'add').length, 0, 'nothing added while your job runs');
  // 3. Job done at the cotton field (10 minutes later), bale in the bag, quest complete.
  T.caches.lastQuestKick -= 10 * 60000;
  g.TaskQueue.queue = [];
  g.Character.position = { x: 1300, y: 1000 };
  g.bag[2110000] = 1;
  g.quests = [arming(true)];
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 55, type: 'town' }], 'walks home to turn it in');
  // 4. Home: turned in, part 3 accepted.
  g.TaskQueue.queue = [];
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T.step();
  assert.deepEqual(g.calls.find((c) => c[2] === 'finish_quest')[3], { quest_id: 532 });
  assert.deepEqual(g.calls.find((c) => c[2] === 'accept_quest')[3], { quest_id: 533 });
  const log = logText(T);
  assert.match(log, /Waking up early for quest work waiting/);
  assert.match(log, /Turned in quest "Arming up/);
  assert.match(log, /Accepted new quest "Save the saloon, part 3"/);
});

// Your screenshot: T-Bone-Steak drops 12 % (near), corn 30 % (farther). Corn first.
ITEMS[2112] = 'Corn';
ITEMS[2113] = 'T-Bone-Steak (low drop)';
JOBS[11] = ['Harvesting corn', 21, 0, [dur(15, 1, 1, 1, [[2112, 30]]), dur(600, 5, 1, 1, [[2112, 150]])], 20];
JOBS[12] = ['Cowboy', 22, 0, [dur(15, 1, 1, 1, [[2113, 12]]), dur(600, 5, 1, 1, [[2113, 60]])], 20];
GROUPS[21] = [[1900, 1000]]; // 15 min walk
GROUPS[22] = [[1100, 1000]]; // under 2 min walk

test('drop chance and energy count: corn (30 %, farther) before T-Bone (12 %, near)', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 190, title: 'Juicy steaks (Well organized)', accepted: true, requirements: [req('T-Bone-Steak 0/5', 'inventory_changed', 2113000, 5)] },
      { id: 12, title: 'Corn for the donkey (The cattle herd)', accepted: true, requirements: [req('Corn 0/3', 'inventory_changed', 2112000, 3)] },
    ];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.autoFinishQuests = false; // like you: gather everything, turn in yourself
  T.state.settings.nearWalkMin = 0; // this test is about drop chance and energy, not distance
  T.state.settings.workOnTheWay = false;
  await T.step();
  assert.deepEqual(queued(g), ['Harvesting corn@15'], 'corn first');
  const log = logText(T);
  assert.match(log, /Corn 0\/3 → Harvesting corn 15s .*finishes a quest \(~10 runs, ~10 energy\)/);
  // Corn done (in the bag, not turned in) -> T-Bone is next.
  g.TaskQueue.queue = [];
  g.bag[2112000] = 3;
  await T.step();
  assert.deepEqual(queued(g), ['Cowboy@15'], 'then T-Bone');
  assert.match(logText(T), /~42 runs, ~42 energy/);
  assert.equal(g.calls.filter((c) => c[2] === 'finish_quest').length, 0, 'nothing turned in');
});

// ---------------------------------------------------------------- v0.5: your start order + low HP
test('your order: Arming up -> Corn -> Bravery first, then the rest by least effort', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.bag[2107000] = 1;
    g.quests = [
      { id: 190, title: 'Juicy steaks', accepted: true, requirements: [req('T-Bone-Steak 0/5', 'inventory_changed', 2113000, 5)] },
      { id: 1301, title: 'Bravery (The avenger)', accepted: true, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] },
      { id: 12, title: 'Corn for the donkey', accepted: true, requirements: [req('Corn 0/3', 'inventory_changed', 2112000, 3)] },
      {
        id: 532,
        title: 'Arming up',
        accepted: true,
        requirements: [req('Needle and thread 1/1', 'inventory_changed', 2107000, 1, true), req('Bale of cotton 0/1', 'inventory_changed', 2110000, 1), req('Picking cotton (0/1)', 'task-finish-job', 9, 1)],
      },
    ];
  });
  // what a v0.4 save turns into
  T.state.questOrder = [532, 12, 1301];
  T.state.settings.questOrderMode = 'list';
  T.state.settings.queueSlots = 1;
  T.state.settings.autoFinishQuests = false;
  T.state.settings.workOnTheWay = false; // this test is about the order
  const next = async () => {
    g.TaskQueue.queue = [];
    T.caches.lastQuestKick -= 60000;
    await T.step();
    return queued(g)[0];
  };
  assert.equal(await next(), 'Picking cotton@15', '1. cotton');
  g.bag[2110000] = 1;
  g.quests[3].requirements[2].solved = true;
  assert.equal(await next(), 'Harvesting corn@15', '2. corn');
  g.bag[2112000] = 3;
  assert.equal(await next(), 'Guarding the fort@600', '3. the fort (10 min runs for "30 minutes")');
  g.quests[1].requirements[0].solved = true;
  assert.equal(await next(), 'Cowboy@15', '4. then the rest (T-Bone)');
});

test('low HP: skips dangerous jobs (fort) and does safe ones (corn) instead', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.health = 46; // 10 %, like you now
    g.danger = { 5: 40, 11: 2 }; // Guarding the fort 40 %, Harvesting corn 2 %
    g.quests = [
      { id: 1301, title: 'Bravery (The avenger)', accepted: true, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] },
      { id: 12, title: 'Corn for the donkey', accepted: true, requirements: [req('Corn 0/3', 'inventory_changed', 2112000, 3)] },
    ];
  });
  T.state.questOrder = [1301, 12];
  T.state.settings.questOrderMode = 'list';
  T.state.settings.queueSlots = 1;
  await T.step(); // tries the fort first: too dangerous at 10 % HP
  await T.step();
  assert.deepEqual(queued(g), ['Harvesting corn@15']);
  assert.match(logText(T), /Skipping Guarding the fort for now: danger 40% while HP is low/);
  assert.equal(g.calls.filter((c) => c[0] === 'add' && c[1] === 'sleep').length, 0, 'no sleep at 10 % HP');
});

test('settings saved by v0.4 get your order and the low-HP levels once (only if still on old defaults)', async () => {
  const old = boot(null, { running: true, settingsVersion: 4, questOrder: [], settings: { hpSleepPct: 30, questWakeHpPct: 40, wakeEnergyPct: 80 } });
  assert.deepEqual(old.T.state.questOrder, [532, 12, 1301]);
  assert.equal(old.T.state.settings.questOrderMode, 'list');
  assert.equal(old.T.state.settings.hpSleepPct, 10);
  assert.equal(old.T.state.settings.questWakeHpPct, 20);
  assert.equal(old.T.state.settings.wakeEnergyPct, 80, 'your own wake level kept');
  const custom = boot(null, { running: true, settingsVersion: 4, questOrder: [7, 8], settings: { hpSleepPct: 25 } });
  assert.deepEqual(custom.T.state.questOrder, [7, 8], 'your own order kept');
  assert.equal(custom.T.state.settings.hpSleepPct, 25, 'your own HP level kept');
});

// ---------------------------------------------------------------- v0.6: long runs
test('priority: a far quick finish (fort, 30 min) beats a long nearby grind (T-Bone, ~40 runs)', async () => {
  const setup = (g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 1301, title: 'Bravery', accepted: true, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] },
      { id: 190, title: 'Juicy steaks', accepted: true, requirements: [req('T-Bone-Steak 0/5', 'inventory_changed', 2113000, 5)] },
    ];
  };
  const a = boot(setup);
  a.T.state.settings.queueSlots = 1;
  a.T.state.settings.nearWalkMin = 3; // fort is ~4.7 min away here, T-Bone ~2 min
  await a.T.step();
  assert.deepEqual(queued(a.g), ['Guarding the fort@600'], 'the fort finishes a quest with far less effort');
  const b = boot(setup);
  b.T.state.settings.queueSlots = 1;
  b.T.state.settings.nearWalkMin = 0; // off: least effort wins, the fort
  await b.T.step();
  assert.deepEqual(queued(b.g), ['Guarding the fort@600']);
});

test('"(30 minutes)" step that never counts: stops after the expected runs + 1, left for 6 hours', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 1301, title: 'Bravery', accepted: true, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] }];
  });
  T.state.settings.queueSlots = 1;
  for (let i = 0; i < 4; i++) {
    await T.step();
    assert.deepEqual(queued(g), ['Guarding the fort@600'], 'run ' + (i + 1));
    g.TaskQueue.queue = []; // the run finishes, the quest log still shows no progress
  }
  await T.step();
  assert.ok(!queued(g).includes('Guarding the fort@600'), 'no 5th run: ' + queued(g).join(', '));
  assert.match(logText(T), /still not done after 4 runs of Guarding the fort\. The quest log does not count them, so it is left for 6 hours/);
});

test('guessed quest-only drop that never comes: 12 tries, then left alone for 6 hours', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.bag[2107000] = 1;
    g.quests = [
      {
        id: 532,
        title: 'Arming up',
        accepted: true,
        requirements: [req('Needle and thread 1/1', 'inventory_changed', 2107000, 1, true), req('Bale of cotton 0/1', 'inventory_changed', 2110000, 1), req('Picking cotton (1/1)', 'task-finish-job', 9, 1, true)],
      },
    ];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.questPriority = true;
  for (let i = 0; i < 12; i++) {
    await T.step();
    assert.equal(queued(g)[0], 'Picking cotton@15', 'try ' + (i + 1));
    g.TaskQueue.queue = [];
  }
  await T.step();
  assert.notEqual(queued(g)[0], 'Picking cotton@15', 'gave up: ' + queued(g).join(', '));
  assert.match(logText(T), /Tried Picking cotton 12 times without getting Bale of cotton\. Leaving it for 6 hours/);
});

test('auto quest pickup: in town, accepts new saloon quests (not repeatables), hourly', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.energy = 150;
    g.quests = [];
    g.saloon = [{ key: 'lady', name: 'Maya Roalstad' }, { key: 'wallpaper_telekom', name: 'ad' }];
    g.employerOpen = [
      { id: 600, title: 'Save the saloon, part 3', acceptable: true },
      { id: 601, title: 'Daily chores', groupTitle: 'Repeatable quests', acceptable: true },
      { id: 602, title: 'Already have it', accepted: true },
      { id: 603, title: 'Not yet', acceptable: false },
    ];
  });
  T.state.settings.acquireRepeatable = false; // (on by default since v1.4)
  await T.step();
  const acc = g.calls.filter((c) => c[2] === 'accept_quest').map((c) => c[3].quest_id);
  assert.deepEqual(acc, [600]);
  assert.deepEqual(g.calls.filter((c) => c[1] === 'quest_employer').map((c) => c[3]), [{ employer: 'lady' }], 'ad skipped');
  assert.match(logText(T), /Picked up new quest "Save the saloon, part 3" from Maya Roalstad/);
  await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'accept_quest').length, 1, 'not again within the hour');
});

test('auto quest pickup: not when out on the map, not when the quest log is full', async () => {
  const out = boot((g) => {
    g.saloon = [{ key: 'lady', name: 'Maya' }];
    g.employerOpen = [{ id: 600, title: 'New', acceptable: true }];
  });
  await out.T.step();
  assert.equal(out.g.calls.filter((c) => c[2] === 'accept_quest').length, 0, 'not in town');
  const full = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.saloon = [{ key: 'lady', name: 'Maya' }];
    g.employerOpen = [{ id: 600, title: 'New', acceptable: true }];
    g.quests = Array.from({ length: 29 }, (_, i) => ({ id: 1000 + i, title: 'Q' + i, accepted: true, requirements: [req('Go somewhere', null)] }));
  });
  await full.T.step();
  assert.equal(full.g.calls.filter((c) => c[2] === 'accept_quest').length, 0, '29/30: keeps one slot free');
});

test('wake-up that does not stick: no cancel/reload loop (one try, then 10 minutes later)', async () => {
  const { g, T } = boot((g) => {
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 777 })];
    g.Character.energy = 150;
    g.Character.health = 465;
  });
  const realCall = g.Ajax.remoteCall;
  g.Ajax.remoteCall = (win, action, params, cb) => (win === 'task' && action === 'cancel' ? (g.calls.push(['call', win, action, params]), cb({ tasks: { 0: {} } })) : realCall(win, action, params, cb));
  for (let i = 0; i < 5; i++) await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'cancel').length, 1, 'one cancel, not five');
  assert.match(logText(T), /The sleep is still there after waking up; trying again in 10 minutes/);
});

test('settings saved by v0.5 get all quest automation switched on once', async () => {
  const old = boot(null, { running: true, settingsVersion: 5, questOrder: [532], settings: { autoFinishQuests: false, acceptFollowUps: false, pickFirstReward: false } });
  const s = old.T.state.settings;
  assert.equal(s.autoFinishQuests, true);
  assert.equal(s.acceptFollowUps, true);
  assert.equal(s.pickFirstReward, true);
  assert.equal(s.acquireQuests, true);
  const later = boot(null, { running: true, settingsVersion: 11, settings: { acquireQuests: false } });
  assert.equal(later.T.state.settings.acquireQuests, false, 'turned off again by you: stays off');
});

test('settings saved by v0.3 get turn-in and accept-new-quests switched on once', async () => {
  const old = boot(null, { running: true, settingsVersion: 3, settings: { autoFinishQuests: false, acceptFollowUps: false, wakeMySleeps: false } });
  assert.equal(old.T.state.settings.autoFinishQuests, true);
  assert.equal(old.T.state.settings.acceptFollowUps, true);
  assert.equal(old.T.state.settings.wakeMySleeps, false, 'your v0.3 choice kept');
  const later = boot(null, { running: true, settingsVersion: 11, settings: { autoFinishQuests: false } });
  assert.equal(later.T.state.settings.autoFinishQuests, false, 'turned off again by you (after v1.4): stays off');
});

test('settings saved by v0.2 (auto-wake off) get auto-wake switched on once; later choices are kept', async () => {
  const old = boot(null, { running: true, settings: { wakeMySleeps: false, bankAbove: 250 } });
  assert.equal(old.T.state.settings.wakeMySleeps, true, 'switched on once');
  assert.equal(old.T.state.settings.bankAbove, 250, 'other settings kept');
  const later = boot(null, { running: true, settingsVersion: 3, settings: { wakeMySleeps: false } });
  assert.equal(later.T.state.settings.wakeMySleeps, false, 'turned off again by you: stays off');
});

test('wake my own sleeps never touches your other tasks', async () => {
  const { g, T } = boot((g) => {
    g.TaskQueue.queue = [Object.assign(g.TaskJob(5, 1200, 1200, 600), { queueId: 9001 }), Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 9002 })];
    g.Character.energy = 150;
    g.Character.health = 465;
  });
  T.state.settings.wakeMySleeps = true;
  for (let i = 0; i < 3; i++) await T.step();
  assert.deepEqual(touchedQueue(g), [], 'job first, sleep behind it: nothing touched');
});

test('accept follow-ups: after turning in at the giver, accepts what it offers', async () => {
  const { g, T } = boot((g) => {
    g.quests = [{ id: 41, title: "Chief's errand", accepted: true, finishable: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: { x: 1400, y: 1000 }, requirements: [] }];
    g.employerOpen = [
      { id: 99, title: 'Next part', accepted: false, acceptable: true },
      { id: 98, title: 'Already have it', accepted: true },
    ];
  });
  T.state.settings.autoFinishQuests = true;
  T.state.settings.acceptFollowUps = true;
  await T.step();
  g.TaskQueue.queue = [];
  g.Character.position = { x: 1400, y: 1000 };
  await T.step();
  const acc = g.calls.filter((c) => c[2] === 'accept_quest');
  assert.equal(acc.length, 1);
  assert.deepEqual(acc[0][3], { quest_id: 99 });
  assert.deepEqual(g.calls.find((c) => c[1] === 'quest_employer')[3], { employer: 'tecumseh', x: 1400, y: 1000 });
  assert.match(logText(T), /Accepted new quest "Next part" from Tecumseh/);
});

// ---------------------------------------------------------------- v0.7: report, crafting, automation, on the way
ITEMS[2114] = 'Flag';
ITEMS[2115] = 'Feathers';
ITEMS[2120] = 'Berry pie';
JOBS[14] = ['Fort duty', 24, 0, [dur(15, 1, 3, 1, [[2114, 2]]), dur(600, 5, 22, 9, [[2114, 10]])], 30]; // 15 s + 10 min only
GROUPS[24] = [[1060, 1000]];
const FIELD_COOK = (g, skill) => {
  g.craftOn = true;
  g.Character.professionId = 1;
  g.Character.professionSkill = skill;
  g.learned = [{ item_id: 20000000, last_craft: null }];
  g.itemDefs[20000000] = { item_id: 20000000, name: 'Recipe: Berry pie', type: 'recipe', profession_id: 1, craftitem: 2120000, min_level: 0, max_level: 50, resources: [{ item: 2101000, count: 2 }, { item: 2102000, count: 1 }] };
  g.itemDefs[2120000] = { item_id: 2120000, name: 'Berry pie', type: 'yield', usetype: 'use', sell_price: 20 };
};

test('log dates are your local date (not the UTC date, which is a day ahead in the evening)', async () => {
  const { T } = boot();
  T.state.log = [];
  await T.step();
  const d = new Date();
  const local = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  assert.ok(T.state.log.length > 0);
  assert.equal(T.state.log[0].d, local);
});

test('"(11 minutes / 30 minutes)": two 10 min runs queued at once; item runs at that job use 10 min too', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 1301, title: 'Bravery', accepted: true, requirements: [req('Fort duty (11 minutes / 30 minutes)', 'task-finish-job', 14, 1800)] },
      { id: 142, title: 'Flag', accepted: true, requirements: [req('Flag 0/1', 'inventory_changed', 2114000, 1)] },
    ];
  });
  await T.step();
  const q = queued(g);
  assert.equal(q.filter((x) => x === 'Fort duty@600').length >= 2, true, q.join(', '));
  assert.ok(!q.includes('Fort duty@15'), 'no 15 s runs at the fort while the 30 minutes are not done: ' + q.join(', '));
  assert.match(logText(T), /Fort duty \(11 minutes \/ 30 minutes\) → Fort duty 10m \(19m left\)/);
});

test('"Cowboy (1/4)": all 3 runs queued at once; progress after each run never trips the guard', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 77, title: 'The herd', accepted: true, requirements: [req('Cowboy (1/4)', 'task-finish-job', 12, 4)] }];
  });
  await T.step();
  assert.equal(queued(g).filter((x) => x.startsWith('Cowboy')).length, 3, queued(g).join(', '));
  // one slot at a time, the quest log moving after each run (your overnight log: stopped at 3/4)
  const b = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 77, title: 'The herd', accepted: true, requirements: [req('Cowboy (0/4)', 'task-finish-job', 12, 4)] }];
  });
  b.T.state.settings.queueSlots = 1;
  for (let i = 0; i < 4; i++) {
    b.g.quests[0].requirements[0].info = 'Cowboy (' + i + '/4)';
    b.g.TaskQueue.queue = [];
    if (b.T.caches.quests) b.T.caches.quests.at = 0;
    await b.T.step();
    assert.deepEqual(queued(b.g), ['Cowboy@15'], 'run ' + (i + 1));
  }
  assert.doesNotMatch(logText(b.T), /still not done/);
});

test('automation for the day: fills all 9 slots by default (0 = whatever the game allows)', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
  });
  globalThis.Premium = { hasBonus: (k) => k === 'automation' };
  assert.equal(T.state.settings.queueSlots, 0);
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 9);
  globalThis.Premium = { hasBonus: () => false };
});

test('settings saved by v0.6 (4 slots): switched to "all the game allows" once, stock list seeded', async () => {
  const { T } = boot(null, { settingsVersion: 6, settings: { queueSlots: 4 } });
  T._.load();
  assert.equal(T.state.settings.queueSlots, 0);
  assert.equal(T.state.settings.townSharePct, 10);
  assert.ok(Array.isArray(T.state.stockSeed) && T.state.stockSeed.includes('corn'));
});

test('stock list: your words become items the jobs drop; unknown ones are reported', async () => {
  const { T } = boot((g) => (g.Character.energy = 150));
  T.state.stockSeed = ['berries', 'granite'];
  await T.step();
  assert.deepEqual(T.state.materials, [{ id: 2101, count: 10 }]);
  assert.match(logText(T), /keeping 10 each of Berries/);
  assert.match(logText(T), /anything called granite/);
});

test('report: counts finished jobs (not cancelled ones), quests, deposits, items found', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [JSON.parse(JSON.stringify(QUESTS[3]))];
  });
  T.state.settings.queueSlots = 2;
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 2);
  // first run finishes (its end time passed), the second one you cancel early
  g.TaskQueue.queue[0].data.date_done = Math.floor(Date.now() / 1000) - 5;
  g.TaskQueue.queue[1].data.date_done = Math.floor(Date.now() / 1000) + 3000;
  await T.step();
  g.TaskQueue.queue = [];
  g.bag[2101000] = 2; // berries found
  T.state.settings.queueSlots = 0;
  await T.step();
  const rep = T.state.report;
  const runs = Object.values(rep.jobs).reduce((a, e) => a + e.n, 0);
  assert.equal(runs, 1, 'one finished run: ' + JSON.stringify(rep.jobs));
  assert.equal(rep.items[2101], 2);
  const text = T._.reportText();
  assert.match(text, /Jobs done \(1 runs/);
  assert.match(text, /Items found\n  Berries \+2/);
});

test('crafting: crafts as soon as materials are there, keeping what quests need; reloads after', async () => {
  const { g, T } = boot((g) => {
    FIELD_COOK(g, 10);
    g.Character.energy = 150;
    g.bag[2101000] = 5; // berries
    g.bag[2102000] = 3; // sugar
    g.quests = [{ id: 9, title: 'Berries for Henry', accepted: true, requirements: [req('Berries 0/2', 'inventory_changed', 2101000, 2)] }];
  });
  await T.step();
  const craft = g.calls.find((c) => c[2] === 'start_craft');
  assert.ok(craft, 'crafted');
  assert.deepEqual(craft[3], { recipe_id: 20000000, amount: 1 }, 'only 1: 2 berries stay for the quest');
  assert.equal(g.bag[2101000], 3);
  assert.match(logText(T), /Crafted 1× Berry pie \(Field cook skill 10 → 11\)/);
  assert.ok(T.state.lastReloadAt > 0, 'reload to refresh the bag');
  assert.equal(T.state.report.crafted['Berry pie'], 1);
});

test('crafting: no skill left in a recipe (grey) -> not crafted, materials not farmed', async () => {
  const { g, T } = boot((g) => {
    FIELD_COOK(g, 60);
    g.Character.energy = 150;
    g.bag[2101000] = 5;
    g.bag[2102000] = 3;
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.dailyTasks = false;
  await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'start_craft').length, 0);
  assert.deepEqual(queued(g), ['Tending cotton@3600'], 'plain XP grind');
});

test('XP grind gathers crafting materials at jobs that also give XP (berries pie: berries, sugar)', async () => {
  const { g, T } = boot((g) => {
    FIELD_COOK(g, 10);
    g.Character.energy = 150;
  });
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.deepEqual(queued(g), ['Picking berries@3600'], 'materials first: ' + logText(T));
  assert.match(logText(T), /materials Berries 0\/10 → Picking berries 1h/);
});

test('selling: only products nothing needs, keeping 3 of each, only in the home town; your keep list wins', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.Character.energy = 3; // goes to sleep at home
    g.itemDefs[2115000] = { item_id: 2115000, name: 'Feathers', type: 'yield', usetype: 'none', sell_price: 2 };
    g.itemDefs[2101000] = { item_id: 2101000, name: 'Berries', type: 'yield', usetype: 'none', sell_price: 1 };
    g.itemDefs[2105000] = { item_id: 2105000, name: 'Black headband', type: 'head', sell_price: 50 };
    g.bag[2115000] = 7;
    g.bag[2101000] = 9; // a quest needs berries
    g.bag[2105000] = 1; // clothes: never sold
    g.quests = [{ id: 9, title: 'Berries for Henry', accepted: true, requirements: [req('Berries 0/2', 'inventory_changed', 2101000, 2)] }];
  });
  T.state.settings.autoSell = true;
  await T.step(); // queues the sleep
  assert.equal(g.calls.filter((c) => c[2] === 'sell').length, 0, 'not on the map');
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T.step();
  const sells = g.calls.filter((c) => c[2] === 'sell');
  assert.equal(sells.length, 1, JSON.stringify(sells));
  assert.deepEqual(sells[0][3], { inv_id: 900000 + 15000, town_id: 55, item_id: 2115000, count: 4, last_inv_id: 777 });
  assert.equal(g.bag[2115000], 3);
  assert.equal(T.state.report.sold.Feathers, 4);
  // your keep list
  const b = boot((g) => {
    g.bagList = true;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'cubby'), { queueId: 5 })];
    g.Character.energy = 10;
    g.itemDefs[2115000] = { item_id: 2115000, name: 'Feathers', type: 'yield', usetype: 'none', sell_price: 2 };
    g.bag[2115000] = 7;
  });
  b.T.state.settings.autoSell = true;
  b.T.state.keepItems = { 2115: true };
  await b.T.step();
  assert.equal(b.g.calls.filter((c) => c[2] === 'sell').length, 0);
});

test('clothes follow the running job (labor points count when a job starts), then back to normal; small item ids', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.itemDefs[3002000] = { item_id: 3002000, name: 'Farmer hat', type: 'head' };
    g.itemDefs[9000] = { item_id: 9000, name: 'Revolver', type: 'right_arm' }; // base id 9: a small item id
    g.itemDefs[12000] = { item_id: 12000, name: 'Rifle', type: 'right_arm' };
    g.worn.head = 3001000;
    g.worn.right_arm = 9000;
    g.bag[3002000] = 1;
    g.bag[12000] = 1;
    g.bestSet[7] = [3002000, 12000]; // Tending cotton
  });
  T.state.settings.autoEquip = true;
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.deepEqual(queued(g), ['Tending cotton@3600']);
  assert.equal(g.calls.filter((c) => c[0] === 'carry').length, 0, 'no clothes change when queueing');
  await T.step(); // the job is running now
  assert.deepEqual(g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]), [3002000, 12000], 'job clothes on while it runs');
  await T.step();
  assert.equal(g.calls.filter((c) => c[0] === 'carry').length, 2, 'same job: no change');
  assert.match(logText(T), /Wearing the best clothes for Tending cotton: Farmer hat, Rifle\./);
  T.state.settings.autoEquip = true;
  g.TaskQueue.queue = [];
  T.state.settings.queueSlots = 0;
  g.Character.energy = 0; // nothing more to queue: it goes to sleep, no job runs
  await T.step();
  assert.equal(g.worn.head, 3001000, 'normal hat back');
  assert.equal(g.worn.right_arm, 9000, 'normal Revolver back (item id 9000)');
  assert.equal(T.state.dressed, false);
});

test('quest you must accept in person: items first, then walk there, accept, turn in on the spot', async () => {
  const GRANDPA = { key: 'grandpa', name: "Waupee's grandfather", x: 1500, y: 1000 };
  const offer = { id: 600, title: 'Red hand', accepted: false, acceptable: true, requirements: [req('Berries 0/2', 'inventory_changed', 2101000, 2), req('Sugar 1/5', 'inventory_changed', 2102000, 5)] };
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.position = { x: HOME.x, y: HOME.y }; // in town: the saloon list is read
    g.saloon = [GRANDPA];
    g.employers.grandpa = [offer];
    g.presence[600] = { x: 1500, y: 1000 };
    g.bag[2102000] = 1;
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false;
  await T.step();
  assert.ok(T.state.visits.grandpa, 'remembered: ' + logText(T));
  assert.match(logText(T), /You have to be at Waupee's grandfather to accept "Red hand"\. I'll go there once you have Berries 0\/2, Sugar 1\/5/);
  // gathering its items first
  g.TaskQueue.queue = [];
  T.state.lastAcquire = Date.now();
  await T.step();
  assert.ok(['Picking berries@3600', 'Sugar cane@3600', 'Picking berries@600', 'Sugar cane@600'].includes(queued(g)[0]), 'items first: ' + queued(g));
  // items in the bag -> walk to the grandfather
  g.TaskQueue.queue = [];
  g.bag[2101000] = 2;
  g.bag[2102000] = 5;
  await T.step();
  assert.deepEqual(queued(g), ['walk']);
  assert.deepEqual(g.TaskQueue.queue[0].data, { unitId: 'grandpa', type: 'questgiver' });
  // arrived: accepted, quest log shows it complete -> turned in on the spot
  g.TaskQueue.queue = [];
  g.Character.position = { x: 1500, y: 1000 };
  g.quests = [{ id: 600, title: 'Red hand', accepted: true, finishable: true, employer: 'grandpa', employer_name: "Waupee's grandfather", employer_coords: { x: 1500, y: 1000 }, requirements: [] }];
  await T.step();
  assert.ok(g.calls.filter((c) => c[2] === 'accept_quest' && c[3].quest_id === 600).length >= 2, 'refused from town, accepted in person');
  assert.deepEqual(g.calls.filter((c) => c[2] === 'finish_quest').map((c) => c[3].quest_id), [600], 'turned in on the spot');
  assert.equal(T.state.visits.grandpa, undefined);
  assert.equal(T.state.report.quests[0].title, 'Red hand');
});

test('on the way: a long walk to a person does a job that lies on the route first', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 1, title: 'Peace pipe', accepted: true, employer: 'far', employer_name: 'Far Chief', employer_coords: { x: 2400, y: 1000 }, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1)] },
      { id: 2, title: 'Visit', accepted: true, requirements: [req('Go to Far Chief', null)] },
    ];
  });
  globalThis.Premium = { hasBonus: (k) => k === 'automation' }; // 9 slots
  await T.step();
  const q = queued(g);
  globalThis.Premium = { hasBonus: () => false };
  assert.ok(q[0] !== 'walk' && q.indexOf('walk') === q.length - 1, 'jobs on the way first, then the walk: ' + q.join(', '));
  assert.match(logText(T), /on the way to Far Chief/);
  assert.ok(T.state.wayTrip === null || T.state.wayTrip.used <= 30 * 60, 'no more than 30 min of work on the way');
});

test('"Go to Waupee\'s Indian village": walks to Waupee (known from another quest), not to "Indian village" alone', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 1, title: 'Red hand', accepted: true, employer: 'waupee', employer_name: 'Waupee', employer_coords: { x: 1400, y: 1000 }, requirements: [req('Resolve: Wisdom (The avenger)', null)] },
      { id: 2, title: 'Wisdom', accepted: true, requirements: [req("Go to Waupee's Indian village", null)] },
      { id: 3, title: 'Elsewhere', accepted: true, requirements: [req('Go to the Indian village', null)] },
    ];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false;
  await T.step();
  assert.deepEqual(queued(g), ['walk']);
  assert.deepEqual(g.TaskQueue.queue[0].data, { unitId: 'waupee', type: 'questgiver' });
  assert.match(logText(T), /Do this one yourself: quest "Elsewhere": Go to the Indian village/);
});

// ---------------------------------------------------------------- v0.8: building up the town, crafting chains
const TOWNHALL = [
  { key: 'cityhall', name: 'City hall', stage: 10, maxStage: 10, buildPoints: 1000, nextStagePoints: 1000 },
  { key: 'tailor', name: 'Tailor', stage: 15, maxStage: 25, buildPoints: 403, nextStagePoints: 1600 },
  { key: 'gunsmith', name: 'Gunsmith', stage: 22, maxStage: 30, buildPoints: 2201, nextStagePoints: 2300 },
  { key: 'church', name: 'Church', stage: 48, maxStage: 10, buildPoints: 3524, nextStagePoints: 4900 },
];
const CONSTRUCTION = (xp1h, treasury) => ({
  jobDurationData: {
    600: { calcduration: 600, formatted: '10 minutes (40$)', expCalc: { min: xp1h / 7, max: xp1h / 5 } },
    3600: { calcduration: 3600, formatted: '1 hour (240$)', expCalc: { min: xp1h - 30, max: xp1h + 30 } },
    7200: { calcduration: 7200, formatted: '2 hours (480$)', expCalc: { min: 2 * xp1h, max: 2 * xp1h } },
  },
  deposit: treasury,
  jobPoints: 50,
});

test('town: XP grind builds the gunsmith (closest to its next stage), paid by the treasury, 1 h runs', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.townhall = TOWNHALL;
    g.construction = CONSTRUCTION(180, '35.064'); // 1 h: 180 XP for 12 energy = as good as Tending cotton
  });
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.deepEqual(g.calls.find((c) => c[1] === 'cityhall_build')[3], { x: HOME.x, y: HOME.y, building: 'gunsmith' });
  const t = g.TaskQueue.queue[0];
  assert.equal(t && t.type, 'build', queued(g).join(', '));
  assert.deepEqual(t.data, { x: HOME.x, y: HOME.y, building_key: 'gunsmith', duration: 3600, deposit: 'town' });
  assert.match(logText(T), /build up Hometown: Gunsmith 1h \(~180 XP, \$240 from the treasury, stage 23: 2,201\/2,300 points\)/);
  assert.equal(T.state.buildEnergy[3600], 12, 'energy it cost, measured');
  // it runs (seen in the queue on a later check), then finishes: counted in the report
  await T.step();
  g.TaskQueue.queue = [];
  await T.step();
  assert.match(T._.reportText(), /Town construction\n  Gunsmith: 1 run, 1 h 00 min/);
});

test('town: not when construction gives much less XP per energy, or the treasury can not pay', async () => {
  const a = boot((g) => {
    g.Character.energy = 150;
    g.townhall = TOWNHALL;
    g.construction = CONSTRUCTION(40, '35.064'); // 40 XP per hour: far worse than the 180 of Tending cotton
  });
  a.T.state.settings.queueSlots = 1;
  await a.T.step();
  assert.deepEqual(queued(a.g), ['Tending cotton@3600']);
  const b = boot((g) => {
    g.Character.energy = 150;
    g.townhall = TOWNHALL;
    g.construction = CONSTRUCTION(180, '30'); // $30 in the treasury
  });
  b.T.state.settings.queueSlots = 1;
  await b.T.step();
  assert.deepEqual(queued(b.g), ['Tending cotton@3600']);
  assert.match(logText(b.T), /Town construction waits: the treasury \(\$30\) can not pay for a run yet/);
  const c = boot((g) => {
    g.Character.energy = 150;
    g.townhall = TOWNHALL;
    g.construction = Object.assign(CONSTRUCTION(455, '1.614'), { jobPoints: -208 }); // your live numbers
  });
  c.T.state.settings.queueSlots = 1;
  await c.T.step();
  // labor points below 0: one test run (the shortest), to see whether construction still pays XP
  assert.equal(c.g.TaskQueue.queue[0].type, 'build');
  assert.equal(c.g.TaskQueue.queue[0].data.duration, 600);
  assert.match(logText(c.T), /test \(does construction pay XP with your labor points below 0\?\)/);
  await c.T.step(); // it runs
  c.g.Character.experience += 70; // the run paid XP
  c.g.TaskQueue.queue = [];
  await c.T.step();
  assert.equal(c.T.state.buildXp.status, 'ok');
  assert.match(logText(c.T), /Construction pays XP with your labor points below 0 \(\+70 XP/);
  assert.equal(c.g.TaskQueue.queue[0].type, 'build', 'now part of the XP grind');
  assert.match(logText(c.T), /Queued construction for XP: Gunsmith/);
  // the same with no XP: off
  const d = boot((g) => {
    g.Character.energy = 150;
    g.townhall = TOWNHALL;
    g.construction = Object.assign(CONSTRUCTION(455, '1.614'), { jobPoints: -208 });
  });
  d.T.state.settings.queueSlots = 1;
  await d.T.step();
  await d.T.step();
  d.g.TaskQueue.queue = [];
  await d.T.step();
  assert.equal(d.T.state.buildXp.status, 'no');
  assert.deepEqual(queued(d.g), ['Tending cotton@3600']);
});

test('crafting chain: tomato puree (no skill any more) is made for tomato sauce, which still raises the skill', async () => {
  ITEMS[2116] = 'Granite blocks';
  ITEMS[2117] = 'Tomato';
  ITEMS[2118] = 'Tomato puree';
  ITEMS[2119] = 'Tomato sauce';
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.craftOn = true;
    g.Character.professionId = 1;
    g.Character.professionSkill = 12;
    g.learned = [{ item_id: 20000000, last_craft: null }, { item_id: 20001000, last_craft: null }];
    g.itemDefs[20000000] = { item_id: 20000000, name: 'Recipe: Cook tomato puree', type: 'recipe', profession_id: 1, craftitem: 2118000, min_level: 0, max_level: 10, skillcolor: 1, resources: [{ item: 2116000, count: 1 }, { item: 2117000, count: 1 }] };
    g.itemDefs[20001000] = { item_id: 20001000, name: 'Recipe: Cook tomato sauce', type: 'recipe', profession_id: 1, craftitem: 2119000, min_level: 10, max_level: 20, skillcolor: 1, resources: [{ item: 2118000, count: 1 }] };
    g.bag[2116000] = 3;
    g.bag[2117000] = 3;
  });
  await T.step();
  const c1 = g.calls.filter((c) => c[2] === 'start_craft');
  assert.deepEqual(c1.map((c) => c[3]), [{ recipe_id: 20000000, amount: 3 }], 'puree first');
  T.caches.craftWait = 0;
  T.state.lastReloadAt = 0;
  await T.step();
  const c2 = g.calls.filter((c) => c[2] === 'start_craft').slice(1);
  assert.deepEqual(c2.map((c) => c[3]), [{ recipe_id: 20001000, amount: 3 }], 'then the sauce');
});

test('automation: the game takes 8, not 9 -> learns 8, keeps 8 queued, no job blacklisted', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.maxQueue = 8;
  });
  globalThis.Premium = { hasBonus: (k) => k === 'automation' };
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 8);
  assert.match(logText(T), /The game takes 8 tasks in the queue right now: filling 8 from now on/);
  assert.deepEqual(T.state.blacklist, {});
  assert.equal(Object.values(T.state.fails).filter(Boolean).length, 0, 'not counted as a failed job');
  g.TaskQueue.queue.pop();
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 8, 'refilled to 8');
  assert.equal(logText(T).match(/The game takes 8/g).length, 1, 'learned once');
  globalThis.Premium = { hasBonus: () => false };
});

// ---------------------------------------------------------------- v0.9: arriving, the plan ahead, clothes sets, duels
test('you walk to a quest giver yourself: on arrival it turns in, then accepts new quests, then gets to work', async () => {
  const GIVER = { x: 1500, y: 1000 };
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.TaskQueue.queue = [Object.assign(g.TaskWalk('grandpa', 'questgiver', GIVER.x, GIVER.y), { queueId: 9001 })];
    g.quests = [{ id: 1303, title: 'Wisdom', accepted: true, finishable: true, employer: 'grandpa', employer_name: "Waupee's grandfather", employer_coords: GIVER, requirements: [] }];
    g.employers.grandpa = [{ id: 1304, title: 'Red hand II', accepted: false, acceptable: true }];
  });
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 1, 'your walk is left alone, nothing added');
  assert.equal(T.state.giverWalk.key, 'grandpa');
  assert.match(T._.planAhead()[1], /When you arrive at grandpa: turn in "Wisdom", then accept the quests offered there/);
  // you arrive
  g.TaskQueue.queue = [];
  g.Character.position = { x: GIVER.x, y: GIVER.y };
  await T.step();
  const order = g.calls.filter((c) => c[2] === 'finish_quest' || c[2] === 'accept_quest').map((c) => c[2] + ':' + (c[3].quest_id || ''));
  assert.deepEqual(order, ['finish_quest:1303', 'accept_quest:1304'], 'turn in first, then accept');
  assert.equal(queued(g).length, 0, 'nothing queued before the page reload');
  assert.ok(T.state.lastReloadAt > 0);
  // after the reload: back to work
  g.quests = [{ id: 1304, title: 'Red hand II', accepted: true, employer: 'grandpa', employer_coords: GIVER, requirements: [req('Berries 0/3', 'inventory_changed', 2101000, 3)] }];
  T.caches.quests.at = 0;
  await T.step();
  assert.ok(queued(g).length > 0 && queued(g)[0].startsWith('Picking berries'), queued(g).join(', '));
  assert.equal(g.calls.filter((c) => c[2] === 'finish_quest').length, 1, 'not again');
});

test('a finished quest whose giver is right where you stand: turned in without walking', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.position = { x: 1400, y: 1000 };
    g.quests = [{ id: 41, title: "Chief's errand", accepted: true, finishable: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: { x: 1400, y: 1000 }, requirements: [] }];
  });
  T.state.atGiverDone = { tecumseh: Date.now() }; // (the arrival visit already happened)
  await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'finish_quest').length, 1);
  assert.equal(g.TaskQueue.queue.filter((t) => t.type === 'walk').length, 0, 'no walk to where you already are');
});

test('plan ahead: lists crafting and the next jobs in order, and changes nothing', async () => {
  const { g, T } = boot((g) => {
    FIELD_COOK(g, 10);
    g.Character.energy = 150;
    g.bag[2101000] = 4;
    g.bag[2102000] = 2;
    g.quests = [{ id: 9, title: 'Berries for Henry', accepted: true, requirements: [req('Berries 0/2', 'inventory_changed', 2101000, 2)] }];
  });
  await T._.loadJobs();
  await T._.loadMap();
  await T._.loadQuests();
  await T._.loadCraft(true);
  const before = JSON.stringify({ idx: T.state.idx, log: T.state.log.length, q: g.TaskQueue.queue.length, calls: g.calls.length });
  const plan = T._.planAhead();
  assert.equal(JSON.stringify({ idx: T.state.idx, log: T.state.log.length, q: g.TaskQueue.queue.length, calls: g.calls.length }), before, 'nothing changed');
  assert.equal(plan[0], 'Craft 1× Berry pie', plan.join(' | ')); // 2 of the 4 berries stay for the quest
  assert.ok(/^materials Berries 2\/10/.test(plan[1]), plan.join(' | '));
  assert.equal(plan.length, 1 + 4, 'crafting + 4 queue slots: ' + plan.join(' | '));
});

test('NPC duels (on): in town, lowest ready NPC, in the duel set; a lost duel pauses them for 6 hours', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.energy = 150;
    g.Character.health = 440;
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'cubby'), { queueId: 5 })];
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 2, npc_name: 'Big Joe', npc_level: 30, arrival_delta: 0 }, { duelnpc_id: 1, npc_name: 'Drunk', npc_level: 12, arrival_delta: 0 }] } };
    g.duelResults = [{ error: false, health: 400, experience: 35, data: { duelResult: 'You won' } }, { error: false, health: 380, attacker_died: true, data: { duelResult: 'You lost' } }];
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.itemDefs[3003000] = { item_id: 3003000, name: 'Duel hat', type: 'head' };
    g.worn.head = 3001000;
    g.bag[3003000] = 1;
    g.bestSkillSet = [3003000];
  });
  T.state.settings.duelNpc = true;
  T.state.defaultWear = { head: 3001000 };
  await T.step();
  const fights = g.calls.filter((c) => c[2] === 'duel_npc');
  assert.deepEqual(fights.map((c) => c[3]), [{ duelnpc_id: 1 }], 'the level 12 NPC, not the level 30 one');
  assert.deepEqual(g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]), [3003000, 3001000], 'duel hat on, normal hat back');
  assert.equal(T.state.report.duels.won, 1);
  T.caches.duelWait = 0;
  await T.step();
  assert.equal(T.state.report.duels.lost, 1);
  T.caches.duelWait = 0;
  await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'duel_npc').length, 2, 'paused after the loss');
  assert.match(logText(T), /lost, no NPC duels for 6 hours/);
});

test('clothes between jobs: the duel set when you choose it', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.itemDefs[3002000] = { item_id: 3002000, name: 'Farmer hat', type: 'head' };
    g.itemDefs[3003000] = { item_id: 3003000, name: 'Duel hat', type: 'head' };
    g.worn.head = 3001000;
    g.bag[3002000] = 1;
    g.bag[3003000] = 1;
    g.bestSet[7] = [3002000];
    g.bestSkillSet = [3003000];
  });
  T.state.settings.autoEquip = true;
  T.state.settings.gearNormal = 'duel';
  T.state.settings.queueSlots = 1;
  await T.step(); // queues Tending cotton
  await T.step(); // it runs: farmer hat
  g.TaskQueue.queue = [];
  g.Character.energy = 0;
  await T.step(); // no job runs: the duel set
  assert.deepEqual(g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]), [3002000, 3003000], 'farmer hat for the job, then the duel hat');
  assert.equal(g.worn.head, 3003000);
  assert.deepEqual(T._.parseSkills('aim:1, dodge: 2; bogus, tactic=0.5'), { aim: 1, dodge: 2, tactic: 0.5 });
});

test('crafting next to quests: up to 25 % of the queue for materials when that job is about as near', async () => {
  const { g, T } = boot((g) => {
    FIELD_COOK(g, 10); // Berry pie: berries ×2 + sugar ×1, materials for 5
    g.Character.energy = 150;
    g.quests = [{ id: 77, title: 'Posters', accepted: true, requirements: [req('Fort duty (0/20)', 'task-finish-job', 14, 20)] }];
  });
  globalThis.Premium = { hasBonus: (k) => k === 'automation' }; // 9 slots -> 2 for crafting
  await T.step();
  globalThis.Premium = { hasBonus: () => false };
  const q = queued(g);
  assert.equal(q.length, 9, q.join(', '));
  assert.equal(q.filter((x) => x.startsWith('Fort duty')).length, 7, 'quest runs: ' + q.join(', '));
  assert.equal(q.filter((x) => x.startsWith('Picking berries') || x.startsWith('Sugar cane')).length, 2, 'crafting share: ' + q.join(', '));
  assert.match(logText(T), /crafting share 1\/2/);
});

// ---------------------------------------------------------------- v1.1: the trip after the automation bonus, money away from home
test('trip: works as usual while automation lasts; then home to bank everything, walk there, accept on arrival', async () => {
  const DEST = { x: 2800, y: 1000 };
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 50;
    g.questLocs = { 2: [[DEST.x, DEST.y]] };
    g.employers['2'] = [{ id: 1602, title: 'Field Cook training 2', accepted: false, acceptable: true }];
  });
  globalThis.Premium = { hasBonus: (k) => k === 'automation' };
  T.state.settings.workOnTheWay = false;
  await T._.loadMap();
  const places = T._.tripPlaces();
  assert.equal(places[0].key, '2');
  T.state.trip = { key: '2', x: DEST.x, y: DEST.y, name: 'Quest location 2', when: 'auto', bank: true, phase: 'wait', walks: 0, at: Date.now() };
  T.state.settings.queueSlots = 2;
  await T.step();
  assert.deepEqual(queued(g), ['Tending cotton@3600', 'Tending cotton@3600'], 'normal work while the bonus lasts');
  assert.match(T._.planAhead().join(' | '), /When the automation bonus ends: walk home, bank everything, then walk to Quest location 2/);
  // the bonus ends: the queued jobs finish, then home
  globalThis.Premium = { hasBonus: () => false };
  g.TaskQueue.queue.pop();
  await T.step();
  assert.deepEqual(queued(g), ['Tending cotton@3600', 'walk'], 'walk home after what is queued');
  assert.deepEqual(g.TaskQueue.queue[1].data, { unitId: 55, type: 'town' });
  // home, queue empty: bank everything (10 % to the town), then the walk there
  g.TaskQueue.queue = [];
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T.step();
  assert.deepEqual(g.calls.filter((c) => c[1] === 'building_bank' && c[2] !== 'get_data').map((c) => c[2] + ':' + c[3].amount), ['city_deposit:5', 'deposit:45']);
  await T.step();
  assert.deepEqual(queued(g), ['walk']);
  assert.deepEqual(g.TaskQueue.queue[0].data, { unitId: '2', type: 'questgiver' });
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 1, 'nothing else while on the way');
  // arrived: the quest there is accepted, the trip is over
  g.TaskQueue.queue = [];
  g.Character.position = { x: DEST.x, y: DEST.y };
  await T.step();
  assert.deepEqual(g.calls.find((c) => c[1] === 'quest_employer')[3], { employer: '2', x: DEST.x, y: DEST.y });
  assert.ok(g.calls.some((c) => c[2] === 'accept_quest' && c[3].quest_id === 1602));
  assert.equal(T.state.trip, null);
  assert.match(logText(T), /Trip: arrived at Quest location 2/);
});

test('trip: the game will not walk to the quest location -> the nearest town instead', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.questLocs = { 14: [[2800, 1000]] };
    g.towns = { 7: { town_id: 7, x: 2750, y: 1000, name: 'Dusty Gulch' } };
    g.refuse = (t) => t.type === 'walk' && t.data.type === 'questgiver';
  });
  T.state.settings.workOnTheWay = false;
  T.state.trip = { key: '14', x: 2800, y: 1000, name: 'Quest location 14', when: 'now', bank: false, phase: 'wait', walks: 0, at: Date.now() };
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 7, type: 'town' }]);
  assert.match(logText(T), /walking to Dusty Gulch, the nearest town, instead/);
});

test('money away from home: $2000 far from home -> stop at the nearby bank with the lowest fee, bank 50 %', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 2000;
    g.Character.position = { x: 20000, y: 1000 }; // far from home (1100,1000)
    g.towns = { 8: { town_id: 8, x: 20200, y: 1000, name: 'Cheapville' }, 9: { town_id: 9, x: 20100, y: 1000, name: 'Pricey' }, 10: { town_id: 10, x: 20150, y: 1000, name: 'No bank' } };
    g.fees = { 8: 18, 9: 30 };
  });
  T.state.settings.awayBank = true; // off by default since v1.3 (home bank only)
  T.state.settings.maxTravelMin = 0;
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 8, type: 'town' }], 'Cheapville (18 %), not Pricey (30 %)');
  assert.match(logText(T), /stopping in Cheapville .*fee 18%\) to bank 50% of it/);
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 1, 'no new work until it is banked');
  g.TaskQueue.queue = [];
  g.Character.position = { x: 20200, y: 1000 };
  await T.step();
  const dep = g.calls.filter((c) => c[1] === 'building_bank' && c[2] === 'deposit');
  assert.deepEqual(dep.map((c) => c[3]), [{ town_id: 8, amount: 1000 }], 'half, once');
  assert.equal(g.Character.money, 1000);
  assert.ok(g.TaskQueue.queue.length > 0, 'back to work');
});

test('money: $5000 and home is near -> walks home to bank (low fee), not to the 18 % bank next door', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 5000;
    g.towns = { 8: { town_id: 8, x: 1200, y: 1000, name: 'Neighbour' } };
    g.fees = { 8: 18 };
  });
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 55, type: 'town' }]);
  g.TaskQueue.queue = [];
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T.step();
  assert.deepEqual(g.calls.filter((c) => c[2] === 'deposit').map((c) => c[3].town_id), [55]);
});

// ---------------------------------------------------------------- v1.2: items, levels, sword master, trips in a row
test('item names: the game throwing for a base id no longer hides the name (report showed "item 706")', async () => {
  const { g, T } = boot((g) => {
    g.strictItems = true;
    g.Character.energy = 150;
    g.quests = [JSON.parse(JSON.stringify(QUESTS[3]))];
  });
  T.state.settings.queueSlots = 1;
  await T.step();
  g.bag[2101000] = 2;
  await T.step();
  assert.match(T._.reportText(), /Berries \+2/);
});

test('items: opens product bags, learns a recipe it can, not one above its skill', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    FIELD_COOK(g, 5);
    g.Character.energy = 150;
    g.itemDefs[3100000] = { item_id: 3100000, name: 'Bag with a common product', type: 'yield', usetype: 'use' };
    g.itemDefs[20001000] = { item_id: 20001000, name: 'Recipe: Cook tomato puree', type: 'recipe', profession_id: 1, craftitem: 2118000, min_level: 0, max_level: 10, resources: [] };
    g.itemDefs[20002000] = { item_id: 20002000, name: 'Recipe: Stew', type: 'recipe', profession_id: 1, craftitem: 2119000, min_level: 50, max_level: 100, resources: [] };
    g.bag[3100000] = 1;
    g.bag[20001000] = 1;
    g.bag[20002000] = 1;
    g.useResults = { 3100000: { items: [{ item_id: 2102000, count: 2 }] }, 20001000: { items: [], learn: true } };
  });
  for (let i = 0; i < 3; i++) {
    T.caches.useWait = 0;
    await T.step();
  }
  const used = g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id);
  assert.deepEqual(used.sort(), [3100000, 20001000].sort(), 'the bag and the puree recipe, not the stew (skill 50)');
  assert.match(logText(T), /Opened Bag with a common product: 2× Sugar/);
  assert.match(logText(T), /Learned the recipe Recipe: Cook tomato puree/);
});

test('items: a quest asks to wear a headband that is in the bag -> put on and kept on', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.itemDefs[2105000] = { item_id: 2105000, name: 'Black headband', type: 'head' };
    g.itemDefs[3002000] = { item_id: 3002000, name: 'Farmer hat', type: 'head' };
    g.worn.head = 3001000;
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.bag[2105000] = 1;
    g.bag[3002000] = 1;
    g.bestSet[7] = [3002000];
    g.quests = [JSON.parse(JSON.stringify(QUESTS[0]))]; // "Equip Black headband 0/1"
  });
  T.state.settings.autoEquip = true;
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.equal(g.worn.head, 2105000, 'headband on');
  assert.match(logText(T), /Put on Black headband for quest "The right outfit/);
  await T.step(); // a job runs: its best set would want the farmer hat on the head
  assert.equal(g.worn.head, 2105000, 'kept on for the quest');
});

test('clothes: the fastest horse for walks (your own walk too)', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.itemDefs[604000] = { item_id: 604000, name: 'Donkey', type: 'animal', speed: 0.9 };
    g.itemDefs[605000] = { item_id: 605000, name: 'Mustang', type: 'animal', speed: 0.6 };
    g.itemDefs[607000] = { item_id: 607000, name: 'Mule', type: 'animal', speed: 0.8 };
    g.worn.animal = 604000;
    g.bag[605000] = 1;
    g.bag[607000] = 1;
    g.TaskQueue.queue = [Object.assign(g.TaskWalk('grandpa', 'questgiver', 1500, 1000), { queueId: 9001 })];
  });
  T.state.settings.autoEquip = true;
  await T.step();
  assert.equal(g.worn.animal, 605000, 'Mustang (0.6) for the walk');
  g.TaskQueue.queue = [];
  g.Character.energy = 0;
  await T.step();
  assert.equal(g.worn.animal, 604000, 'back to the Donkey after');
});

test('levels: XP to the next level and to level 30 (your numbers: 13,575 XP at level 22)', async () => {
  const { g, T } = boot((g) => {
    g.Character.level = 22;
    g.Character.experience = 13575;
  });
  assert.equal(T._.levelStart(22), 12012);
  assert.match(T._.levelLine(null), /^Level 23 in 54 XP · level 30 in 15,657 XP$/);
});

test('"Resolve: The sword master" on its own quest, giver on the map -> walks there and opens it', async () => {
  const SM = { x: 1600, y: 1000 };
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 538, title: 'The sword master (Save the saloon, part 2)', accepted: true, employer: 'swordmaster', employer_name: 'The sword master', employer_coords: SM, requirements: [req('Resolve: The sword master (Save the saloon, part 2)', null)] }];
    g.employers.swordmaster = [];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false;
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 'swordmaster', type: 'questgiver' }]);
  g.TaskQueue.queue = [];
  g.Character.position = SM;
  await T.step();
  assert.deepEqual(g.calls.find((c) => c[1] === 'quest_employer')[3], { employer: 'swordmaster', x: SM.x, y: SM.y });
});

test('trips in a row: the sword master, then the Master Field Cook', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
  });
  T.state.settings.workOnTheWay = false;
  T.state.trip = { key: '14', x: 1600, y: 1000, name: 'Sword master spot', when: 'now', bank: false, phase: 'wait', walks: 0, at: Date.now() };
  T.state.tripQueue = [{ key: '2', x: 2800, y: 1000, name: 'Master Field Cook spot', when: 'now', bank: false, phase: 'wait', walks: 0, at: Date.now() }];
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: '14', type: 'questgiver' }]);
  g.TaskQueue.queue = [];
  g.Character.position = { x: 1600, y: 1000 };
  await T.step();
  assert.equal(T.state.trip.name, 'Master Field Cook spot');
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: '2', type: 'questgiver' }]);
});

test('daily login bonus: collected once a day', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 150));
  await T.step();
  await T.step();
  assert.equal(g.calls.filter((c) => c[1] === 'loginbonus').length, 1);
  assert.match(logText(T), /Collected the daily login bonus: \+120 XP/);
});

test('run length by drop chance vs time: Berries 0/1 -> three 10 min runs (30 min) instead of one hour', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 31, title: 'Berry', accepted: true, requirements: [req('Berries 0/1', 'inventory_changed', 2101000, 1)] }];
  });
  T.state.settings.queueSlots = 3;
  await T.step();
  // 15 s: 34 runs (34 energy) · 10 min: 3 runs, 30 min, 15 energy · 1 h: 1 run, 60 min, 12 energy -> 10 min
  assert.deepEqual(queued(g), ['Picking berries@600', 'Picking berries@600', 'Picking berries@600']);
});

test('"Go to Tecumseh": his spot comes as a list of points ([[x, y]], live) -> walks there, but only once level 25 is reached', async () => {
  const setup = (lvl25) => (g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 1588, title: 'Reach level 25 (Education)', accepted: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: [[1400, 1000]], requirements: [req('Go to Tecumseh', null), req('Reached level 25', null)] }];
    g.quests[0].requirements[0].jsInfo = { type: 'task-finish-walk', value: 1 };
    if (lvl25) g.quests[0].requirements[1].solved = true;
  };
  const a = boot(setup(false));
  a.T.state.settings.queueSlots = 1;
  a.T.state.settings.workOnTheWay = false;
  await a.T.step();
  assert.ok(!a.g.TaskQueue.queue.some((t) => t.data && t.data.type === 'questgiver'), 'no walk to Tecumseh while level 25 is open');
  assert.match(logText(a.T), /Go to Tecumseh waits until Reached level 25 is done/);
  const { g, T } = boot(setup(true));
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false;
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 'tecumseh', type: 'questgiver' }]);
});

test('steady choices: every run queued for an item uses the same length and job, run after run', async () => {
  // quest items
  const a = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 31, title: 'Berry', accepted: true, requirements: [req('Berries 0/2', 'inventory_changed', 2101000, 2)] }];
  });
  globalThis.Premium = { hasBonus: (k) => k === 'automation' };
  await a.T.step();
  const berries = queued(a.g).filter((x) => x.startsWith('Picking berries'));
  assert.ok(berries.length >= 2, queued(a.g).join(', '));
  assert.equal(new Set(berries).size, 1, 'one run length: ' + berries.join(', '));
  // crafting materials during the XP grind
  const b = boot((g) => {
    FIELD_COOK(g, 10);
    g.Character.energy = 150;
  });
  await b.T.step();
  globalThis.Premium = { hasBonus: () => false };
  const mats = queued(b.g).filter((x) => x.startsWith('Picking berries'));
  assert.ok(mats.length >= 2, queued(b.g).join(', '));
  assert.equal(new Set(mats).size, 1, 'one run length: ' + mats.join(', '));
});

// ---------------------------------------------------------------- v1.3
test('priority: a nearly finished quest (1 item left) beats a nearer stop for a fresh quest', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.bag[2105000] = 1;
    g.quests = [
      { id: 278, title: 'Celebrate IV', accepted: true, requirements: [req('Sugar 0/1', 'inventory_changed', 2102000, 1), req('Black headband 1/1', 'inventory_changed', 2105000, 1)] },
      { id: 900, title: 'Fresh one', accepted: true, requirements: [req('Cotton 0/1', 'inventory_changed', 2106000, 1), req('Berries 0/9', 'inventory_changed', 2101000, 9), req('Union flag 0/1', 'inventory_changed', 2104000, 1)] },
    ];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false;
  T.state.settings.farmMaterials = false;
  await T.step();
  assert.match(queued(g)[0], /^Sugar cane@/, 'sugar for the nearly done quest: ' + queued(g));
});

test('money: $3000 stays in the pocket; $10,000 walks home even from an hour away; other banks unused', async () => {
  const a = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 3000;
    g.Character.position = { x: 1150, y: 1000 };
  });
  a.T.state.settings.queueSlots = 1;
  a.T.state.settings.duelSafeCash = 0; // (duel safety off: the $5k rule alone)
  await a.T.step();
  assert.ok(!a.g.TaskQueue.queue.some((t) => t.data && t.data.type === 'town'), 'no walk home for $3000');
  const safe = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 1500;
    g.Character.position = { x: 1150, y: 1000 };
  });
  safe.T.state.settings.queueSlots = 1;
  await safe.T.step();
  assert.deepEqual(safe.g.TaskQueue.queue.map((t) => t.data), [{ unitId: 55, type: 'town' }], 'duel safety: $1500 walks home to the bank');
  const b = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 10000;
    g.Character.position = { x: 9000, y: 9000 }; // far
    g.towns = { 8: { town_id: 8, x: 9050, y: 9000, name: 'Next door' } };
    g.fees = { 8: 5 };
  });
  b.T.state.settings.queueSlots = 1;
  b.T.state.settings.bankWalkMaxMin = 100000;
  await b.T.step();
  assert.deepEqual(b.g.TaskQueue.queue.map((t) => t.data), [{ unitId: 55, type: 'town' }]);
  assert.ok(!b.g.calls.some((c) => c[2] === 'deposit'), 'no deposit in another town');
});

test('skill points: attribute to strength, a few skill points open a quest job, the rest to construction', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.jsp = { 5: 3 }; // Guarding the fort: 3 - malus 5 = -2 labor points -> 3 short
    g.skills = { open_attrPoints: 1, open_skillPoints: 5, skills: { build: 4 } };
    g.quests = [{ id: 1301, title: 'Bravery', accepted: true, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] }];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.skillFocus = 'build'; // construction picked (the default is 'auto' since 1.9)
  await T.step();
  assert.deepEqual(g.skillSaved, { attribute_modifications: { strength: 1 }, skill_modifications: { aim: 3, build: 2 }, attribute_points_used: 1, skill_points_used: 5 });
  assert.match(logText(T), /Skill points spent: 1 → Strength, 3 → Aiming, 2 → Construction/);
});

test('market: a quest item no job gives -> bought at the tailor in the home town (within the limit)', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 500;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.itemDefs[2105000] = { item_id: 2105000, name: 'Black headband', type: 'head', price: 40, sell_price: 20 };
    g.shops = { tailor: { trader_inv: [{ item_id: 2105000 }], charge: 1 } };
    g.quests = [{ id: 17, title: 'The right outfit', accepted: true, requirements: [req('Black headband 0/1', 'inventory_changed', 2105000, 1)] }];
  });
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  await T._.maybeMarket([]);
  assert.ok(g.calls.some((c) => c[1] === 'building_tailor' && c[2] === 'buy' && c[3].item_id === 2105000), 'bought at the tailor');
  assert.equal(g.bag[2105000], 1);
  assert.match(logText(T), /Bought Black headband at the tailor for \$40/);
});

test('market: not in a shop -> the cheapest home-market offer under the limit; nothing there -> a buy order', async () => {
  const setup = (withOffers) => (g) => {
    g.Character.money = 500;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.itemDefs[2105000] = { item_id: 2105000, name: 'Black headband', type: 'head', price: 40, sell_price: 20 };
    if (withOffers)
      g.market = [
        { market_offer_id: 1, item_id: 2105000, item_count: 1, max_price: 900, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y, market_town_name: HOME.name },
        { market_offer_id: 2, item_id: 2105000, item_count: 1, max_price: 60, auction_ends_in: 999, market_town_x: 5000, market_town_y: 5000, market_town_name: 'Far' },
        { market_offer_id: 3, item_id: 2105000, item_count: 1, max_price: 75, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y, market_town_name: HOME.name },
      ];
    g.quests = [{ id: 17, title: 'The right outfit', accepted: true, requirements: [req('Black headband 0/1', 'inventory_changed', 2105000, 1)] }];
  };
  const a = boot(setup(true));
  await a.T._.loadJobs(true);
  await a.T._.loadQuests(true);
  await a.T._.maybeMarket([]);
  const bids = a.g.calls.filter((c) => c[2] === 'bid').map((c) => c[3].market_offer_id);
  assert.deepEqual(bids, [3], 'home market, under $300: offer 3 (not the $900 one, not the far town)');
  assert.equal(a.g.bag[2105000], 1, 'picked up');
  const b = boot(setup(false));
  await b.T._.loadMap();
  await b.T._.loadJobs(true);
  await b.T._.loadQuests(true);
  await b.T._.maybeMarket([]);
  const put = b.g.calls.find((c) => c[2] === 'putup');
  assert.ok(put && put[3].direction === 'BUY' && put[3].maxprice === 40 && put[3].town_id === 55, 'buy order at home for $40: ' + JSON.stringify(put && put[3]));
});

test('market: surplus sold into a buy order that pays more than the store; a cheap offer bought and sold to the store', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.Character.money = 500;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.itemDefs[2120000] = { item_id: 2120000, name: 'Feather', type: 'yield', usetype: 'none', price: 10, sell_price: 4 };
    g.itemDefs[2121000] = { item_id: 2121000, name: 'Gold nugget dust', type: 'yield', usetype: 'none', price: 200, sell_price: 100 };
    g.bag[2120000] = 13;
    g.marketBuy = [{ market_offer_id: 7, item_id: 2120000, item_count: 10, max_price: 90, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y, direction: 'BUY' }];
    g.market = [{ market_offer_id: 8, item_id: 2121000, item_count: 1, max_price: 50, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y }];
  });
  await T._.maybeMarket([]);
  assert.ok(g.calls.some((c) => c[2] === 'bid' && c[3].market_offer_id === 7 && c[3].direction === 'BUY'), 'sold 10 feathers for $90 (store: $40)');
  assert.ok(g.calls.some((c) => c[2] === 'bid' && c[3].market_offer_id === 8), 'bought the $50 dust');
  assert.ok(g.calls.some((c) => c[2] === 'sell' && c[3].item_id === 2121000), '...and sold it to the store for $100');
});

test('items: XP items used, buffs and fort battle items kept', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.itemDefs[3200000] = { item_id: 3200000, name: 'Book of experience', type: 'yield', usetype: 'use', usebonus: ['Experience: +100'] };
    g.itemDefs[3201000] = { item_id: 3201000, name: 'Weightstone', type: 'yield', usetype: 'buff', usebonus: ['Damage +5'] };
    g.itemDefs[3202000] = { item_id: 3202000, name: 'All-purpose travel bag for Fort Battles', type: 'yield', usetype: 'use', usebonus: ['Energy +10'] };
    g.bag[3200000] = 1;
    g.bag[3201000] = 1;
    g.bag[3202000] = 1;
    g.useResults = { 3200000: { items: [] } };
  });
  await T._.maybeUseHelpers([]);
  assert.deepEqual(g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id), [3200000]);
});

test('away mode: a trip set to "when I am away" starts only in away mode', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
  });
  T.state.settings.workOnTheWay = false;
  T.state.trip = { key: '14', x: 1600, y: 1000, name: 'Sword master spot', when: 'away', bank: false, phase: 'wait', walks: 0, at: Date.now() };
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.ok(!g.TaskQueue.queue.some((t) => t.data && t.data.type === 'questgiver'), 'no trip without away mode');
  g.TaskQueue.queue = [];
  T._.setAway(3);
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: '14', type: 'questgiver' }]);
});

test('player duels: off by default; on -> a clearly weaker opponent (not your town), only with the cash banked', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.duelLevel = 20;
    g.Character.health = 440;
    g.Character.money = 900;
    g.opponents = [
      { player_id: 1, player_name: 'Townmate', duellevel: 5, town_name: 'Hometown' },
      { player_id: 2, player_name: 'Tough', duellevel: 19, town_name: 'Elsewhere' },
      { player_id: 3, player_name: 'Easy', duellevel: 12, town_name: 'Elsewhere' },
    ];
  });
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  T.state.settings.queueSlots = 2;
  assert.equal(await T._.maybeDuelPlayer([]), false, 'off by default');
  T.state.settings.duelPlayers = true;
  T.caches.pduelWait = 0;
  assert.equal(await T._.maybeDuelPlayer([]), false, '$900 in the pocket: bank first');
  g.Character.money = 50;
  T.caches.pduelWait = 0;
  assert.equal(await T._.maybeDuelPlayer([]), true);
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ player_id: 3 }]);
  delete globalThis.TaskDuel;
});

test('diagnostics: runs through in the fake game and lists the new parts', async () => {
  const { T } = boot((g) => {
    g.Character.energy = 150;
    g.skills = { open_attrPoints: 0, open_skillPoints: 0, skills: {} };
  });
  const rep = await T.diagnostics();
  assert.ok(rep.version && rep.skills && rep.watchdog && Array.isArray(rep.errors), JSON.stringify(Object.keys(rep)));
});

test('steps that solve themselves are not "do this yourself": a level, another quest of yours', async () => {
  const { T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [
      { id: 1588, title: 'Reach level 25 (Education)', accepted: true, requirements: [req('Reached level 25', null)] },
      { id: 1303, title: 'Red hand (The avenger)', accepted: true, requirements: [req('Resolve: Wisdom (The avenger)', null)] },
      { id: 1304, title: 'Wisdom (The avenger)', accepted: true, requirements: [req('Berries 0/2', 'inventory_changed', 2101000, 2)] },
    ];
  });
  T.state.settings.queueSlots = 1;
  await T.step();
  const text = logText(T);
  assert.doesNotMatch(text, /Do this one yourself/);
  assert.match(text, /waits for level 25/);
  assert.match(text, /finishes once "Wisdom \(The avenger\)" is done/);
});

test('far trips: the sword master spot is found by name, and the trip waits for away mode', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.questLocs = { 2: [[2800, 1000]], 14: [[1900, 1000]] };
    g.locNames = { 14: 'The sword master' };
    g.quests = [{ id: 538, title: 'The sword master (Save the saloon, part 2)', accepted: true, employer: 'indian', requirements: [req('Resolve: The sword master (Save the saloon, part 2)', null)] }];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false;
  await T.step();
  const sw = T._.farGoals().find((x) => x.id === 'sword');
  assert.equal(sw.key, '14', 'found at location 14');
  assert.ok(!T.state.trip, 'no trip while you are here');
  assert.doesNotMatch(logText(T), /Do this one yourself: quest "The sword master/);
  g.TaskQueue.queue = [];
  T._.setAway(3);
  await T.step();
  assert.equal(T.state.trip && T.state.trip.goal, 'sword');
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: '14', type: 'questgiver' }]);
});

test('far trips: too far for the away time -> waits; the night window counts like away mode', async () => {
  const { T } = boot((g) => {
    g.Character.energy = 150;
    g.questLocs = { 28: [[30000, 1000]] }; // ~8 h at 1 s per pixel
  });
  const mfc = T._.farGoals().find((x) => x.id === 'mfc');
  Object.assign(mfc, { key: '28', x: 30000, y: 1000 });
  T._.setAway(1);
  assert.equal(T._.farGoalStep([]), false, '1 h away: an 8 h walk waits');
  T._.setAway(12);
  assert.equal(T._.farGoalStep([]), true, '12 h away: it goes');
  T.state.trip = null;
  T._.setAway(0);
  mfc.triedAt = 0;
  const h = new Date().getHours();
  T.state.settings.farNight = true;
  T.state.settings.farNightFrom = h;
  T.state.settings.farNightTo = (h + 12) % 24;
  assert.ok(T._.nightLeft() > 0, 'inside the night window');
  assert.equal(T._.farGoalStep([]), true, 'the night window starts it too');
});

test('v1.4 (quests only): crafting off, every quest automation on; "Field Cook training 2" is a far trip', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 1601, title: 'Field Cook training 1 (Mentor)', accepted: true, employer: 'barkeeper', requirements: [req('Resolve: Field Cook training 2 (Mentor)', null)] }];
  }, { running: true, settingsVersion: 10, settings: { autoCraft: true, farmMaterials: true, craftSharePct: 25, acquireRepeatable: false, acceptFollowUps: false } });
  const s = T.state.settings;
  assert.equal(s.autoCraft, false);
  assert.equal(s.farmMaterials, false);
  assert.equal(s.craftSharePct, 0);
  assert.equal(s.acquireRepeatable, true);
  assert.equal(s.acceptFollowUps, true);
  T.state.settings.queueSlots = 1;
  await T.step();
  const log = logText(T);
  assert.doesNotMatch(log, /Do this one yourself/);
  assert.match(log, /the Master Field Cook is a far trip/);
  assert.ok(!g.calls.some((c) => /craft/.test(c[1] || '') && c[2] === 'start_craft'), 'nothing crafted');
});

test('shopping list: says you have no Black headband and where it is sold; walks home to buy it; a near-town offer is bought and picked up', async () => {
  const headband = (g) => {
    g.Character.energy = 150;
    g.Character.money = 500;
    g.itemDefs[2105000] = { item_id: 2105000, name: 'Black headband', type: 'head', price: 40, sell_price: 20 };
    g.quests = [{ id: 17, title: 'The right outfit', accepted: true, requirements: [req('Equip Black headband 0/1', 'wear_changed', 2105000, 1)] }];
  };
  const { g, T } = boot((g) => {
    headband(g);
    g.Character.position = { x: HOME.x + 600, y: HOME.y }; // 10 min from home
    g.shops = { tailor: { trader_inv: [{ item_id: 2105000 }], charge: 1 } };
  });
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  await T._.checkWanted(true);
  assert.match(logText(T), /Black headband \(for "The right outfit"\): you don't have one\. sold at your tailor \(\$40\).*Plan: buys it at the tailor for \$40 when home/);
  assert.equal(await T._.shopWalk([]), true, 'walks home for it');
  assert.equal(g.TaskQueue.queue.length, 1);
  assert.match(logText(T), /Walking home to buy Black headband/);
  assert.equal(await T._.shopWalk([]), false, 'not twice');

  const b = boot((g) => {
    headband(g);
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.towns = { 8: { town_id: 8, x: HOME.x + 600, y: HOME.y, name: 'Next town' } };
    g.market = [
      { market_offer_id: 5, item_id: 2105000, item_count: 1, max_price: 80, auction_ends_in: 999, market_town_x: HOME.x + 600, market_town_y: HOME.y, market_town_name: 'Next town' },
      { market_offer_id: 6, item_id: 2105000, item_count: 1, max_price: 20, auction_ends_in: 999, market_town_x: HOME.x + 9000, market_town_y: HOME.y, market_town_name: 'Far away' },
    ];
  });
  await b.T._.loadMap();
  await b.T._.loadJobs(true);
  await b.T._.loadQuests(true);
  await b.T._.maybeMarket([]);
  assert.deepEqual(b.g.calls.filter((c) => c[2] === 'bid').map((c) => c[3].market_offer_id), [5], 'the near town, not the 2.5 h one');
  assert.equal(b.T.state.pickups.length, 1);
  assert.equal(b.T.state.pickups[0].town.id, 8);
  assert.equal(await b.T._.pickupStep([]), true, 'walks there');
  b.g.Character.position = { x: HOME.x + 600, y: HOME.y };
  b.g.TaskQueue.queue = [];
  assert.equal(await b.T._.pickupStep([]), true, 'picks it up');
  assert.ok(b.g.calls.some((c) => c[2] === 'fetch_all' && c[3].townId === 8));
  assert.equal(b.g.bag[2105000], 1);
  assert.equal(b.T.state.pickups.length, 0);
});

test('far trips: a spot your quests know is named (Tecumseh), the rest keep their number', async () => {
  const { T } = boot((g) => {
    g.questLocs = { 1: [[2000, 1000]], 2: [[9000, 1000]] };
    g.quests = [{ id: 1588, title: 'Reach level 25 (Education)', accepted: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: [[2000, 1000]], requirements: [req('Reached level 25', null)] }];
  });
  await T._.loadMap();
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  assert.equal(T._.locLabel('1'), 'Tecumseh');
  assert.equal(T._.locLabel('2'), 'quest location 2');
});

test('farm tab: XP mode skips quest items for the best XP per energy; money mode the best $; the timer goes back to quests', async () => {
  const { g, T } = boot((g) => {
    g.quests = JSON.parse(JSON.stringify(QUESTS));
    g.Character.energy = 150;
  });
  await T._.loadMap();
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  const quest = T._.planNext([]);
  assert.doesNotMatch(quest.why || '', /farm/i, 'quests by default');
  T.state.settings.farmMode = 'xp';
  T.state.settings.buildTown = false;
  const xp = T._.planNext([]);
  const from = T._.queueEndPos([]);
  assert.match(xp.why, /^XP farm: /);
  const near = (m) => T._.topJobs(from, m, 20).find((c) => c.walk <= 30 * 60);
  assert.equal(xp.jobId, near('xp').job.id, 'the best XP per energy within 30 min (Gold prospecting is 3 h away)');
  T.state.settings.farmMode = 'money';
  const money = T._.planNext([]);
  assert.match(money.why, /^Money farm: /);
  assert.equal(money.jobId, near('money').job.id, 'the best $ per energy within 30 min');
  T.state.farmUntil = Date.now() - 1;
  assert.equal(T._.farmMode(), 'quests');
  assert.equal(T.state.settings.farmMode, 'quests');
  assert.match(logText(T), /Farm time is over: back to quests/);
});

test('skill points, XP focus: points go to the locked job with the most XP per energy (Gold prospecting)', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [];
    g.jsp = { 4: 10 }; // Gold prospecting: 10 - malus 15 = -5 labor points -> 6 short
    g.skills = { open_attrPoints: 1, open_skillPoints: 5, skills: { build: 4 } };
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.skillFocus = 'xp';
  await T._.loadJobs(true);
  const t = T._.xpUnlockTarget();
  assert.equal(t.job.name, 'Gold prospecting');
  assert.equal(t.skill, 'aim');
  await T.step();
  assert.deepEqual(g.skillSaved, { attribute_modifications: { dexterity: 1 }, skill_modifications: { aim: 5 }, attribute_points_used: 1, skill_points_used: 5 });
  assert.match(logText(T), /working towards Gold prospecting \(33\.3 XP per energy, your best now 15\.0\): it opens now/);
});

test('turn-in: a quest already turned in is not tried again before the quest log is re-read', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
  });
  const quest = { id: 278, title: 'Celebrate IV', employer: 'barkeeper', rewardOptions: 0 };
  T.state.settings.acceptFollowUps = false;
  assert.equal(await T._.finishQuest(quest), true);
  assert.equal(await T._.finishQuest(quest), false);
  assert.equal(g.calls.filter((c) => c[2] === 'finish_quest').length, 1);
  assert.doesNotMatch(logText(T), /Could not turn in/);
});

test('v1.6: crafting off again, XP skill focus and duel safety switched on once', async () => {
  const { T } = boot(null, { running: true, settingsVersion: 11, settings: { autoCraft: true, farmMaterials: true, skillFocus: 'build', duelSafeCash: 0 } });
  const s = T.state.settings;
  assert.equal(s.autoCraft, false);
  assert.equal(s.farmMaterials, false);
  assert.equal(s.skillFocus, 'balanced', 'v1.9.3: the all-round build, not construction');
  assert.equal(s.duelSafeCash, 1000);
  const later = boot(null, { running: true, settingsVersion: 13, settings: { skillFocus: 'xp', duelSafeCash: 0 } });
  assert.equal(later.T.state.settings.skillFocus, 'xp', 'your later choice stays');
  assert.equal(later.T.state.settings.duelSafeCash, 0);
});

test('level 25 reached: arriving at Tecumseh, "Go to Tecumseh" ticks, the quest is read again and turned in on the spot', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.position = { x: 1400, y: 1000 };
    g.quests = [{ id: 1588, title: 'Reach level 25 (Education)', accepted: true, finishable: false, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: [[1400, 1000]], requirements: [req('Go to Tecumseh', null), req('Reached level 25', null)] }];
    g.quests[0].requirements[0].jsInfo = { type: 'task-finish-walk', value: 1 };
    g.quests[0].requirements[1].solved = true;
  });
  // the game ticks "Go to Tecumseh" once you stand there: the next read of the quest log shows it done
  const orig = globalThis.Ajax.remoteCall;
  globalThis.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'quest_employer') {
      g.quests[0].finishable = true;
      g.quests[0].requirements[0].solved = true;
    }
    return orig.apply(this, arguments);
  };
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.ok(g.calls.some((c) => c[2] === 'finish_quest' && c[3].quest_id === 1588), 'turned in at Tecumseh');
  assert.match(logText(T), /Turned in quest "Reach level 25 \(Education\)"/);
});

test('helper: a quest item that takes a lot of farming is asked from HelperChar once (buy order), what arrives is noted', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 500;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.quests = [{ id: 31, title: 'Berry feast', accepted: true, requirements: [req('Berries 0/40', 'inventory_changed', 2101000, 40)] }];
  });
  T.state.settings.helperAskEnergy = 1; // (the fake berries drop well: ask from 1 energy on)
  T.state.settings.marketSell = false;
  T.state.settings.marketFlip = false;
  await T._.loadMap();
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  const w = T._.helperWants();
  assert.equal(w.length, 1);
  assert.equal(w[0].base, 2101);
  await T._.maybeMarket([]);
  const puts = g.calls.filter((c) => c[2] === 'putup');
  assert.equal(puts.length, 1);
  assert.equal(puts[0][3].direction, 'BUY');
  assert.equal(puts[0][3].item_id, 2101000);
  assert.equal(puts[0][3].itemcount, 40);
  assert.match(logText(T), /Asked HelperChar for 40× Berries/);
  // next visit: the order is still up -> no second one; then 15 arrive
  T.state.lastMarketAt = 0;
  g.pickup = [{ item_id: 2101000, item_count: 15 }];
  await T._.maybeMarket([]);
  assert.equal(g.calls.filter((c) => c[2] === 'putup').length, 1, 'never two orders for the same thing');
  assert.match(logText(T), /Received 15× Berries at the market/);
});

test('helper: wish list by name, wearables above your level are not asked for, the separate receiver script takes over', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 500;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.quests = [];
    g.itemDefs[2190000] = { item_id: 2190000, name: 'Golden gun', type: 'right_arm', level: 99, price: 900, sell_price: 300 };
  });
  T.state.settings.marketSell = false;
  T.state.settings.marketFlip = false;
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  assert.equal(T._.findItemBase('berr'), 2101);
  T.state.helperWishes = { 2101: { count: 5 }, 2190: { count: 1 } };
  assert.deepEqual(T._.helperWants().map((x) => x.base), [2101], 'the level 99 gun waits');
  globalThis.TWR = { version: '1.0.0' };
  try {
    await T._.maybeMarket([]);
    assert.equal(g.calls.filter((c) => c[2] === 'putup').length, 0, 'the receiver script posts the orders');
    assert.match(logText(T), /separate receiver script is installed too/);
  } finally {
    delete globalThis.TWR;
  }
  T.state.lastMarketAt = 0;
  await T._.maybeMarket([]);
  assert.equal(g.calls.filter((c) => c[2] === 'putup' && c[3].item_id === 2101000).length, 1);
  // AutoFarm running on HelperChar itself never orders from itself
  T.state.lastMarketAt = 0;
  T.state.helperPosted = {};
  g.Character.name = 'HelperChar';
  await T._.maybeMarket([]);
  assert.equal(g.calls.filter((c) => c[2] === 'putup' && c[3].item_id === 2101000).length, 1, 'no order on the helper character');
});

test('bank: in town with $4,932 and "deposit at $5,000" set -> duel safety deposits anyway', async () => {
  const { g, T } = boot((g) => {
    g.Character.money = 4932;
    g.Character.position = { x: HOME.x, y: HOME.y };
  });
  T.state.settings.bankAbove = 5000;
  assert.equal(await T._.maybeDeposit([]), true);
  assert.ok(g.calls.some((c) => c[2] === 'deposit'));
  const b = boot((g) => {
    g.Character.money = 4932;
    g.Character.position = { x: HOME.x, y: HOME.y };
  });
  b.T.state.settings.bankAbove = 5000;
  b.T.state.settings.duelSafeCash = 0;
  assert.equal(await b.T._.maybeDeposit([]), false);
  assert.match(logText(b.T), /not depositing: "deposit when cash is at least" is \$5,000/);
});

test('"Window: fort battle overview opened": the game window with those words is opened, once', async () => {
  const { T } = boot((g) => {
    g.quests = [{ id: 900, title: 'To the weapons (Fort battle)', accepted: true, requirements: [req('Window: fort battle overview opened', null)] }];
  });
  let opened = 0;
  globalThis.FortOverviewWindow = { open: () => opened++ };
  try {
    await T._.loadJobs(true);
    await T._.loadQuests(true);
    assert.equal(await T._.openQuestWindows(), true);
    assert.equal(opened, 1);
    assert.match(logText(T), /Opened the game's FortOverviewWindow for quest "To the weapons \(Fort battle\)"/);
  } finally {
    delete globalThis.FortOverviewWindow;
  }
});

test('gear transfer: the helper lists its bag clothes and weapons (spare ones ticked); the list orders each piece at the shop price on the main', async () => {
  const giver = boot((g) => {
    g.bagList = true;
    g.Character.name = 'HelperChar';
    g.itemDefs[106000] = { item_id: 106000, name: 'Precise crossbow', type: 'left_arm', level: 18, price: 900, sell_price: 300 };
    g.itemDefs[873000] = { item_id: 873000, name: 'Rusty bowie knife', type: 'right_arm', level: 5, price: 60, sell_price: 20 };
    g.bag[106000] = 1;
    g.bag[873000] = 2;
  });
  await giver.T._.loadJobs(true);
  const all = giver.T._.bagGear();
  const bow = all.find((x) => x.base === 106);
  assert.ok(bow && bow.weapon && bow.spare === 1, 'the crossbow is spare: ' + JSON.stringify(all));
  const text = giver.T._.gearListText(all.filter((x) => x.spare).map((x) => Object.assign({}, x, { count: x.spare })));
  assert.match(text, /1× Precise crossbow \(level 18\) #106000/);

  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 2000;
    g.Character.level = 25;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.quests = [];
    g.itemDefs[106000] = { item_id: 106000, name: 'Precise crossbow', type: 'left_arm', level: 18, price: 900, sell_price: 300 };
    g.itemDefs[873000] = { item_id: 873000, name: 'Rusty bowie knife', type: 'right_arm', level: 5, price: 60, sell_price: 20 };
  });
  T.state.settings.marketSell = false;
  T.state.settings.marketFlip = false;
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  const items = T._.parseGearList(text).sort((a, b) => a.base - b.base);
  assert.deepEqual(items, [{ base: 106, count: 1 }, { base: 873, count: 2 }], 'both weapons, from the copied text alone');
  T.state.helperWishes = { 106: { count: 1, gear: true }, 873: { count: 2, gear: true } };
  await T._.maybeMarket([]);
  const puts = g.calls.filter((c) => c[2] === 'putup' && c[3].direction === 'BUY');
  assert.deepEqual(puts.map((c) => [c[3].item_id, c[3].itemcount, c[3].maxprice]).sort(), [[106000, 1, 900], [873000, 2, 120]], 'the shop price (the sell value was refused live as too low)');
  assert.equal(T._.dayCount('helper').n, 0, 'gear from your own helper is not counted against the daily limit');
});

test('daily meeting: at the hour (UTC) the main walks home with gear on order, waits, posts the orders and picks up; then back to work', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 500;
    g.Character.level = 25;
    g.Character.position = { x: HOME.x + 600, y: HOME.y }; // 10 min from home
    g.quests = [];
    g.itemDefs[873000] = { item_id: 873000, name: 'Rusty bowie knife', type: 'right_arm', level: 5, price: 60, sell_price: 20 };
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.marketSell = false;
  T.state.settings.marketFlip = false;
  T.state.settings.duelSafeCash = 0;
  T.state.helperWishes = { 873: { count: 1, gear: true } };
  T.state.settings.meetHourUtc = new Date().getUTCHours();
  T.state.settings.meetWaitMin = 120; // (so the test passes at any minute of the hour)
  assert.ok(T._.meetIn() <= 0, 'the meeting is on');
  await T.step();
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 55, type: 'town' }], 'walks home for the meeting');
  assert.match(logText(T), /Meeting time \(.*UTC\)\): walking home to meet HelperChar/);
  // at home: waits, and the order goes up
  g.TaskQueue.queue = [];
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T.step();
  assert.match(logText(T), /Meeting: in .*, waiting here until/);
  assert.ok(g.calls.some((c) => c[2] === 'putup' && c[3].item_id === 873000 && c[3].maxprice === 60), 'the order is up (shop price $60)');
  assert.equal(g.TaskQueue.queue.length, 0, 'no jobs while waiting');
  // the helper delivered: picked up, meeting ends early
  g.pickup = [{ item_id: 873000, item_count: 1 }];
  await new Promise((r) => setTimeout(r, 5));
  T.state.lastMarketAt = 0;
  // two minutes later
  const realNow = Date.now;
  Date.now = () => realNow() + 3 * 60000;
  try {
    await T.step();
  } finally {
    Date.now = realNow;
  }
  assert.match(logText(T), /Received 1× Rusty bowie knife at the market/);
  assert.match(logText(T), /all the gear arrived. Back to work/);
  assert.equal(T.state.meetDay, new Date().toISOString().slice(0, 10));
});

test('daily meeting: off by -1; nothing on order on the main -> no walk home', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.position = { x: HOME.x + 600, y: HOME.y };
    g.quests = [];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.duelSafeCash = 0;
  T.state.settings.meetHourUtc = new Date().getUTCHours();
  assert.equal(await T._.meetStep([]), false, 'nothing to meet for');
  T.state.helperWishes = { 873: { count: 1, gear: true } };
  T.state.settings.meetHourUtc = -1;
  assert.equal(T._.meetIn(), null);
  assert.equal(await T._.meetStep([]), false);
  assert.equal(g.TaskQueue.queue.length, 0);
});

// ---------------------------------------------------------------- v1.8: level up mode, duel odds, items, trades
test('duel odds: the gap and the risk level decide; real results move the odds', async () => {
  const { T } = boot((g) => (g.Character.health = 440));
  const _ = T._;
  T.state.settings.duelRisk = 'balanced';
  assert.ok(_.judgeDuel('player', 6).ok, 'duel level 6 under yours: worth it');
  assert.ok(!_.judgeDuel('player', 0).ok, 'same duel level: under 65%');
  T.state.settings.duelRisk = 'bold';
  assert.ok(_.judgeDuel('player', 2).ok, 'bold takes a 2-level gap');
  T.state.settings.duelRisk = 'safe';
  assert.ok(!_.judgeDuel('player', 2).ok, 'safe does not');
  T.state.settings.duelRisk = 'balanced';
  const before = _.duelOdds('player', 5).p;
  for (let i = 0; i < 3; i++) T.state.duelHist.push({ kind: 'player', delta: 5, won: false, xp: 0 });
  const after = _.duelOdds('player', 5);
  assert.ok(after.p < before - 0.3 && after.n === 3, 'three losses at that gap: ' + before.toFixed(2) + ' -> ' + after.p.toFixed(2));
  assert.ok(!_.judgeDuel('player', 5).ok, 'no longer worth it');
  // What a won duel pays is learned.
  T.state.duelHist = [{ kind: 'player', delta: 5, won: true, xp: 90, energy: 10 }, { kind: 'player', delta: 6, won: true, xp: 110, energy: 14 }];
  const pay = _.duelPayoff('player');
  assert.equal(pay.xp, 100);
  assert.equal(pay.energy, 12);
});

test('player duels by the odds: the best pay among those worth it; the result is learned, a loss pauses by risk', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.duelLevel = 20;
    g.Character.health = 440;
    g.Character.money = 50;
    g.Character.experience = 20000;
    g.opponents = [
      { player_id: 2, player_name: 'Even', duellevel: 20, town_name: 'Elsewhere' },
      { player_id: 3, player_name: 'Easy', duellevel: 12, town_name: 'Elsewhere' },
      { player_id: 4, player_name: 'Close', duellevel: 18, town_name: 'Elsewhere' },
    ];
  });
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  T.state.settings.queueSlots = 2;
  T.state.settings.duelPlayers = true;
  T.state.settings.duelLevelMargin = 0;
  T.caches.pduelWait = 0;
  assert.equal(await T._.maybeDuelPlayer([]), true);
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ player_id: 3 }], 'Easy (8 under) pays best');
  assert.match(logText(T), /Duel queued against Easy .*win chance ~\d+%/);
  const scan = T.caches.duelScan.list.map((o) => o.name + ':' + o.j.ok);
  assert.deepEqual(scan, ['Easy:true', 'Close:true', 'Even:false']);
  // The duel ran: +60 XP, +$20.
  g.TaskQueue.queue = [];
  g.Character.experience += 60;
  g.Character.money += 20;
  T.state.pduelLast.at -= 120000;
  T._.watchPlayerDuel([]);
  const h = T.state.duelHist[T.state.duelHist.length - 1];
  assert.equal(h.won, true);
  assert.equal(h.xp, 60);
  assert.match(logText(T), /Duel against Easy won: \+60 XP, \+\$20/);
  // A second one is lost: HP down to 100 -> 6 hours (balanced).
  T.caches.pduelWait = 0;
  assert.equal(await T._.maybeDuelPlayer([]), true);
  g.TaskQueue.queue = [];
  g.Character.health = 100;
  T.state.pduelLast.at -= 120000;
  T._.watchPlayerDuel([]);
  assert.equal(T.state.duelHist[T.state.duelHist.length - 1].won, false);
  assert.ok(Math.abs(T.state.pduelPause - Date.now() - 6 * 3600000) < 5000, 'paused 6 h');
  assert.match(logText(T), /looks lost .*for 6 hours/);
  delete globalThis.TaskDuel;
});

test('duel buffs: "close" uses one only when it turns a near miss into a good duel; "never" keeps it', async () => {
  const mk = (mode) =>
    boot((g) => {
      g.bagList = true;
      g.Character.energy = 150;
      g.Character.duelLevel = 20;
      g.Character.health = 440;
      g.Character.money = 0;
      g.itemDefs[3300000] = { item_id: 3300000, name: 'Gunslinger tonic', type: 'yield', usetype: 'use', usebonus: ['Aiming +10', 'Dodging +10'] };
      g.bag[3300000] = 2;
      g.useResults = { 3300000: { items: [] } };
      g.opponents = [{ player_id: 7, player_name: 'Near', duellevel: 19, town_name: 'Elsewhere' }];
    });
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  const a = mk();
  a.T.state.settings.duelPlayers = true;
  a.T.state.settings.duelLevelMargin = 0;
  a.T.state.settings.duelBuffs = 'close';
  assert.ok(a.T._.duelBuffOf(a.g.itemDefs[3300000]), 'a duel buff');
  assert.equal(await a.T._.maybeDuelPlayer([]), true);
  assert.deepEqual(a.g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id), [3300000]);
  assert.match(logText(a.T), /with a buff/);
  // ...not twice within 3 hours, and not by the normal item use either
  await a.T._.maybeUseHelpers([]);
  assert.equal(a.g.calls.filter((c) => c[2] === 'use_item').length, 1);
  const b = mk();
  b.T.state.settings.duelPlayers = true;
  b.T.state.settings.duelLevelMargin = 0;
  b.T.state.settings.duelBuffs = 'never';
  assert.equal(await b.T._.maybeDuelPlayer([]), false, 'one level under you is not worth it without a buff');
  assert.equal(b.g.calls.filter((c) => c[2] === 'use_item').length, 0);
  delete globalThis.TaskDuel;
});

test('out of energy with "energy items first": the smallest item that is enough, then the job instead of a sleep', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.Character.energy = 3;
    g.itemDefs[3400000] = { item_id: 3400000, name: 'Coffee', type: 'yield', usetype: 'use', usebonus: ['Energy +20'] };
    g.itemDefs[3401000] = { item_id: 3401000, name: 'Big breakfast', type: 'yield', usetype: 'use', usebonus: ['Restores 60% energy'] };
    g.bag[3400000] = 1;
    g.bag[3401000] = 1;
    g.useResults = { 3400000: { items: [] }, 3401000: { items: [] } };
  });
  T.state.settings.energyFirst = true;
  T.state.settings.queueSlots = 1;
  assert.equal(T._.energyAmt(g.itemDefs[3401000]), Math.round(0.6 * g.Character.maxEnergy));
  await T.step();
  assert.deepEqual(g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id), [3400000], 'coffee, not the big breakfast');
  assert.ok(!g.calls.some((c) => c[0] === 'add' && c[1] === 'sleep'), 'no sleep');
  assert.equal(g.TaskQueue.queue.length, 1);
  assert.match(logText(T), /Out of energy: used Coffee \(\+20 energy\)/);
});

test('level up mode: one switch on (XP, clothes, items, duels), off puts your own settings back; the timer ends it', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.experience = 20000;
  });
  const s = T.state.settings;
  s.duelPlayersPerDay = 2;
  const before = JSON.stringify({ farmMode: s.farmMode, autoEquip: s.autoEquip, duelPlayers: s.duelPlayers, duelNpc: s.duelNpc, gearNormal: s.gearNormal, energyFirst: s.energyFirst, duelPlayersPerDay: s.duelPlayersPerDay });
  T._.startLevelUp(24);
  assert.equal(s.farmMode, 'xp');
  assert.ok(s.autoEquip && s.energyFirst && s.useItems && s.duelPlayers && s.duelNpc);
  assert.equal(s.gearNormal, 'duel');
  assert.equal(s.duelPlayersPerDay, 6, 'balanced');
  assert.ok(T.state.farmUntil > Date.now() + 23 * 3600000);
  T._.setDuelRisk('off');
  assert.ok(!s.duelPlayers && !s.duelNpc && s.gearNormal !== 'duel');
  T._.setDuelRisk('safe');
  assert.equal(s.duelPlayersPerDay, 3);
  g.Character.experience = 20500;
  T._.stopLevelUp('test');
  assert.equal(JSON.stringify({ farmMode: s.farmMode, autoEquip: s.autoEquip, duelPlayers: s.duelPlayers, duelNpc: s.duelNpc, gearNormal: s.gearNormal, energyFirst: s.energyFirst, duelPlayersPerDay: s.duelPlayersPerDay }), before);
  assert.match(logText(T), /Level up mode off \(test\): \+500 XP/);
  T._.startLevelUp(1);
  T.state.levelUp.until = Date.now() - 1000;
  await T.step();
  assert.ok(!T.state.levelUp.on, 'over when the time is up');
  assert.match(logText(T), /Level up mode off \(time is over\)/);
});

test('XP pace from the 15-minute samples', async () => {
  const { g, T } = boot((g) => (g.Character.experience = 1600));
  const t = Date.now();
  T.state.xpLog = [{ t: t - 6 * 3600000, xp: 400 }, { t: t - 3600000, xp: 1400 }];
  assert.equal(Math.round(T._.xpRate(6)), 200);
  assert.equal(Math.round(T._.xpRate(1)), 200);
  T._.sampleXp();
  assert.equal(T.state.xpLog.length, 3);
  T._.sampleXp();
  assert.equal(T.state.xpLog.length, 3, 'one sample per 15 minutes');
});

test('trades: your order list read loosely; each thing asked for shows arrived, order up, posted or waiting', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.itemDefs[873000] = { item_id: 873000, name: 'Cavalry sabre', type: 'right_arm', level: 10 };
    g.itemDefs[874000] = { item_id: 874000, name: 'Lucky hat', type: 'head', level: 5 };
    g.itemDefs[875000] = { item_id: 875000, name: 'Old boots', type: 'foot', level: 5 };
    g.bag[875000] = 1;
  });
  const orig = g.Ajax.remoteCall;
  g.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'building_market' && action === 'get_own_buy_offers') return cb({ error: false, msg: { offers: [{ market_offer_id: 9, item_id: 873000, item_count: 1, max_price: 1, auction_ends_in: 7200, market_town_id: 55 }] } });
    return orig.apply(this, arguments);
  };
  T.state.helperWishes = { 873: { count: 1, gear: true, name: 'Cavalry sabre' }, 874: { count: 1, gear: true, name: 'Lucky hat' }, 875: { count: 1, gear: true, name: 'Old boots' } };
  T.state.helperPosted = { 873: { at: Date.now() - 3600000, count: 1, had: 0, name: 'Cavalry sabre' } };
  const of = await T._.readOwnOffers(true);
  assert.equal(of.list.length, 1);
  assert.equal(of.list[0].base, 873);
  const rows = T._.tradeRows();
  const st = Object.fromEntries(rows.map((r) => [r.name, r.st]));
  assert.match(st['Cavalry sabre'], /^order up \(\$1\), ends in 2/);
  assert.match(st['Lucky hat'], /^waiting/);
  assert.equal(st['Old boots'], 'arrived ✓');
});


// ---------------------------------------------------------------- v1.9: hunt, duel style, skill builds, shaman, chain, kept items
test('chain with nothing to do: idles quietly (no "Chain finished" round after round every few seconds)', async () => {
  const { g, T } = boot();
  T.state.settings.questPriority = false;
  T.state.loop = true;
  T.state.chain = [{ id: 'a', type: 'job', jobId: 9999, duration: 'short', stop: 'runs', runs: 1 }, { id: 'b', type: 'job', jobId: 9998, duration: 'short', stop: 'runs', runs: 1 }];
  T.state.idx = 0;
  await T._.loadJobs(true);
  for (let i = 0; i < 5; i++) {
    const p = T._.planNextStop([], g.Character.position);
    assert.equal(p.kind, 'idle');
  }
  const txt = logText(T);
  assert.equal((txt.match(/Chain finished/g) || []).length, 0, 'nothing ran: no "Chain finished"');
  assert.equal((txt.match(/Skipping: /g) || []).length, 2, 'each skip said once');
});

test('hunt: players within 3 min at 70%+ are duelled whatever the best job pays; checked again after 3 minutes', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.duelLevel = 20;
    g.Character.health = 440;
    g.Character.money = 50;
    g.opponents = [
      { player_id: 2, player_name: 'TooClose', duellevel: 18, town_name: 'Elsewhere', way_time: 60 }, // ~67 %
      { player_id: 3, player_name: 'Far', duellevel: 12, town_name: 'Elsewhere', way_time: 600 }, // 10 min: no
      { player_id: 4, player_name: 'Good', duellevel: 17, town_name: 'Elsewhere', way_time: 150 }, // ~76 %
    ];
  });
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  T.state.settings.queueSlots = 2;
  T._.setDuelRisk('hunt');
  assert.equal(T.state.settings.duelPlayersPerDay, 30);
  T.caches.bestXpPE = { at: Date.now(), v: 99 }; // jobs pay far more: balanced would not duel
  assert.equal(await T._.maybeDuelPlayer([]), true);
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ player_id: 4 }]);
  const search = g.calls.find((c) => c[2] === 'search_op');
  assert.equal(search[3].distance, 180, 'searched within 3 minutes');
  assert.deepEqual(T.caches.duelScan.list.map((o) => o.name), ['Good', 'TooClose'], 'the 10-minute one is left out');
  assert.ok(T.caches.pduelWait - Date.now() <= 3 * 60000 + 1000, 'next check in 3 minutes');
  T.state.settings.duelHuntPct = 60;
  assert.ok(T._.judgeDuel('player', 2).ok, 'your own % counts');
  delete globalThis.TaskDuel;
});

test('duel style: melee by your skills; the duel set gets a melee weapon instead of a gun', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.itemDefs[101000] = { item_id: 101000, name: 'Old colt', type: 'right_arm', sub_type: 'shot', level: 1, damage: { damage_min: 10, damage_max: 20 } };
    g.itemDefs[102000] = { item_id: 102000, name: 'Bowie knife', type: 'right_arm', sub_type: 'hand', level: 5, damage: { damage_min: 8, damage_max: 16 } };
    g.itemDefs[103000] = { item_id: 103000, name: 'Rusty knife', type: 'right_arm', sub_type: 'hand', level: 1, damage: { damage_min: 2, damage_max: 4 } };
    g.bag[101000] = 1;
    g.bag[102000] = 1;
    g.bag[103000] = 1;
    g.bestSkillSet = [101000];
  });
  T.caches.skillOv = { at: Date.now(), attrs: { strength: 9 }, skills: { punch: 19, shot: 4 }, freeA: 0, freeS: 0 };
  assert.equal(T._.duelStyle(), 'melee');
  assert.ok(T._.duelWeights().punch > T._.duelWeights().aim, 'Vigor weighs most');
  assert.ok(!T._.duelWeights().shot);
  assert.equal(T._.setWear('duel').right_arm, 102000, 'the hardest-hitting melee weapon');
  T.state.settings.duelStyle = 'shooter';
  T.caches.sets = null;
  assert.equal(T._.setWear('duel').right_arm, 101000);
});

test('skill points with duels on: the duel build (no construction); the shaman plan moves the construction points', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.skills = { open_attrPoints: 1, open_skillPoints: 3, attributes: { strength: 9, flexibility: 9, dexterity: 4, charisma: 3 }, skills: { build: 25, punch: 19, tough: 9, health: 13, dodge: 15, reflex: 11, aim: 10, shot: 4, tactic: 8, appearance: 3 } };
  });
  T.state.settings.queueSlots = 1;
  T._.setDuelRisk('balanced');
  T.state.settings.skillFocus = 'auto'; // (the default is 'balanced' since v1.9.3)
  assert.equal(T._.skillFocusNow(), 'duel');
  await T.step();
  const sv = g.skillSaved;
  assert.deepEqual(sv.attribute_modifications, { strength: 1 }, 'melee: Strength');
  assert.equal(sv.skill_points_used, 3);
  assert.ok(!sv.skill_modifications.build, 'nothing into construction');
  assert.ok(Object.keys(sv.skill_modifications).every((k) => ['punch', 'aim', 'dodge', 'tactic', 'appearance', 'health', 'tough', 'reflex'].includes(k)), JSON.stringify(sv.skill_modifications));
  assert.match(logText(T), /melee duel build/);
  // the shaman: construction 25, 9 of it from Strength -> 16 points put there, all go to the duel build
  await T._.loadSkillOverview(true);
  const sp = T._.shamanPlan('build');
  assert.equal(sp.placed, 16);
  assert.equal(sp.n, 16);
  assert.equal(Object.values(sp.to).reduce((a, b) => a + b, 0), 16);
  assert.ok(!sp.to.build);
  assert.equal(T._.shamanPlan('build', 5).n, 5, 'a few at a time (cheaper)');
});

test('kept items: an automation bonus (or nuggets, VIP) is never used, whatever its text says', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.itemDefs[3500000] = { item_id: 3500000, name: 'Automation bonus (3 days)', type: 'yield', usetype: 'use', usebonus: ['Work queue +6, 20% more experience'] };
    g.itemDefs[3501000] = { item_id: 3501000, name: 'Book of knowledge', type: 'yield', usetype: 'use', usebonus: ['+50 experience'] };
    g.bag[3500000] = 1;
    g.bag[3501000] = 1;
    g.useResults = { 3500000: { items: [] }, 3501000: { items: [] } };
  });
  assert.ok(T._.keepItem(g.itemDefs[3500000]));
  assert.ok(!T._.keepItem(g.itemDefs[3501000]));
  await T._.maybeUseHelpers([]);
  T.caches.helperWait = 0;
  await T._.maybeUseHelpers([]);
  const used = g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id);
  assert.deepEqual(used, [3501000], 'only the XP book');
  assert.match(String((await T._.useItem(3500000)).error), /never uses automation/);
});

test('helper orders: "too low" goes up next time; "can\'t be sold" leaves the list', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.quests = [];
    g.Character.level = 25;
    g.itemDefs[106000] = { item_id: 106000, name: 'Precise crossbow', type: 'left_arm', level: 18, price: 900, sell_price: 300 };
    g.itemDefs[107000] = { item_id: 107000, name: "Buffalo Bill's Revolver", type: 'right_arm', level: 1, price: 100, sell_price: 50 };
  });
  const orig = g.Ajax.remoteCall;
  g.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'building_market' && action === 'putup' && params.direction === 'BUY') {
      g.calls.push(['call', win, action, params]);
      if (params.item_id === 107000) return cb({ error: true, msg: "This item can't be sold." });
      if (params.maxprice < 1800) return cb({ error: true, msg: "The item's auction price is too low." });
      return cb({ error: false, msg: {} });
    }
    return orig.apply(this, arguments);
  };
  T.state.settings.helperDayMax = 5000;
  g.Character.money = 5000;
  T.state.helperWishes = { 106: { count: 1, gear: true }, 107: { count: 1, gear: true } };
  await T._.askHelper({ id: 55, x: HOME.x, y: HOME.y, name: 'home' });
  assert.ok(!T.state.helperWishes[107], 'the revolver is off the list');
  assert.match(logText(T), /can't go through the market at all/);
  assert.equal(T.state.helperUnit[106], 1800, 'next time twice the shop price');
  await T._.askHelper({ id: 55, x: HOME.x, y: HOME.y, name: 'home' });
  const ok = g.calls.filter((c) => c[2] === 'putup' && c[3].item_id === 106000).map((c) => c[3].maxprice);
  assert.deepEqual(ok, [900, 1800]);
  assert.ok(T.state.helperPosted[106], 'posted');
  assert.equal(g.calls.filter((c) => c[2] === 'putup' && c[3].item_id === 107000).length, 1, 'the revolver tried once only');
});


test('knocked out: a health item instead of the bed; asleep: items get you up early, and the XP farm wakes at a few runs of energy', async () => {
  const mk = (hp) =>
    boot((g) => {
      g.bagList = true;
      g.Character.energy = 150;
      g.Character.health = hp;
      g.itemDefs[3600000] = { item_id: 3600000, name: 'Bandage', type: 'yield', usetype: 'use', usebonus: ['Health +200'] };
      g.bag[3600000] = 2;
      g.useResults = { 3600000: { items: [] } };
    });
  // KO (HP 20/440): the bandage, then work; no sleep
  const a = mk(20);
  a.T.state.settings.useItems = true;
  a.T.state.settings.queueSlots = 1;
  await a.T.step();
  assert.deepEqual(a.g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id), [3600000]);
  assert.ok(!a.g.calls.some((c) => c[0] === 'add' && c[1] === 'sleep'), 'no sleep');
  assert.match(logText(a.T), /Used Bandage|HP low, instead of sleeping: used Bandage/);
  // Asleep in the bot's own bed with HP 30/440 in XP farm mode: the bandage, then up.
  const b = mk(440);
  b.g.Character.energy = 3;
  b.T.state.settings.useItems = false;
  await b.T.step(); // the bot goes to bed (out of energy)
  assert.ok(b.g.TaskQueue.queue.some((t) => t.type === 'sleep'));
  b.T._.startLevelUp(0);
  b.g.Character.health = 30;
  b.g.Character.energy = 60;
  await b.T.step();
  assert.ok(b.g.calls.some((c) => c[2] === 'use_item' && c[3].item_id === 3600000), 'bandage in bed');
  assert.equal(b.g.calls.filter((c) => c[1] === 'task' && c[2] === 'cancel').length, 1, 'woke up early');
  assert.match(logText(b.T), /Used Bandage|Out of bed sooner: used Bandage/);
  assert.match(logText(b.T), /Waking up early for the XP farm/);
});

// ---------------------------------------------------------------- v1.9.2
test('quest area: arriving at a giver makes it the area; nearby work first, the far turn-in waits, then it moves on', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.position = { x: 1000, y: 1000 };
    g.quests = [
      { id: 501, title: 'Far errand', accepted: true, finishable: true, employer: 'farman', employer_name: 'Far Man', employer_coords: { x: 2000, y: 1000 }, requirements: [] },
      { id: 502, title: 'Berry hunt', accepted: true, requirements: [req('Berries 0/3', 'inventory_changed', 2101000, 3)] },
    ];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.questAreaMin = 5; // 300 px in the fake map (1 s per pixel)
  T.state.questArea = { x: 1000, y: 1000, name: 'Old Pete', at: Date.now() };
  await T.step();
  assert.ok(queued(g)[0] && queued(g)[0].startsWith('Picking berries'), 'the berries next door first: ' + queued(g).join(', '));
  assert.match(logText(T), /Staying around Old Pete until the quest work there is done \(1 farther stop waits\)/);
  // the berries are in and that quest is gone: nothing left around here -> on to the far giver
  g.TaskQueue.queue = [];
  g.quests = [g.quests[0]];
  T.caches.quests.at = 0;
  await T.step();
  assert.deepEqual(queued(g), ['walk'], 'walks to the far giver now');
  assert.match(logText(T), /Nothing more to do for quests around Old Pete: moving on to the farther quests/);
  assert.equal(T.state.questArea, null);
});

test('quest area: set when you arrive at a giver; while there, the walk home to bank waits (unless the cash is over the force level)', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.position = { x: 2000, y: 1000 };
    g.quests = [{ id: 41, title: "Chief's errand", accepted: true, finishable: true, employer: 'tecumseh', employer_name: 'Tecumseh', employer_coords: { x: 2000, y: 1000 }, requirements: [] }];
  });
  T.state.settings.questAreaMin = 5;
  await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'finish_quest').length, 1, 'turned in on arrival');
  assert.equal(T.state.questArea && T.state.questArea.name, 'Tecumseh');
  assert.match(logText(T), /Quest area: Tecumseh/);
  g.Character.money = 6000; // over "walk home at $5,000", under "walk home anyway at $10,000"; home is 900 px away
  assert.equal(await T._.bankWalk([]), false);
  assert.match(logText(T), /walk home to bank waits until the quests around Tecumseh are done \(from \$10,000 it walks home anyway\)/);
  g.Character.money = 12000;
  assert.equal(await T._.bankWalk([]), true, 'a lot of cash: home anyway');
});

test('pick up quests: the minimap givers are asked (nearest first); a quest taken from afar is accepted, one you must be at becomes a visit', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.questLocs = { farm: [[1300, 1000]], 7: [[5000, 1000]] };
    g.locNames = { farm: 'Farmer Joe' };
    g.employers.farm = [
      { id: 801, title: 'Hay for Joe', acceptable: true },
      { id: 802, title: 'Come and see', acceptable: true, requirements: [] },
      { id: 803, title: 'Too early', acceptable: false },
    ];
    g.presence[802] = { x: 1300, y: 1000 };
  });
  await T._.loadJobs(true);
  await T._.loadMap();
  await T._.loadQuests(true);
  await T._.identifyLocations();
  const acc = g.calls.filter((c) => c[2] === 'accept_quest').map((c) => c[3].quest_id);
  assert.deepEqual(acc, [801, 802], 'not the one that is not open to you');
  assert.match(logText(T), /Picked up new quest "Hay for Joe" from Farmer Joe/);
  assert.ok(T.state.visits.farm && T.state.visits.farm.quests.some((q) => q.id === 802), 'walked to later: ' + JSON.stringify(T.state.visits));
  assert.ok(T.state.lastReloadAt > 0, 'reloads to show the new quest');
  // asked again only after 6 hours
  T.caches.locWait = 0;
  const n = g.calls.filter((c) => c[1] === 'quest_employer').length;
  await T._.identifyLocations();
  assert.equal(g.calls.filter((c) => c[1] === 'quest_employer').length, n, 'not again so soon');
});

test('daily orders: with crafting off, still 3 crafts a day (any recipe, even one with no skill left)', async () => {
  const { g, T } = boot((g) => {
    FIELD_COOK(g, 60);
    g.bag[2101000] = 5;
    g.bag[2102000] = 3;
  });
  T.state.settings.autoCraft = false;
  await T._.maybeCraft();
  let crafts = g.calls.filter((c) => c[2] === 'start_craft').map((c) => c[3].amount);
  assert.deepEqual(crafts, [2], 'as many as the bag allows (2)');
  assert.match(logText(T), /for the daily order \(craft 3 products\)/);
  g.bag[2101000] = 10;
  g.bag[2102000] = 10;
  T.caches.craftWait = 0;
  await T._.maybeCraft();
  T.caches.craftWait = 0;
  await T._.maybeCraft();
  crafts = g.calls.filter((c) => c[2] === 'start_craft').map((c) => c[3].amount);
  assert.deepEqual(crafts, [2, 1], 'then 1 more, then none: 3 for the day');
  // and off means off
  const b = boot((g) => {
    FIELD_COOK(g, 60);
    g.bag[2101000] = 5;
    g.bag[2102000] = 3;
  });
  b.T.state.settings.autoCraft = false;
  b.T.state.settings.dailyTasks = false;
  await b.T._.maybeCraft();
  assert.equal(b.g.calls.filter((c) => c[2] === 'start_craft').length, 0);
});

test('daily orders: with NPC duels off, still 3 NPC duels a day in town', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.health = 440;
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 1, npc_name: 'Drunk', npc_level: 12, arrival_delta: 0 }] } };
    g.duelResults = [1, 2, 3, 4].map(() => ({ error: false, health: 440, experience: 20, data: { duelResult: 'You won' } }));
  });
  for (let i = 0; i < 4; i++) {
    T.caches.duelWait = 0;
    await T._.maybeDuelNpc();
  }
  assert.equal(g.calls.filter((c) => c[2] === 'duel_npc').length, 3);
});

test('boxes: chests and parcels are opened (bonds too); never one that needs a key, a premium one, or one a quest wants', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.Character.energy = 150;
    g.itemDefs[3700000] = { item_id: 3700000, name: 'Small treasure chest', type: 'yield', usetype: 'use', description: 'Contains a random item.' };
    g.itemDefs[3701000] = { item_id: 3701000, name: 'Locked chest', type: 'yield', usetype: 'use', description: 'You need a key to open it.' };
    g.itemDefs[3702000] = { item_id: 3702000, name: 'Parcel of bonds', type: 'yield', usetype: 'use', description: 'Contains Union Pacific bonds.' };
    g.itemDefs[3703000] = { item_id: 3703000, name: 'Premium chest', type: 'yield', usetype: 'use' };
    g.itemDefs[3704000] = { item_id: 3704000, name: 'Wooden box', type: 'yield', usetype: 'none' };
    g.itemDefs[3705000] = { item_id: 3705000, name: 'Gift box', type: 'yield', usetype: 'use' };
    for (const id of [3700000, 3701000, 3702000, 3703000, 3704000, 3705000]) g.bag[id] = 1;
    g.quests = [{ id: 77, title: 'Bring the gift', accepted: true, requirements: [req('Gift box 1/1', 'inventory_changed', 3705000, 1)] }];
    g.useResults = { 3700000: { items: [{ item_id: 2102000, count: 1 }] }, 3702000: { items: [] } };
  });
  await T._.loadQuests(true);
  for (let i = 0; i < 6; i++) {
    T.caches.useWait = 0;
    await T._.maybeUseItems();
  }
  const used = g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id).sort();
  assert.deepEqual(used, [3700000, 3702000]);
  assert.match(logText(T), /Opened Small treasure chest: Sugar/);
  assert.equal(T._.keepItem(g.itemDefs[3702000]), true, 'still never "used" as a helper item');
});

// ---------------------------------------------------------------- v1.9.3
test('job items: "+50 labor points towards <job>" is used when it opens a job a quest needs; never for jobs you can do or when too small', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.Character.energy = 150;
    g.jsp = { 5: 0 }; // Guarding the fort: 5 labor points short
    g.quests = [{ id: 1301, title: 'Bravery', accepted: true, requirements: [req('Fort duty (0 minutes / 30 minutes)', 'task-finish-job', 5, 1800)] }];
    g.itemDefs[3800000] = { item_id: 3800000, name: 'Strengthening Handcuffs', type: 'yield', usetype: 'use', usebonus: ['+50 labor points towards Transporting prisoners', '+50 labor points towards Chasing bandits'] };
    g.itemDefs[3801000] = { item_id: 3801000, name: 'Fort whistle', type: 'yield', usetype: 'use', usebonus: ['+3 labor points towards Guarding the fort'] };
    g.itemDefs[3802000] = { item_id: 3802000, name: 'Fort horn', type: 'yield', usetype: 'use', usebonus: ['+20 labor points towards Guarding the fort', '+20 labor points towards Picking berries'], description: 'Uses: 5' };
    for (const id of [3800000, 3801000, 3802000]) g.bag[id] = 1;
    g.useResults = { 3802000: { items: [] } };
  });
  assert.deepEqual(T._.jobBoosts(g.itemDefs[3800000]), [{ lp: 50, job: 'transporting prisoners' }, { lp: 50, job: 'chasing bandits' }]);
  assert.deepEqual(T._.jobBoosts(g.itemDefs[3802000]).map((b) => b.job), ['guarding the fort', 'picking berries'], '"Uses: 5" is not part of the job name');
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  assert.ok(!T.caches.jobs.byId[5].doable, 'the fort is locked');
  assert.equal(await T._.maybeJobBoost(), true);
  const used = g.calls.filter((c) => c[2] === 'use_item').map((c) => c[3].item_id);
  assert.deepEqual(used, [3802000], 'only the horn: the handcuffs are for other jobs, the whistle is too small');
  assert.match(logText(T), /Used Fort horn: \+20 labor points for Guarding the fort, which was 6 short \(quest "Bravery"\)/);
  assert.match(logText(T), /Fort whistle gives \+3 labor points for Guarding the fort, but 6 are missing/);
  // nothing blocked: nothing used
  T.caches.boostWait = 0;
  g.jsp = {};
  await T._.loadJobs(true);
  assert.equal(await T._.maybeJobBoost(), false);
});

test('balanced build (the default): points spread over duel skills, the best XP jobs\' skills and health; nothing into construction', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.skills = { open_attrPoints: 1, open_skillPoints: 3, attributes: { strength: 9, flexibility: 9, dexterity: 4, charisma: 3 }, skills: { build: 25, punch: 19, tough: 9, health: 13, dodge: 15, reflex: 11, aim: 10, shot: 4, tactic: 8, appearance: 3 } };
    // jobs weigh different skills, like the real ones
    const SK = { 1: { finger_dexterity: 1, hide: 1 }, 2: { endurance: 1, build: 1 }, 3: { aim: 1, hide: 1, animal: 1 }, 4: { pitfall: 1, finger_dexterity: 1, trade: 1 }, 5: { tactic: 1, aim: 1 }, 6: { hide: 1 }, 7: { endurance: 1, ride: 1 } };
    const orig = g.JobList.getJobById;
    g.JobList.getJobById = (id) => { const j = orig(id); return j ? Object.assign(j, { skills: SK[id] }) : j; };
  });
  T.state.settings.queueSlots = 1;
  T._.setDuelRisk('balanced');
  assert.equal(T.state.settings.skillFocus, 'balanced');
  assert.equal(T._.skillFocusNow(), 'balanced');
  await T.step();
  const sv = g.skillSaved;
  assert.equal(sv.attribute_points_used, 1);
  assert.equal(sv.skill_points_used, 3);
  assert.ok(!sv.skill_modifications.build, 'nothing into construction');
  assert.match(logText(T), /balanced build/);
  // over many levels: no single skill takes everything
  await T._.loadSkillOverview(true);
  const p = T._.skillPlanFor(10, 30);
  const vals = Object.values(p.skills);
  assert.ok(Object.keys(p.skills).length >= 5, JSON.stringify(p.skills));
  assert.ok(Math.max.apply(null, vals) <= 12, 'no skill gets most of the points: ' + JSON.stringify(p.skills));
  assert.ok(Object.keys(p.attrs).length >= 2, 'attribute points spread too: ' + JSON.stringify(p.attrs));
  // ten level-ups one at a time (1 attribute + 3 skill points each), as the bot hands them out
  T.state.balGiven = { a: {}, s: {} };
  for (let i = 0; i < 10; i++) {
    const lv = T._.skillPlanFor(1, 3);
    for (const k of Object.keys(lv.attrs)) T.state.balGiven.a[k] = (T.state.balGiven.a[k] || 0) + lv.attrs[k];
    for (const k of Object.keys(lv.skills)) T.state.balGiven.s[k] = (T.state.balGiven.s[k] || 0) + lv.skills[k];
  }
  const got = T.state.balGiven.s;
  assert.ok(Object.keys(got).length >= 6 && Math.max.apply(null, Object.values(got)) <= 9, 'spread over ten levels: ' + JSON.stringify(got) + ' ' + JSON.stringify(T.state.balGiven.a));
  const mix = T._.balancedWeights();
  assert.ok(mix.health > 0 && mix.aim > 0 && mix.punch > 0, JSON.stringify(mix));
});

test('v1.9.3 settings: the build becomes balanced and best clothes per job go on, once; your own later choice stays', async () => {
  const a = boot(null, { running: true, settingsVersion: 14, settings: { skillFocus: 'auto', autoEquip: false }, levelUp: { on: true, prev: { autoEquip: false } } });
  assert.equal(a.T.state.settings.skillFocus, 'balanced');
  assert.equal(a.T.state.settings.autoEquip, true);
  assert.equal(a.T.state.levelUp.prev.autoEquip, true, 'stopping level up mode keeps it on');
  const b = boot(null, { running: true, settingsVersion: 14, settings: { skillFocus: 'xp' } });
  assert.equal(b.T.state.settings.skillFocus, 'xp', 'XP jobs stays XP jobs');
  const c = boot(null, { running: true, settingsVersion: 15, settings: { autoEquip: false } });
  assert.equal(c.T.state.settings.autoEquip, false, 'turned off after the update: stays off');
});

// ---------------------------------------------------------------- v1.9.4
test('quest items are bought before the cash is banked: the $2,150 revolver at the gunsmith, then the rest deposited', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 3; // goes to bed at home (stays in town)
    g.Character.money = 6000;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.itemDefs[3900000] = { item_id: 3900000, name: 'Precise pepperbox revolver', type: 'right_arm', price: 2150, sell_price: 1075 };
    g.shops = { gunsmith: { trader_inv: [{ item_id: 3900000 }], charge: 1 } };
    g.quests = [{ id: 88, title: 'The size of the weapon... (The loser)', accepted: true, requirements: [req('Precise pepperbox revolver 0/1', 'inventory_changed', 3900000, 1)] }];
  });
  Object.assign(T.state.settings, { marketBuyMax: 3000, marketDayMax: 6000, bankAbove: 100 });
  await T.step();
  const buy = g.calls.findIndex((c) => c[1] === 'building_gunsmith' && c[2] === 'buy' && c[3].item_id === 3900000);
  const dep = g.calls.findIndex((c) => c[1] === 'building_bank' && c[2] === 'deposit');
  assert.ok(buy >= 0, 'bought: ' + logText(T));
  assert.ok(dep > buy, 'deposited after buying');
  assert.equal(g.bag[3900000], 1);
  assert.equal(g.calls[dep][3].amount + Math.floor((3850 * 10) / 100), 3850, 'the rest (after the 10 % town share) went in');
  assert.match(logText(T), /Bought Precise pepperbox revolver at the gunsmith for \$2,150/);
});

test('quest items: the cash for one on the shopping list stays out of the bank until it is bought; over the limit, nothing is kept', async () => {
  const mk = (max) =>
    boot((g) => {
      g.Character.money = 6000;
      g.Character.position = { x: HOME.x, y: HOME.y };
      g.itemDefs[3900000] = { item_id: 3900000, name: 'Precise pepperbox revolver', type: 'right_arm', price: 2150, sell_price: 1075 };
      g.shops = { gunsmith: { trader_inv: [{ item_id: 3900000 }], charge: 1 } };
      g.quests = [{ id: 88, title: 'The size of the weapon', accepted: true, requirements: [req('Precise pepperbox revolver 0/1', 'inventory_changed', 3900000, 1)] }];
    });
  const a = mk();
  Object.assign(a.T.state.settings, { marketBuyMax: 3000, marketDayMax: 6000 });
  await a.T._.loadJobs(true);
  await a.T._.loadQuests(true);
  await a.T._.checkWanted(true);
  assert.equal(a.T._.questCashNeed(), 2150);
  const b = mk();
  await b.T._.loadJobs(true);
  await b.T._.loadQuests(true);
  await b.T._.checkWanted(true);
  assert.equal(b.T._.questCashNeed(), 0, 'over the $300 limit: not kept');
});

test('NPC duel XP: the game reports your total experience; only the gain is counted (and old wrong numbers are ignored)', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.health = 440;
    g.Character.experience = 32300;
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 1, npc_name: 'Anita Stone', npc_level: 12, arrival_delta: 0 }] } };
    g.duelResults = [{ error: false, health: 440, experience: 32339, data: { duelResult: 'You won' } }];
  });
  T.state.settings.duelNpc = true;
  T.state.duelHist = [{ at: Date.now(), kind: 'npc', won: true, xp: 32339, energy: 12, delta: 5 }];
  await T._.maybeDuelNpc();
  assert.match(logText(T), /won, \+39 XP/);
  assert.equal(T._.duelPayoff('npc').xp, 39, 'the old 32,339 is not believed');
});

// ---------------------------------------------------------------- v1.9.5
test('XP backup: a chain with only "Quest items" and every quest waiting -> the XP grind runs instead of idling', async () => {
  const mk = (on) =>
    boot((g) => {
      g.Character.energy = 150;
      g.quests = [{ id: 538, title: 'The sword master', accepted: true, requirements: [req('Resolve: The sword master', null)] }];
    });
  const a = mk();
  a.T.state.chain = [{ id: 'q', type: 'quests' }];
  a.T.state.settings.queueSlots = 1;
  await a.T.step();
  assert.equal(a.g.TaskQueue.queue.length, 1, 'something queued: ' + logText(a.T));
  assert.equal(a.g.TaskQueue.queue[0].type, 'job');
  const b = mk();
  b.T.state.chain = [{ id: 'q', type: 'quests' }];
  b.T.state.settings.queueSlots = 1;
  b.T.state.settings.xpBackup = false;
  await b.T.step();
  assert.equal(b.g.TaskQueue.queue.length, 0, 'switched off: idles as before');
  assert.match(logText(b.T), /Idle: nothing in the chain can run right now/);
});

test('quest area: no quest work anywhere -> the area is released (it used to hold the walk home to bank)', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [];
  });
  T.state.questArea = { x: 1000, y: 1000, name: 'Master Field Cook', at: Date.now() };
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.equal(T.state.questArea, null);
  assert.match(logText(T), /Nothing more to do for quests around Master Field Cook\./);
});

test('quest crafting: a quest wants something your recipe makes -> crafted (crafting off); missing ingredients are farmed, never bought', async () => {
  const quest = { id: 1604, title: 'Field Cook training 4 (Mentor)', accepted: true, requirements: [req('Berry pie 0/1', 'inventory_changed', 2120000, 1)] };
  // ingredients in the bag: crafted at once
  const a = boot((g) => {
    FIELD_COOK(g, 60);
    g.bag[2101000] = 2;
    g.bag[2102000] = 1;
    g.quests = [JSON.parse(JSON.stringify(quest))];
  });
  Object.assign(a.T.state.settings, { autoCraft: false, dailyTasks: false });
  await a.T._.loadQuests(true);
  await a.T._.maybeCraft();
  assert.deepEqual(a.g.calls.filter((c) => c[2] === 'start_craft').map((c) => c[3].amount), [1]);
  assert.match(logText(a.T), /Crafted 1× Berry pie .* for your quests/);
  // nothing in the bag: the planner farms berries and sugar, and doesn't try to buy the pie
  const b = boot((g) => {
    FIELD_COOK(g, 60);
    g.Character.energy = 150;
    g.quests = [JSON.parse(JSON.stringify(quest))];
  });
  Object.assign(b.T.state.settings, { autoCraft: false, dailyTasks: false, farmMaterials: false, craftSharePct: 0, queueSlots: 2 });
  await b.T._.loadJobs(true);
  await b.T._.loadQuests(true);
  await b.T._.loadCraft(true);
  const needs = b.T._.itemNeeds([], b.T.caches.quests.list).map((e) => e.name + ' ' + e.need).sort();
  assert.deepEqual(needs, ['Berries 2', 'Sugar 1']);
  assert.ok(!b.T._.questBuyList().some((e) => e.base === 2120), 'not on the shopping list');
  await b.T.step();
  const q = queued(b.g);
  assert.ok(q.length > 0 && q.every((t) => t.startsWith('Picking berries') || t.startsWith('Sugar cane')), 'only ingredient runs: ' + q.join(', '));
  assert.doesNotMatch(logText(b.T), /No job you can do drops Berry pie/);
});

test('"Resolve: Discipline 1 (Pinkerton Agency)": walks to the quest location that offers it (far is fine) and accepts it there', async () => {
  const PINK = { x: 4000, y: 1000 }; // ~50 min away in the fake map
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 1683, title: 'Find Siringo (Pinkerton Agency)', accepted: true, employer: 'sheriff', employer_name: 'Sheriff John Fitzburn', employer_coords: false, requirements: [req('Resolve: Discipline 1 (Pinkerton Agency)', null)] }];
    g.employers['7'] = [{ id: 1684, title: 'Discipline 1', acceptable: true }];
  });
  T.state.settings.queueSlots = 1;
  T.state.settings.workOnTheWay = false;
  T.state.locInfo = { 7: { at: Date.now(), x: PINK.x, y: PINK.y, name: 'Pinkerton Agency', quests: ['Discipline 1'] } };
  await T.step();
  assert.deepEqual(queued(g), ['walk'], logText(T));
  assert.equal(g.TaskQueue.queue[0].data.unitId, '7');
  assert.match(logText(T), /walk to Pinkerton Agency \(it gives "Discipline 1 \(Pinkerton Agency\)"\)/);
  assert.doesNotMatch(logText(T), /Do this one yourself/);
  // arrived
  g.TaskQueue.queue = [];
  g.Character.position = { x: PINK.x, y: PINK.y };
  await T.step();
  assert.ok(g.calls.some((c) => c[2] === 'accept_quest' && c[3].quest_id === 1684), 'accepted Discipline 1 there');
});

test('"Resolve: X" that no quest location offers yet: says so (and how to send it there), instead of "do this one yourself"', async () => {
  const { T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 1683, title: 'Find Siringo (Pinkerton Agency)', accepted: true, requirements: [req('Resolve: Discipline 1 (Pinkerton Agency)', null)] }];
  });
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.match(logText(T), /needs "Discipline 1 \(Pinkerton Agency\)" done first, and none of the 0 quest locations I asked offers it yet \(asked again every 6 hours\)\. If you know where it is: Quests tab → Plan a trip there\./);
  assert.doesNotMatch(logText(T), /Do this one yourself/);
});

// ---------------------------------------------------------------- v1.9.6
test('advisor: options compared per energy (XP grind, money farm, quest work with its reward XP); the verdict names the best', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 9, title: 'Berries for Henry', accepted: true, requirements: [req('Berries 0/2', 'inventory_changed', 2101000, 2)], questRewards: { exp: 900, money: 50 } }];
  });
  await T._.loadJobs(true);
  await T._.loadMap();
  await T._.loadQuests(true);
  assert.equal(T._.questRewardXp(9), 900);
  const opts = T._.adviceOptions();
  const keys = opts.map((o) => o.key);
  assert.ok(keys.includes('xp') && keys.includes('money') && keys.includes('quests'), keys.join(','));
  const qw = opts.find((o) => o.key === 'quests');
  assert.ok(qw.xpE > 0 && /rewards ~900 XP/.test(qw.detail), qw.detail);
  for (let i = 1; i < opts.length; i++) assert.ok(opts[i - 1].xpE >= opts[i].xpE, 'sorted');
  const v = T._.adviceVerdict(opts);
  assert.match(v.text, /Best now: /);
  assert.equal(v.doing, 'Quests first');
  assert.deepEqual(T.state.questArea || null, null, 'looking changes nothing');
});

test('duel targets: a bounty and the cash wins bring count; a player who beat you is left alone for a week; one you beat counts as easier', async () => {
  const { T } = boot((g) => {
    g.Character.energy = 150;
  });
  await T._.loadJobs(true);
  T.state.settings.duelPlayers = true;
  T._.setDuelRisk('balanced');
  const day = 86400000;
  T.state.duelHist = [
    { at: Date.now() - 2 * day, kind: 'player', name: 'Bully', won: false, xp: 0, cash: -300, energy: 12, delta: 5 },
    { at: Date.now() - 3 * day, kind: 'player', name: 'Easy', won: true, xp: 200, cash: 2000, energy: 12, delta: 4 },
  ];
  const plain = T._.judgeDuel('player', 4, {});
  const bounty = T._.judgeDuel('player', 4, { bounty: 5000 });
  assert.ok(bounty.perE > plain.perE, 'a $5,000 bounty makes it worth more');
  assert.ok(plain.cash > 0, 'won cash is learned from the history');
  const list = T._.rankOpponents([
    { player_id: 1, player_name: 'Bully', duellevel: 15 },
    { player_id: 2, player_name: 'Easy', duellevel: 15 },
    { player_id: 3, player_name: 'Stranger', duellevel: 15 },
  ], 19, false);
  const names = list.map((o) => o.name);
  assert.ok(!names.includes('Bully'), 'beat you 2 days ago: skipped');
  const easy = list.find((o) => o.name === 'Easy');
  const stranger = list.find((o) => o.name === 'Stranger');
  assert.ok(easy.j.p > stranger.j.p, 'beaten before: better odds');
  T.state.duelHist[0].at = Date.now() - 8 * day;
  assert.ok(T._.rankOpponents([{ player_id: 1, player_name: 'Bully', duellevel: 15 }], 19, false).length === 1, 'after a week: back on the list');
});

test('crafting for profit (off by default): products worth more than their ingredients are crafted; the stock list is kept', async () => {
  const mk = (on) =>
    boot((g) => {
      FIELD_COOK(g, 60);
      g.itemDefs[2101000] = { item_id: 2101000, name: 'Berries', type: 'yield', usetype: 'none', sell_price: 1 };
      g.itemDefs[2102000] = { item_id: 2102000, name: 'Sugar', type: 'yield', usetype: 'none', sell_price: 2 };
      g.bag[2101000] = 10;
      g.bag[2102000] = 5;
    });
  const a = mk();
  Object.assign(a.T.state.settings, { autoCraft: false, dailyTasks: false, questCraft: false });
  await a.T._.maybeCraft();
  assert.equal(a.g.calls.filter((c) => c[2] === 'start_craft').length, 0, 'off by default');
  await a.T._.loadCraft(true);
  const e = a.T._.recipeEconomics()[0];
  assert.equal(e.profit, 20 - (2 * 1 + 2), 'pie $20 - 2 berries - 1 sugar');
  assert.equal(e.n, 5);
  const b = mk();
  Object.assign(b.T.state.settings, { autoCraft: false, dailyTasks: false, questCraft: false, craftForProfit: true });
  b.T.state.materials = [{ id: 2102, count: 2 }]; // keep 2 sugar
  await b.T._.maybeCraft();
  assert.deepEqual(b.g.calls.filter((c) => c[2] === 'start_craft').map((c) => c[3].amount), [3], '5 sugar - 2 kept = 3 pies');
  assert.match(logText(b.T), /to sell \(worth more than its ingredients\)/);
});

// ---------------------------------------------------------------- run
(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log('ok   ' + t.name);
    } catch (e) {
      failed++;
      console.log('FAIL ' + t.name + '\n     ' + (e && e.message ? e.message.split('\n').join('\n     ') : e));
    }
  }
  console.log('\n' + (tests.length - failed) + '/' + tests.length + ' passed');
  process.exit(failed ? 1 : 0);
})();
