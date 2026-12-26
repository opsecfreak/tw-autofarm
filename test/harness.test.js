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
      if (/sheriff/.test(win) && g.sheriff) return cb(g.sheriff('mode', win, action, params));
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
      if (/sheriff/.test(win) && g.sheriff) return cb(g.sheriff('call', win, action, params));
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
        const d = typeof params.data === 'string' ? JSON.parse(params.data) : params.data;
        if (params.modifier !== 'add') {
          g.shamanCalls = (g.shamanCalls || []).concat([{ modifier: params.modifier, d }]);
          if (g.shamanReply) {
            const rr = g.shamanReply(params, d);
            if (rr) return cb(rr);
          }
          const m = d.skill_modifications || {};
          let n = 0;
          for (const k of Object.keys(m)) {
            const v = Number(m[k]);
            if (Math.sign(v) !== (g.shamanSign || -1)) return cb({ error: true, msg: 'Invalid skill change' });
            g.skills.skills[k] -= Math.abs(v);
            n += Math.abs(v);
          }
          g.skills.open_skillPoints = (g.skills.open_skillPoints || 0) + n;
          Character.money -= 50 * n;
          return cb({ error: false, msg: 'The shaman did it' });
        }
        g.skillSaved = d;
        g.skillSaves = (g.skillSaves || []).concat([d]);
        if (g.applySkills && g.skills) {
          for (const k of Object.keys(d.skill_modifications || {})) g.skills.skills[k] = (g.skills.skills[k] || 0) + d.skill_modifications[k];
          g.skills.open_skillPoints -= d.skill_points_used || 0;
          g.skills.open_attrPoints -= d.attribute_points_used || 0;
        }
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
      if (/^building_(general|tailor|gunsmith)$/.test(win) && action === 'sell') {
        if (g.shopRefuse && g.shopRefuse(win)) return cb({ error: true, msg: 'This trader does not buy that' });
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
  T.state.settings.shamanAuto = false; // (nor automatic skill shifts: the v1.9.7 tests switch them on)
  if (!presaved) Object.assign(T.state.settings, { helperAsk: true, helperName: 'HelperChar' }); // (the public defaults have no helper)
  T.state.settings.dropCheckMs = 0; // (v2.1.3: no wait after queueing; the drop test switches it on)
  T.state.settings.buildLast = false; // (v2.5.1: construction only when no XP job can go; its own test switches it on)
  if (!presaved) Object.assign(T.state, { fresh: false, profile: 'kept' }); // (v2.1.5: no level profile; the profile test sets it)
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
  T.state.settings.wakeGrindPct = 0; // v2.0.5: the full wake levels (the early wake for the XP grind has its own test)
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

// ---------------------------------------------------------------- from the live diagnostics (level 18)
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
  r.T.state.settings.wakeGrindPct = 0; // v2.0.5: the full wake levels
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

test('v2.0.3 clothes go on BEFORE a job starts (the game reads them at the start), the next task\'s while one runs; then back to normal; small item ids', async () => {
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
    g.itemDefs[3003000] = { item_id: 3003000, name: 'Straw hat', type: 'head' };
    g.bag[3003000] = 1;
    g.bestSet[1] = [3003000]; // Tending pigs
  });
  T.state.settings.autoEquip = true;
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.deepEqual(queued(g), ['Tending cotton@3600']);
  const carries = () => g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]);
  assert.deepEqual(carries(), [3002000, 12000], 'job clothes on when it is queued');
  const firstCarry = g.calls.findIndex((c) => c[0] === 'carry');
  const add = g.calls.findIndex((c) => c[0] === 'add');
  assert.ok(firstCarry >= 0 && firstCarry < add, 'before the job went into the empty queue (it starts at once)');
  await T.step();
  assert.equal(carries().length, 2, 'same job: no change');
  assert.match(logText(T), /Wearing the best clothes for Tending cotton: Farmer hat, Rifle\./);
  // a second job queued behind the running one: its clothes go on now, while the first one runs
  g.TaskQueue.queue.push(g.TaskJob(1, 1000, 1000, 600));
  await T._.dressForQueue(g.TaskQueue.queue);
  assert.deepEqual(carries().slice(2), [3003000], 'Straw hat for Tending pigs before it starts');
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
  Object.assign(T.state.settings, { duelNpc: false, duelPlayers: false }); // (v2.0.9: on by default)
  const before = JSON.stringify({ idx: T.state.idx, log: T.state.log.length, q: g.TaskQueue.queue.length, calls: g.calls.length });
  const plan = T._.planAhead();
  assert.equal(JSON.stringify({ idx: T.state.idx, log: T.state.log.length, q: g.TaskQueue.queue.length, calls: g.calls.length }), before, 'nothing changed');
  assert.equal(plan[0], 'Craft 1× Berry pie', plan.join(' | ')); // 2 of the 4 berries stay for the quest
  assert.ok(/^materials Berries 2\/10/.test(plan[1]), plan.join(' | '));
  assert.equal(plan.length, 1 + 4, 'crafting + 4 queue slots: ' + plan.join(' | '));
});

test('NPC duels (on): a duel session in town with the queue empty: duel set on, the lowest ready NPC one after the other; a lost duel pauses them for 6 hours', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.energy = 150;
    g.Character.health = 440;
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 2, npc_name: 'Big Joe', npc_level: 30, arrival_delta: 0 }, { duelnpc_id: 1, npc_name: 'Drunk', npc_level: 12, arrival_delta: 0 }] } };
    g.duelResults = [{ error: false, health: 400, experience: 35, data: { duelResult: 'You won' } }, { error: false, health: 380, attacker_died: true, data: { duelResult: 'You lost' } }];
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.itemDefs[3003000] = { item_id: 3003000, name: 'Duel hat', type: 'head' };
    g.worn.head = 3001000;
    g.bag[3003000] = 1;
    g.bestSkillSet = [3003000];
  });
  Object.assign(T.state.settings, { duelNpc: true, duelPlayers: false, autoEquip: false });
  T.state.defaultWear = { head: 3001000 };
  await T._.duelStep([]);
  const fights = g.calls.filter((c) => c[2] === 'duel_npc');
  assert.deepEqual(fights.map((c) => c[3]), [{ duelnpc_id: 1 }, { duelnpc_id: 1 }], 'the level 12 NPC (not the level 30 one), one after the other');
  assert.deepEqual(g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]), [3003000, 3001000], 'duel hat on before the first, normal hat back after the last');
  assert.equal(T.state.report.duels.won, 1);
  assert.equal(T.state.report.duels.lost, 1);
  assert.match(logText(T), /Duel time: saloon NPC duels/);
  assert.match(logText(T), /lost, no NPC duels for 6 hours/);
  assert.equal(T.state.duelSess, null, 'session over');
  T.caches.duelSessWait = 0;
  await T._.duelStep([]);
  assert.equal(g.calls.filter((c) => c[2] === 'duel_npc').length, 2, 'paused after the loss');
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

test('clothes: the fastest horse for walks, on before the walk starts (your own walk too)', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.itemDefs[604000] = { item_id: 604000, name: 'Donkey', type: 'animal', speed: 0.9 };
    g.itemDefs[605000] = { item_id: 605000, name: 'Mustang', type: 'animal', speed: 0.6 };
    g.itemDefs[607000] = { item_id: 607000, name: 'Mule', type: 'animal', speed: 0.8 };
    g.worn.animal = 604000;
    g.bag[605000] = 1;
    g.bag[607000] = 1;
    // a job runs now; your walk comes next
    g.TaskQueue.queue = [Object.assign(g.TaskJob(7, 1000, 1000, 600), { queueId: 9000 }), Object.assign(g.TaskWalk('grandpa', 'questgiver', 1500, 1000), { queueId: 9001 })];
  });
  T.state.settings.autoEquip = true;
  await T._.dressForQueue(g.TaskQueue.queue);
  assert.equal(g.worn.animal, 605000, 'Mustang (0.6) on before the walk starts');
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
  T.state.settings.farTrips = 'away'; // v2.0.0: the default is 'always'
  await T.step();
  const sw = T._.farGoals().find((x) => x.id === 'sword');
  assert.equal(sw.key, '14', 'found at location 14');
  assert.ok(!T.state.trip, 'no trip while you are here');
  assert.doesNotMatch(logText(T), /Do this one yourself: quest "The sword master/);
  g.TaskQueue.queue = [];
  T._.setAway(3);
  await T.step();
  assert.equal(T.state.trip && T.state.trip.goal, 'sword');
  assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ unitId: 'tiny_eagle', type: 'questgiver' }], 'v2.1.2: the sword master (Little Eagle) giver key, not the minimap number');
});

test('far trips: too far for the away time -> waits; the night window counts like away mode', async () => {
  const { T } = boot((g) => {
    g.Character.energy = 150;
    g.questLocs = { 28: [[30000, 1000]] }; // ~8 h at 1 s per pixel
  });
  const mfc = T._.farGoals().find((x) => x.id === 'mfc');
  Object.assign(mfc, { key: '28', x: 30000, y: 1000 });
  T.state.settings.farTrips = 'away'; // v2.0.0: the default is 'always'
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

test('v1.4 (quests only): every quest automation on (crafting back on since v2.0.5); "Field Cook training 2" is a far trip', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 1601, title: 'Field Cook training 1 (Mentor)', accepted: true, employer: 'barkeeper', requirements: [req('Resolve: Field Cook training 2 (Mentor)', null)] }];
  }, { running: true, settingsVersion: 10, settings: { autoCraft: true, farmMaterials: true, craftSharePct: 25, acquireRepeatable: false, acceptFollowUps: false } });
  const s = T.state.settings;
  assert.equal(s.autoCraft, true, 'v2.0.5: crafting on again');
  assert.equal(s.farmMaterials, true);
  assert.equal(s.craftSharePct, 15);
  assert.equal(s.acquireRepeatable, false, 'v2.1.3: repeatable quests off (you)');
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

test('v1.6: XP skill focus and duel safety switched on once; v2.0.5: crafting on again, hunt walk 15 min', async () => {
  const { T } = boot(null, { running: true, settingsVersion: 11, settings: { autoCraft: true, farmMaterials: true, skillFocus: 'build', duelSafeCash: 0, duelHuntWalkMin: 3 } });
  const s = T.state.settings;
  assert.equal(s.autoCraft, true, 'v2.0.5: you said crafting helps a lot');
  assert.equal(s.farmMaterials, true);
  assert.equal(s.learnRecipes, true);
  assert.equal(s.duelHuntWalkMin, 15);
  const v16 = boot(null, { running: true, settingsVersion: 16, settings: { autoCraft: false, duelHuntWalkMin: 3 } });
  assert.equal(v16.T.state.settings.autoCraft, false, 'switched off again after v2.0.5: stays off');
  assert.equal(v16.T.state.settings.duelHuntWalkMin, 3);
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
  b.T.state.settings.duelPlayers = false; // (v2.1.0: with player duels on, the cash over the duel limit goes in)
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
  assert.equal(s.duelPlayersPerDay, 3, 'balanced (v2.0.9: 3 a day)');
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
  T.state.settings.duelHuntWalkMin = 3; // (v2.0.5 default: 15)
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
  T.state.settings.duelNpc = false; // (v2.0.9: on by default)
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
  // v2.3.0: each level's points land on the skills (as the game does) before the next level is planned
  const ov = T.caches.skillOv;
  const got = {};
  const gotA = {};
  for (let i = 0; i < 10; i++) {
    const lv = T._.skillPlanFor(1, 3);
    for (const k of Object.keys(lv.skills)) {
      ov.skills[k] = (Number(ov.skills[k]) || 0) + lv.skills[k];
      got[k] = (got[k] || 0) + lv.skills[k];
    }
    for (const a of Object.keys(lv.attrs)) {
      ov.attrs[a] = (Number(ov.attrs[a]) || 0) + lv.attrs[a];
      gotA[a] = (gotA[a] || 0) + lv.attrs[a];
    }
  }
  // v2.5.0: Health takes its 30% share of every level; the other skills still spread
  const others = Object.keys(got).filter((k) => k !== 'health').map((k) => got[k]);
  assert.ok(Object.keys(got).length >= 6 && Math.max.apply(null, others) <= 9 && got.health <= 12, 'spread over ten levels: ' + JSON.stringify(got) + ' ' + JSON.stringify(gotA));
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

// ---------------------------------------------------------------- v1.9.7: skill goals, the shaman shift, no duels on the helper, spare gear
const SHAMAN_SKILLS = () => ({ open_attrPoints: 0, open_skillPoints: 0, attributes: { strength: 9, flexibility: 9, dexterity: 4, charisma: 3 }, skills: { build: 25, punch: 19, tough: 9, endurance: 9, health: 13, ride: 9, dodge: 15, reflex: 11, hide: 17, swim: 9, aim: 10, shot: 4, pitfall: 4, finger_dexterity: 4, repair: 4, leadership: 3, tactic: 8, trade: 3, animal: 3, appearance: 3 } });

test('helper character never duels: no NPC or daily duels, no duel skills in its build, the advisor leaves duels out', async () => {
  const { g, T } = boot((g) => {
    g.Character.name = 'HelperChar';
    g.Character.position = { x: HOME.x, y: HOME.y };
  });
  Object.assign(T.state.settings, { helperName: 'HelperChar', duelNpc: true, dailyTasks: true, duelRisk: 'balanced', skillFocus: 'auto' });
  // v2.1.4: only while the helper script runs and says no (without it the helper character follows its own settings)
  assert.ok(!T._.noDuels(), 'AutoFarm alone: its own Duels settings');
  globalThis.TWH = { version: '1.3.7', duelsAllowed: () => false };
  try {
    assert.ok(T._.noDuels(), 'the helper script says no');
    assert.equal(await T._.maybeDuelNpc(), false);
    assert.ok(!g.calls.some((c) => c[1] === 'duel'), 'never asked for duels');
    assert.equal(T._.skillFocusNow(), 'xp', 'auto = jobs on a character without duels');
    await T._.loadJobs();
    T.state.settings.skillFocus = 'balanced';
    const w = T._.balancedWeights();
    assert.ok(!w.punch && !w.appearance && !w.tactic, 'no duel-only skills: ' + JSON.stringify(w));
    assert.ok(w.aim > 0 && w.health > 0);
  } finally {
    delete globalThis.TWH;
  }
  // MainChar (not the helper) keeps duels
  const m = boot();
  m.T.state.settings.helperName = 'HelperChar';
  assert.ok(!m.T._.noDuels());
});

test('skill goals: what a point does (duels, jobs, HP) and the goals list', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.jsp = { 4: -3 }; // Gold prospecting: 3 labor points short, the best XP
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  const pt = T._.pointText('aim');
  assert.match(pt, /duels ×1/);
  assert.match(pt, /of your jobs/);
  assert.match(pt, /opens Gold prospecting in/);
  assert.match(T._.pointText('health'), /\+\d+ HP/);
  const goals = T._.skillGoals().map((x) => x.text).join(' | ');
  assert.match(goals, /Open Gold prospecting/);
  assert.match(goals, /never lowered at the shaman/);
  assert.match(goals, /max HP/);
});

test('shift plan: points leave skills nothing uses (Hiding, Construction), never duel skills; key jobs stay doable', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  const p = T._.shiftPlan(5);
  assert.equal(p.total, 5);
  const duelSkills = ['punch', 'aim', 'dodge', 'tactic', 'appearance', 'health', 'tough', 'reflex'];
  assert.ok(Object.keys(p.from).every((k) => !duelSkills.includes(k)), 'from: ' + JSON.stringify(p.from));
  assert.ok(p.from.build || p.from.hide, 'construction or hiding');
  assert.ok(Object.keys(p.to).every((k) => !p.from[k]), 'nothing goes back where it came from');
  assert.ok(p.gap >= 5);
  // A key job that needs Hiding with only 2 labor points to spare: at most 1 point leaves Hiding.
  const { T: T2 } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    const orig = g.JobList.getJobById;
    g.JobList.getJobById = (id) => {
      const j = orig(id);
      if (j && id === 7) j.skills = { hide: 1 };
      return j;
    };
    g.jsp = { 7: 2 }; // Tending cotton: doable, 2 labor points to spare
  });
  T2._.setDuelRisk('balanced');
  await T2._.loadJobs();
  await T2._.loadSkillOverview(true);
  assert.ok((T2._.shiftPlan(20).from.hide || 0) <= 1, JSON.stringify(T2._.shiftPlan(20).from));
});

test('shaman: learned by watching your own shaman use; the queued shift then runs by itself (dollars, then the points put back)', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.Character.money = 1000;
    g.applySkills = true;
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  // you, in the Skills window: 2 points out of Hiding at the shaman
  await new Promise((res) => Ajax.remoteCall('skill', 'save_skill_changes', { modifier: 'shaman', data: JSON.stringify({ attribute_modifications: {}, skill_modifications: { hide: -2 }, attribute_points_used: 0, skill_points_used: -2 }) }, res));
  assert.equal(T.state.shamanTpl.modifier, 'shaman');
  assert.equal(T.state.shamanTpl.sign, -1);
  assert.equal(T.state.shamanCost, 50, '$100 for 2 points');
  assert.match(logText(T), /Learned how the shaman moves points/);
  g.skills.open_skillPoints = 0; // (you put them back yourself)
  await T._.loadSkillOverview(true);
  const p = T._.shiftPlan(3);
  assert.ok(T._.queueShift(p, 'you'));
  assert.ok(await T._.maybeShift());
  const sc = g.shamanCalls[g.shamanCalls.length - 1];
  assert.equal(sc.modifier, 'shaman');
  assert.equal(Object.values(sc.d.skill_modifications).reduce((a, b) => a + b, 0), -3);
  assert.equal(sc.d.skill_points_used, -3);
  const add = g.skillSaves[g.skillSaves.length - 1];
  assert.deepEqual(add.skill_modifications, p.to);
  assert.equal(T.state.shift, null, 'done');
  assert.match(logText(T), /Shaman: moved .* for \$150/);
  assert.equal(g.Character.money, 1000 - 100 - 150);
});

test("shaman: read from the game's code, tested with one point first (the other sign if refused), then the rest", async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.Character.money = 1000;
    g.applySkills = true;
    g.shamanSign = -1;
  });
  globalThis.SkillsWindow = {
    butShamanOkClicked: function () {
      /* eslint-disable */ Ajax.remoteCall('skill', 'save_skill_changes', { modifier: 'reskill', data: JSON.stringify({ attribute_modifications: a, skill_modifications: b, attribute_points_used: c, skill_points_used: d }) }, cb); // eslint-disable-line
    },
  };
  try {
    T._.setDuelRisk('balanced');
    await T._.loadJobs();
    await T._.loadSkillOverview(true);
    const tpl = T._.shamanTpl();
    assert.equal(tpl.modifier, 'reskill');
    assert.equal(tpl.by, 'code');
    T._.queueShift(T._.shiftPlan(4), 'auto');
    await T._.maybeShift(); // the probe: 1 point
    assert.equal(g.shamanCalls.length, 1);
    assert.equal(Object.values(g.shamanCalls[0].d.skill_modifications)[0], -1);
    assert.ok(T.state.shamanCode.ok, 'the request works');
    assert.equal(T.state.shift.total, 3);
    T.caches.shiftWait = 0;
    await T._.maybeShift(); // the rest
    assert.equal(g.shamanCalls.length, 2);
    assert.equal(T.state.shift, null);
    // a server that wants the other sign: the probe tries it next
    const b = boot((g) => {
      g.skills = SHAMAN_SKILLS();
      g.Character.money = 1000;
      g.applySkills = true;
      g.shamanSign = 1;
    });
    b.T._.setDuelRisk('balanced');
    await b.T._.loadJobs();
    await b.T._.loadSkillOverview(true);
    b.T._.queueShift(b.T._.shiftPlan(2), 'auto');
    await b.T._.maybeShift();
    assert.ok(!b.T.state.shamanCode.ok);
    b.T.caches.shiftWait = 0;
    await b.T._.maybeShift();
    assert.ok(b.T.state.shamanCode.ok, 'positive numbers worked');
    assert.equal(b.g.skills.open_skillPoints, 0, 'and the freed point went back in');
  } finally {
    delete globalThis.SkillsWindow;
  }
});

test('shaman: request unknown -> semi-automatic (you click), the freed points go where the shift says; nuggets are never paid', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.applySkills = true;
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  const p = T._.shiftPlan(3);
  T._.queueShift(p, 'auto');
  await T._.maybeShift();
  assert.equal(T.state.shift.status, 'semi');
  assert.match(logText(T), /one step for you.*Lower .* and press OK/);
  assert.deepEqual(T.shamanPermit.from, p.from, 'the helper script lets exactly these through');
  // you lower them at the shaman: 3 free points
  g.skills.open_skillPoints = 3;
  T.caches.skillWait = 0;
  await T._.maybeSkills();
  assert.deepEqual(g.skillSaved.skill_modifications, p.to);
  assert.equal(T.state.shift, null);
  assert.match(logText(T), /Skill shift done/);
  // nuggets
  const b = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.shamanReply = () => ({ error: true, msg: 'You need 3 nuggets for this.' });
  });
  b.T.state.shamanTpl = { modifier: 'shaman', str: true, data: { skill_modifications: { hide: -1 }, skill_points_used: -1 }, sign: -1, by: 'watched' };
  b.T._.setDuelRisk('balanced');
  await b.T._.loadJobs();
  await b.T._.loadSkillOverview(true);
  b.T._.queueShift(b.T._.shiftPlan(2), 'auto');
  await b.T._.maybeShift();
  assert.match(b.T.state.shamanNoAuto, /nuggets/);
  assert.equal(b.T.state.shift.status, 'semi');
});

test('shaman: planned by itself once a day when enough points sit in the wrong place; not with the construction build', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
  });
  T._.setDuelRisk('balanced');
  T.state.settings.shamanAuto = true;
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  await T._.maybeShift();
  assert.ok(T.state.shift, 'queued');
  assert.equal(T.state.shift.by, 'auto');
  const b = boot((g) => {
    g.skills = SHAMAN_SKILLS();
  });
  Object.assign(b.T.state.settings, { shamanAuto: true, skillFocus: 'build' });
  await b.T._.loadJobs();
  await b.T._.loadSkillOverview(true);
  await b.T._.maybeShift();
  assert.equal(b.T.state.shift || null, null);
});

test('spare gear: an older hat and an extra copy are listed on the market (price under the cheapest offer); not worth it -> the tailor', async () => {
  const setup = (g) => {
    g.bagList = true;
    g.Character.money = 500;
    g.Character.level = 20;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.itemDefs[401000] = { item_id: 401000, name: 'Grey cap', type: 'head', level: 5, price: 200, sell_price: 60 };
    g.itemDefs[402000] = { item_id: 402000, name: 'Black hat', type: 'head', level: 12, price: 400, sell_price: 120 };
    g.itemDefs[403000] = { item_id: 403000, name: 'Golden hat', type: 'head', level: 40, price: 4000, sell_price: 1200 };
    g.worn.head = 402000;
    g.bag[401000] = 1;
    g.bag[402000] = 1; // a second Black hat
    g.bag[403000] = 1; // above your level: kept
    g.market = [{ market_offer_id: 9, item_id: 401000, item_count: 1, max_price: 150, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y }];
  };
  const { g, T } = boot(setup);
  const all = T._.gearSellCandidates(true);
  assert.deepEqual(all.map((x) => x.name).sort(), ['Black hat', 'Grey cap']);
  assert.ok(all.every((x) => !x.ready), 'held a day first');
  assert.equal(T._.gearSellCandidates().length, 0);
  for (const k of Object.keys(T.state.spareSeen)) T.state.spareSeen[k] = Date.now() - 2 * 86400000;
  await T._.maybeMarket([]);
  const put = g.calls.filter((c) => c[2] === 'putup' && c[3].direction === 'SELL');
  const cap = put.find((c) => c[3].item_id === 401000);
  assert.ok(cap, 'Grey cap listed');
  assert.equal(cap[3].maxprice, 149, 'just under the $150 offer');
  // Black hat: no offer to compare, listed under the shop price ($360)
  assert.ok(put.some((c) => c[3].item_id === 402000 && c[3].maxprice === 360));
  // shop mode: sold to the tailor
  const b = boot(setup);
  b.T.state.settings.sellSpareGear = 'shop';
  b.T._.gearSellCandidates(true);
  for (const k of Object.keys(b.T.state.spareSeen)) b.T.state.spareSeen[k] = Date.now() - 2 * 86400000;
  await b.T._.maybeSell([]);
  const sold = b.g.calls.filter((c) => c[2] === 'sell');
  assert.deepEqual(sold.map((c) => c[1] + ' ' + c[3].item_id).sort(), ['building_tailor 401000', 'building_tailor 402000']);
  assert.match(logText(b.T), /Sold 1× Grey cap .* to the tailor \(older than your Black hat/);
  assert.equal(b.g.bag[403000], 1, 'the hat above your level stays');
  assert.equal(b.g.worn.head, 402000);
});

// ---------------------------------------------------------------- v1.9.8: bounty hunting
test('bounty hunting: the wanted list is learned from your own Sheriff window (any reply shape), from the game code, or by trying', async () => {
  const { g, T } = boot((g) => {
    g.sheriff = (fn, win, action) =>
      fn === 'mode' && win === 'building_sheriff' && action === 'bounties'
        ? { bounties: [{ wanted_id: 7, wanted_name: 'Black Bart', bounty: '$1,200', duellevel: 14 }, { wanted_id: 7, wanted_name: 'Black Bart', bounty: 300 }, { player_id: 8, player_name: 'Slim', reward: 500 }], page: '<div></div>' }
        : { error: true, msg: 'unknown' };
  });
  const list = T._.parseWanted({ x: { list: [{ player_id: 9, player_name: 'A', bounty: 50 }] }, item: { name: 'Hat', price: 30 } });
  assert.deepEqual(list.map((w) => w.name + ' ' + w.bounty), ['A 50'], 'an item with a price is not a wanted player');
  // nothing known yet: likely requests are tried, no list
  await T._.readWanted(true);
  assert.equal(T._.wantedList().length, 0);
  assert.ok(g.calls.some((c) => c[1] === 'building_sheriff' && c[2] === 'index'), 'a likely request was tried');
  assert.match(logText(T), /couldn't read the Sheriff's wanted list yet\. Open your town's Sheriff/);
  // you open the Sheriff's bounties in the game: learned from that
  await new Promise((res) => g.Ajax.remoteCallMode('building_sheriff', 'bounties', { town_id: 1 }, res));
  assert.deepEqual(T._.wantedList().map((w) => w.name + ' ' + w.bounty + ' ' + w.posters), ['Black Bart 1500 2', 'Slim 500 1']);
  assert.equal(T.state.bountyReq.by, 'watched');
  assert.match(logText(T), /learned the Sheriff's wanted list from your window \(2 players/);
  // later reads use that request
  T.state.wanted.at = 0;
  T.caches.wantedWait = 0;
  const n0 = g.calls.length;
  await T._.readWanted(false);
  assert.ok(g.calls.slice(n0).some((c) => c[0] === 'mode' && c[2] === 'bounties'));
  assert.equal(T._.wantedBounty({ player_id: 7 }), 1500);
  assert.equal(T._.wantedBounty({ player_name: 'slim' }), 500);
  // the game's own code names the request: used without your look
  const b = boot((g) => {
    g.sheriff = (fn, win, action) => (fn === 'mode' && action === 'bounties' ? { bounty_list: [] } : { error: true, msg: 'unknown' });
  });
  globalThis.SheriffWindow = {
    showBounties(id) {
      Ajax.remoteCallMode('building_sheriff', 'bounties', { town_id: id }, function () {});
    },
  };
  try {
    assert.deepEqual(b.T._.bountyFromCode().map((c) => c.fn + ' ' + c.win + '/' + c.action), ['mode building_sheriff/bounties']);
    await b.T._.readWanted(true);
    assert.equal(b.T.state.bountyReq.by, 'code');
    assert.equal(b.T._.wantedList().length, 0, 'an empty wanted list is still the list');
  } finally {
    delete globalThis.SheriffWindow;
  }
});

test('bounty hunting: the best bounty x odds within the walk is dueled (not too strong, not too far, not too small), the win is noted; off when duels are', async () => {
  const setup = (g) => {
    g.Character.energy = 150;
    g.Character.duelLevel = 20;
    g.Character.health = 440;
    g.Character.money = 50;
    g.Character.experience = 20000;
    g.opponents = [
      { player_id: 2, player_name: 'Plain', duellevel: 10, town_name: 'Elsewhere' },
      { player_id: 7, player_name: 'Black Bart', duellevel: 14, town_name: 'Elsewhere' },
      { player_id: 8, player_name: 'Slim', duellevel: 13, town_name: 'Elsewhere' },
      { player_id: 9, player_name: 'Tough', duellevel: 30, town_name: 'Elsewhere' },
    ];
    g.sheriff = (fn, win, action) =>
      win === 'building_sheriff' && action === 'index'
        ? { bounties: [{ player_id: 7, player_name: 'Black Bart', bounty: 1500 }, { player_id: 8, player_name: 'Slim', bounty: 400 }, { player_id: 9, player_name: 'Tough', bounty: 9000 }, { player_id: 11, player_name: 'Far Away', bounty: 3000 }, { player_id: 12, player_name: 'Cheap', bounty: 20 }] }
        : { error: true, msg: 'unknown' };
  };
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  try {
    const { g, T } = boot(setup);
    T.state.settings.queueSlots = 2;
    T.state.settings.duelPlayers = true;
    T.caches.bountyWait = 0;
    assert.equal(await T._.maybeBounty([]), true);
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ player_id: 7 }], 'Black Bart: $1,500 at good odds beats Slim $400');
    assert.match(logText(T), /found the Sheriff's wanted list \(5 players/);
    assert.match(logText(T), /Bounty hunt: duel queued against Black Bart \(bounty \$1,500, duel level 14, yours 20, win chance ~\d+%/);
    const rows = Object.fromEntries(T.caches.bountyScan.rows.map((r) => [r.name, r.why]));
    assert.match(rows.Tough, /win chance \d+% \(needs 70%\)/);
    assert.match(rows['Far Away'], /not within 30 min/);
    assert.ok(!rows.Cheap, 'under the least bounty ($100)');
    assert.equal(g.calls.find((c) => c[2] === 'search_op')[3].distance, 1800, 'searched within the bounty walk');
    // plain player duels see the bounty too
    assert.equal(T._.rankOpponents([{ player_id: 8, player_name: 'Slim', duellevel: 13 }], 20, false)[0].bounty, 400);
    // the duel is won: +80 XP, +$1,600
    g.TaskQueue.queue = [];
    g.Character.experience += 80;
    g.Character.money += 1600;
    T.state.pduelLast.at -= 120000;
    T._.watchPlayerDuel([]);
    assert.match(logText(T), /Duel against Black Bart won: \+80 XP, \+\$1,600\. Bounty on them: \$1,500 \(in your cash\)/);
    assert.equal(T.state.bountyLog[0].won, true);
    assert.ok(T.state.report.extra.bounties.some((x) => /Won against Black Bart: bounty \$1,500/.test(x.text)));
    assert.match(T._.reportText(), /Bounty hunting/);
    // Bart was just dueled: Slim is next
    g.Character.money = 50;
    T.caches.bountyWait = 0;
    assert.equal(await T._.maybeBounty([]), true);
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.data), [{ player_id: 8 }]);
    assert.equal(T.state.days.bounties.n, 2);
    // not: a character that doesn't duel (the list isn't even read), bounty hunting off, cash on you
    const off = [(T) => (T.state.settings.noDuels = true), (T) => (T.state.settings.bountyHunt = false), (T, g) => (g.Character.money = 5000), (T) => T._.setDuelRisk('off')];
    for (const f of off) {
      const b = boot(setup);
      b.T.state.settings.duelPlayers = true;
      b.T.state.settings.queueSlots = 2;
      f(b.T, b.g);
      b.T.caches.bountyWait = 0;
      assert.equal(await b.T._.maybeBounty([]), false);
      assert.ok(!b.g.calls.some((c) => /sheriff/.test(c[1])), 'the list is not read');
      assert.equal(b.g.TaskQueue.queue.length, 0);
    }
  } finally {
    delete globalThis.TaskDuel;
  }
});

test('v1.9.9: spare gear is listed with product selling off (the helper character); there no one else\'s buy order is filled and no product listed', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.Character.name = 'HelperChar';
    g.Character.money = 500;
    g.Character.level = 20;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.itemDefs[401000] = { item_id: 401000, name: 'Grey cap', type: 'head', level: 5, price: 200, sell_price: 60 };
    g.itemDefs[402000] = { item_id: 402000, name: 'Black hat', type: 'head', level: 12, price: 400, sell_price: 120 };
    g.itemDefs[2109000] = { item_id: 2109000, name: 'Wood', type: 'yield', usetype: 'none', price: 10, sell_price: 3 };
    g.worn.head = 402000;
    g.bag[401000] = 1;
    g.bag[2109000] = 40;
    g.marketBuy = [{ market_offer_id: 31, item_id: 401000, item_count: 1, max_price: 500, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y }];
  });
  T.state.settings.marketSell = false; // the helper script keeps it off
  T.state.settings.marketFlip = false;
  T._.gearSellCandidates(true);
  for (const k of Object.keys(T.state.spareSeen)) T.state.spareSeen[k] = Date.now() - 4 * 86400000;
  await T._.maybeMarket([]);
  const put = g.calls.filter((c) => c[2] === 'putup' && c[3].direction === 'SELL');
  assert.deepEqual(put.map((c) => c[3].item_id), [401000], 'the Grey cap only, not the wood');
  assert.ok(!g.calls.some((c) => c[2] === 'bid'), 'no one else\'s buy order filled');
  assert.ok(!g.calls.some((c) => c[2] === 'search' && c[3].direction_buy), 'buy orders not even looked up');
});

// ---------------------------------------------------------------- v2.0.0: far trips any time, quest fights
test('v2.0.0 far trips any time: wait while quest work is nearby, then go; the walk is followed to the end (near the spot counts)', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.questLocs = { 14: [[1900, 1000]] };
    g.locNames = { 14: 'The sword master' };
    g.quests = [
      { id: 538, title: 'The sword master (Save the saloon, part 2)', accepted: true, employer: 'indian', requirements: [req('Resolve: The sword master (Save the saloon, part 2)', null)] },
      QUESTS[2], // Juicy steaks: T-Bone-Steak 0/5, a job gives it
    ];
  });
  T.state.settings.queueSlots = 3;
  T.state.settings.workOnTheWay = false;
  await T._.loadJobs(true);
  await T._.loadMap(true);
  await T._.loadQuests(true);
  const sw = T._.farGoals().find((x) => x.id === 'sword');
  Object.assign(sw, { key: '14', x: 1900, y: 1000 });
  assert.equal(T._.farGoalStep([]), false, 'steaks to farm first');
  assert.match(logText(T), /The sword master: the trip starts once the quest work nearby is done/);
  g.quests = [g.quests[0]];
  await T._.loadQuests(true);
  assert.equal(T._.farGoalStep([]), true, 'nothing else for quests: it goes, not away, not at night');
  assert.match(logText(T), /Far trip \(the quest work nearby is done\): The sword master/);
  // the walk: queued once and followed while it is in the queue (its data has no coordinates in the game)
  assert.equal(await T._.tripStep([]), true);
  assert.equal(await T._.tripStep(g.TaskQueue.queue), true);
  assert.match(logText(T), /Trip: walking to The sword master/);
  for (let i = 0; i < 4; i++) assert.equal(await T._.tripStep(g.TaskQueue.queue), true);
  assert.equal(g.TaskQueue.queue.filter((t) => t.type === 'walk').length, 1, 'one walk, not one every check');
  assert.doesNotMatch(logText(T), /did not get there twice/);
  // arrived next to the icon (12 px off)
  g.TaskQueue.queue = [];
  g.Character.position = { x: 1912, y: 1000 };
  assert.equal(await T._.tripStep([]), true);
  assert.match(logText(T), /Trip: arrived at The sword master/);
  assert.ok(sw.reachedAt > 0);
});

test('v2.0.0 quest fights: "Defeat Henchman" is fought and won in the duel set, "Lose against Billy" is lost on purpose; "Jobs finished" is not yours', async () => {
  const setup = (g) => {
    g.Character.energy = 150;
    g.Character.health = 440;
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 5, npc_name: 'Henchman', npc_level: 20, arrival_delta: 0 }, { duelnpc_id: 6, npc_name: 'Billy the blind eagle', npc_level: 60, arrival_delta: 0 }] } };
    g.duelResults = [{ error: false, health: 400, data: { duelResult: 'You won' } }, { error: false, health: 120, attacker_died: true, data: { duelResult: 'You lost' } }];
    g.quests = [
      { id: 71, title: '3 henchmen (Unforgiven)', accepted: true, requirements: [req('Defeat Henchman', null)] },
      { id: 72, title: 'The size of the weapon... (The loser)', accepted: true, requirements: [req('Lose against Billy the blind eagle', null)] },
      { id: 73, title: 'Discipline 1 (Pinkerton Agency)', accepted: true, requirements: [req('Jobs finished: 3/25', null)] },
    ];
  };
  const { g, T } = boot(setup);
  T.state.settings.duelSession = false; // the old path (v2.1.0: in a duel session, see the 2.1.0 test)
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  T._.planQuests([], g.Character.position);
  const text = logText(T);
  assert.doesNotMatch(text, /Do this one yourself/);
  assert.match(text, /Defeat Henchman: the bot fights Henchman from the saloon's duel list/);
  assert.match(text, /"Jobs finished" counts every job the bot finishes/);
  assert.equal(await T._.questFights(), true);
  assert.match(logText(T), /Quest fight for "3 henchmen \(Unforgiven\)": beat Henchman\./);
  assert.equal(g.calls.filter((c) => c[2] === 'duel_npc')[0][3].duelnpc_id, 5);
  assert.equal(await T._.questFights(), false, 'one every 10 minutes');
  T.caches.fightWait = 0;
  g.Character.health = 440;
  assert.equal(await T._.questFights(), true);
  assert.match(logText(T), /lost against Billy the blind eagle \(the quest wanted a loss\)/);
  assert.ok(T.state.report.extra.fights.length === 2);
  // never on a character that doesn't duel
  const b = boot(setup);
  b.T.state.settings.noDuels = true;
  await b.T._.loadQuests(true);
  assert.equal(await b.T._.questFights(), false);
  assert.ok(!b.g.calls.some((c) => c[1] === 'duel'));
});

test('v2.0.1 cash for orders to the helper: none kept by default (the cheapest order the cash covers goes up, the bank gets the rest); a save-up amount keeps only the cheapest that fit', async () => {
  const setup = (g) => {
    g.bagList = true;
    g.Character.money = 3000;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.itemDefs[875000] = { item_id: 875000, name: "Captain's boots", type: 'foot', level: 5, price: 2500, sell_price: 1250 };
    g.itemDefs[876000] = { item_id: 876000, name: "Captain's jacket", type: 'body', level: 5, price: 12000, sell_price: 6000 };
  };
  const wishes = () => ({ 875: { count: 1, gear: true, name: "Captain's boots" }, 876: { count: 1, gear: true, name: "Captain's jacket" } });
  const { g, T } = boot(setup);
  T.state.helperWishes = wishes();
  assert.equal(T._.helperCashNeed(), 0, 'nothing kept out of the bank');
  const n = await T._.askHelper(g.Character.homeTown);
  assert.equal(n, 1);
  const put = g.calls.filter((c) => c[2] === 'putup' && c[3].direction === 'BUY');
  assert.deepEqual(put.map((c) => c[3].item_id), [875000], 'the boots ($2,500) go up from the $3,000 carried');
  assert.match(logText(T), /Captain's jacket \(\$12,000\) waits: you carry \$3,000.*set Trades → "Save cash for orders" to \$12,000 or more/);
  // saving up: only the cheapest orders that fit in the amount are kept out of the bank
  const b = boot(setup);
  b.T.state.helperWishes = wishes();
  b.T.state.settings.helperSaveMax = 5000;
  assert.equal(b.T._.helperCashNeed(), 2500, 'the boots fit, the jacket does not');
  b.T.state.settings.helperSaveMax = 20000;
  assert.equal(b.T._.helperCashNeed(), 14500);
});

test('v2.0.2 the helper character duels only when its helper script allows it ("set duels saloon|all")', async () => {
  const { g, T } = boot((g) => {
    g.Character.name = 'HelperChar';
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 1, npc_name: 'Drunk', npc_level: 1, arrival_delta: 0 }] } };
    g.duelResults = [{ error: false, health: 400, experience: 35, data: { duelResult: 'You won' } }];
  });
  Object.assign(T.state.settings, { helperName: 'HelperChar', duelNpc: true, duelRisk: 'balanced', noDuels: false, duelLevelOver: 5 });
  assert.ok(!T._.noDuels(), 'v2.1.4: no helper script (AutoFarm alone): its own Duels settings');
  globalThis.TWH = { version: '1.3.4' };
  try {
    assert.ok(T._.noDuels(), 'an older helper (no switch): never');
    let allowed = false;
    globalThis.TWH = { version: '1.3.5', duelsAllowed: () => allowed };
    assert.ok(T._.noDuels(), '"npc": never');
    allowed = true;
    assert.equal(T._.noDuels(), false, '"saloon" / "all": AutoFarm duels');
    T.state.settings.noDuels = true;
    assert.ok(T._.noDuels(), 'the AutoFarm setting still counts');
  } finally {
    delete globalThis.TWH;
  }
});

test('v2.0.4 the helper character stays on quests when its helper says so; a trip duels along the way before the next walk', async () => {
  const { g, T } = boot((g) => {
    g.Character.name = 'HelperChar';
    g.Character.energy = 150;
    g.Character.duelLevel = 20;
    g.Character.health = 440;
    g.Character.money = 50;
    g.opponents = [{ player_id: 3, player_name: 'Easy', duellevel: 12, town_name: 'Elsewhere' }];
  });
  Object.assign(T.state.settings, { helperName: 'HelperChar', farmMode: 'xp', duelPlayers: true, queueSlots: 3, workOnTheWay: false });
  assert.equal(T._.farmMode(), 'xp', 'no helper script: your switch counts');
  globalThis.TWH = { version: '1.3.7', duelsAllowed: () => true, questsOnly: () => true };
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  try {
    assert.equal(T._.farmMode(), 'quests', 'the helper keeps it on quests');
    assert.equal(T.state.settings.farmMode, 'quests');
    T.state.trip = { key: '14', x: 1900, y: 1000, name: 'The sword master', when: 'now', bank: false, phase: 'go', walks: 0, at: Date.now() };
    assert.equal(await T._.tripStep([]), true);
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.type), ['duel'], 'a duel close by first');
    assert.equal(await T._.tripStep(g.TaskQueue.queue), true);
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.type), ['duel'], 'v2.0.9: nothing else while the duel is queued');
    g.TaskQueue.queue = []; // fought
    assert.equal(await T._.tripStep([]), true);
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.type), ['walk'], 'then the walk goes on');
  } finally {
    delete globalThis.TWH;
    delete globalThis.TaskDuel;
  }
});

// ---------------------------------------------------------------- run

// ---------------------------------------------------------------- v2.4.0: upgrades by itself, market copies, selling
const up4 = (extra) => boot(upGame((g) => {
  g.itemDefs[411000] = { item_id: 411000, name: 'Brown belt', type: 'belt', level: 22, price: 290, sell_price: 90 };
  g.bag[510000] = 3; // three in the bag (+ the worn one)
  g.Character.nuggets = 5;
  g.ups = [];
  const orig = g.Ajax.remoteCall;
  g.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'item_upgrade' && action === 'upgrade') {
      g.ups.push(params);
      g.Character.money -= 600;
      return cb({ error: false, result: [] });
    }
    return orig.apply(this, arguments);
  };
  if (extra) extra(g);
}));
const learnedUp = () => ({ upgrades: [{ at: Date.now(), params: { item_id: 411000, upgrade_amount: 1 }, cash0: 984, cash1: 404, nug0: 5, nug1: 5 }] });

test('v2.4.0 upgrades: the bot upgrades by itself for dollars (price learned from your upgrade); it stops for good if nuggets drop', async () => {
  const a = up4();
  await a.T._.maybeUpgradeAuto();
  assert.equal(a.g.ups.length, 0, 'no upgrade of yours seen yet');
  assert.match(logText(a.T), /once it has seen one upgrade of yours/);
  const b = up4();
  b.T.state.upgLearn = learnedUp();
  assert.equal(b.T._.upCostRatio(), 2, '$580 for a $290 belt to level 1');
  await b.T._.maybeUpgradeAuto();
  assert.deepEqual(b.g.ups, [{ item_id: 510000, upgrade_amount: 1 }]);
  assert.match(logText(b.T), /Upgraded Precise shotgun to level 1 \(about \$600 from your cash/);
  await b.T._.maybeUpgradeAuto();
  assert.equal(b.g.ups.length, 1, 'one at a time, the nuggets checked first');
  b.g.Character.nuggets = 4; // a minute later the nuggets dropped
  b.T.state.upgPending.at -= 61000;
  b.T._.upNuggetCheck();
  assert.ok(b.T.state.upgAutoOff);
  assert.equal(b.T.state.settings.upgradeAuto, false);
  assert.match(logText(b.T), /Automatic upgrades STOPPED for good: nuggets went from 5 to 4/);
  const c = up4((g) => (g.Character.money = 1000));
  c.T.state.upgLearn = learnedUp();
  await c.T._.maybeUpgradeAuto();
  assert.equal(c.g.ups.length, 0);
  assert.match(logText(c.T), /waits for cash: about \$600, and it upgrades only with \$1,250 on hand/);
  const d = up4();
  d.T.state.upgLearn = learnedUp();
  d.T.state.settings.upgradeCostMax = 500;
  await d.T._.maybeUpgradeAuto();
  assert.equal(d.g.ups.length, 0);
  assert.match(logText(d.T), /costs about \$600, over the limit of \$500/);
  const e = up4((g) => (g.bag[510000] = 2)); // 2 in the bag + the worn one
  e.T.state.upgLearn = learnedUp();
  await e.T._.maybeUpgradeAuto();
  assert.equal(e.g.ups.length, 0);
  assert.match(logText(e.T), /one of the 3 is worn/);
  assert.match(b.T._.upAutoText(), /stopped/);
});

test('v2.4.0 upgrades: copies the shops don\'t sell are bought on the market up to $1,000 a piece, else ordered', async () => {
  const a = boot(upGame((g) => (g.market = [{ market_offer_id: 41, item_id: 510000, item_count: 1, max_price: 800, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y }])));
  a.T.state.settings.marketDayMax = 5000;
  await a.T._.maybeUpgradeBuy();
  assert.ok(a.g.calls.some((c) => c[2] === 'bid' && c[3].market_offer_id === 41), 'bought the $800 shotgun');
  assert.match(logText(a.T), /for "an upgrade of Precise shotgun"/);
  const b = boot(upGame((g) => (g.market = [{ market_offer_id: 42, item_id: 510000, item_count: 1, max_price: 1500, auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y }])));
  b.T.state.settings.marketDayMax = 5000;
  await b.T._.maybeUpgradeBuy();
  assert.ok(!b.g.calls.some((c) => c[2] === 'bid'), 'not the $1,500 one');
  const order = b.g.calls.find((c) => c[2] === 'putup' && c[3].direction === 'BUY');
  assert.ok(order && order[3].item_id === 510000 && order[3].itemcount === 2, 'a buy order for the 2 missing: ' + JSON.stringify(order && order[3]));
});

test('v2.4.0 selling: other professions\' and known recipes, spare set pieces that can\'t be upgraded; listings are 5-day auctions from the shop value + $10', async () => {
  const { g, T } = boot(upGame((g) => {
    g.Character.professionId = 1;
    g.itemDefs[20000000] = { item_id: 20000000, name: 'Recipe: Berry pie', type: 'recipe', profession_id: 1, craftitem: 2120000, price: 100, sell_price: 30 };
    g.itemDefs[20001000] = { item_id: 20001000, name: 'Recipe: Corn bread', type: 'recipe', profession_id: 1, craftitem: 2121000, price: 100, sell_price: 30 };
    g.itemDefs[30005000] = { item_id: 30005000, name: 'Instructions: Forge a horseshoe', type: 'recipe', profession_id: 3, price: 400, sell_price: 150 };
    g.itemDefs[520000] = { item_id: 520000, name: "Charles' hat", type: 'head', level: 15, price: 600, sell_price: 200, set: 'set_charles' };
    g.itemDefs[521000] = { item_id: 521000, name: "Charles' boots", type: 'foot', level: 30, price: 900, sell_price: 300, set: 'set_charles', upgradeable: true };
    g.bag[20000000] = 1;
    g.bag[20001000] = 1;
    g.bag[30005000] = 2;
    g.bag[520000] = 2;
    g.bag[521000] = 2;
  }));
  T.caches.craft = { at: Date.now(), prof: 1, recipes: [{ id: 20000000, learned: true, resources: [] }, { id: 20001000, learned: false, resources: [] }] };
  const rec = T._.recipeSellCandidates();
  assert.deepEqual(rec.map((x) => [x.name, x.count, x.why]).sort(), [['Instructions: Forge a horseshoe', 2, 'a recipe for another profession'], ['Recipe: Berry pie', 1, 'a recipe you already know']]);
  const gear = T._.gearSellCandidates(true);
  const hat = gear.find((x) => x.name === "Charles' hat");
  assert.ok(hat && hat.count === 1 && /set piece/.test(hat.why), 'one of the two hats (it can\'t be upgraded): ' + JSON.stringify(gear));
  assert.ok(!gear.some((x) => x.name === "Charles' boots"), 'upgradeable set pieces stay');
  for (const k of Object.keys(T.state.spareSeen)) T.state.spareSeen[k] = Date.now() - 2 * 86400000;
  T.state.settings.marketSell = false;
  await T._.maybeMarket([]);
  const put = g.calls.filter((c) => c[2] === 'putup' && c[3].direction === 'SELL');
  const r = put.find((c) => c[3].item_id === 30005000);
  assert.ok(r, 'the horseshoe recipes listed: ' + JSON.stringify(put.map((c) => c[3])));
  assert.equal(r[3].auctionlength, 5);
  assert.equal(r[3].auctionprice, 2 * 150 + 10, 'the shop value + $10');
  assert.equal(r[3].sellrights, 2, 'for everyone');
  assert.ok(r[3].maxprice > r[3].auctionprice);
});

test('v2.4.0 a quest step "Slept: 0/1" is not left to you: the next sleep runs to the full wake levels', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 9, title: 'Take a break (The Last Frontier)', accepted: true, finishable: false, requirements: [req('Slept: 0/1', null)] }];
  });
  await T._.loadJobs(true);
  await T._.loadMap(true);
  await T._.loadQuests(true);
  T._.planNext([]);
  assert.ok(!(T.caches.lastBlocked && T.caches.lastBlocked.has && T.caches.lastBlocked.has(9)), 'not "needs you"');
  const w = T._.wakeTarget({ type: 'sleep', queueId: 1 });
  assert.equal(w.why, 'a quest step wants a full sleep');
  assert.equal(w.e, T.state.settings.wakeEnergyPct);
});


// ---------------------------------------------------------------- v2.5.0: event items, Health and quest jobs, arriving, Drop
test('v2.5.0 event items: a buy order the market refuses ("This item can\'t be sold") marks it; never ordered or on the shopping list again', async () => {
  const { g, T } = boot((g) => {
    g.quests = [{ id: 901, title: 'Christmas is coming (Holiday story)', accepted: true, finishable: false, requirements: [req('Union flag 0/5', 'inventory_changed', 2104000, 5)] }];
  });
  const orig = g.Ajax.remoteCall;
  g.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'building_market' && action === 'putup') {
      g.calls.push(['call', win, action, params]);
      return cb({ error: true, msg: "This item can't be sold." });
    }
    return orig.apply(this, arguments);
  };
  await T._.loadQuests(true);
  assert.ok(T._.questBuyList().some((e) => e.base === 2104), 'on the shopping list first');
  assert.equal(await T._.placeBuyOrder({ base: 2104, itemId: 2104000, need: 5, quests: ['Christmas is coming (Holiday story)'] }, { id: HOME.town_id, name: HOME.name }), false);
  assert.equal(T._.eventItem(2104000), true);
  assert.match(logText(T), /Union flag can't be traded on the market: an event item\. It only comes from the event itself/);
  assert.ok(!T._.questBuyList().some((e) => e.base === 2104), 'off the shopping list');
});

test('v2.5.0 skills: 30% of new points to Health (jobs build); a quest job too far to open gets half the rest; the shaman never lowers Health', async () => {
  const { T } = boot(
    reskillGame((g) => {
      g.quests = [{ id: 950, title: 'The big job (Test)', accepted: true, finishable: false, requirements: [req('Bank robbery (30 minutes)', 'task-finish-job', 6, 1800)] }];
    })
  );
  T._.setDuelRisk('balanced');
  T.state.settings.skillFocus = 'jobs';
  await T._.loadJobs();
  await T._.loadQuests(true);
  await T._.loadSkillOverview(true);
  const p = T._.skillPlanFor(0, 10);
  const notes = p.notes.join(' | ');
  assert.match(notes, /3 to Health \(30% of new points\)/);
  assert.match(notes, /4 towards Bank robbery \(quest "The big job \(Test\)"\): \d+ labor points to go/);
  assert.ok(p.skills.health >= 3, JSON.stringify(p.skills));
  assert.equal(Object.values(p.skills).reduce((a, b) => a + b, 0), 10);
  assert.ok(T._.shiftProtected('jobs').has('health'), 'never lowered at the shaman');
  const w = T._.jobsWeights();
  assert.ok(w.health > 0.12 && w.ride < 0.06, JSON.stringify(w));
  T.state.settings.skillFocus = 'xp'; // the XP focus is left as it was
  assert.doesNotMatch(T._.skillPlanFor(0, 10).notes.join(' '), /to Health \(/);
});

test('v2.5.0 arriving: the giver of a minimap spot known by number (tw-db key); a full quest log is said plainly', async () => {
  const { g, T } = boot((g) => {
    g.employers.indianvillage = [{ id: 961, title: 'Peace pipe (Test)', accepted: false }];
  });
  T.state.locInfo = { 2: { x: 1100, y: 1000, name: "Waupee's Indian village", bad: true, ekey: 'indianvillage' } };
  T.caches.map = { at: Date.now(), groups: {}, towns: {}, questLocs: { 2: [[1100, 1000]] } };
  g.Character.position = { x: 1100, y: 1000 };
  assert.ok(T._.giversHere().some((x) => x.key === 'indianvillage'), JSON.stringify(T._.giversHere()));
  g.quests = Array.from({ length: 30 }, (_, i) => ({ id: 2000 + i, title: 'Q' + i + ' (Test)', accepted: true, finishable: false, requirements: [] }));
  await T._.loadQuests(true);
  await T._.atGiver({ key: 'indianvillage', x: 1100, y: 1000, name: "Waupee's Indian village" }, true);
  assert.equal(g.calls.filter((c) => c[2] === 'accept_quest').length, 0);
  assert.match(logText(T), /1 quest offered at Waupee's Indian village not taken: your quest log is full \(30\/30\): "Peace pipe \(Test\)"\. Drop quests/);
  // with room, it is accepted
  g.quests = [];
  await T._.loadQuests(true);
  T.state.atGiverDone = {};
  await T._.atGiver({ key: 'indianvillage', x: 1100, y: 1000, name: "Waupee's Indian village" }, true);
  assert.deepEqual(g.calls.filter((c) => c[2] === 'accept_quest').map((c) => c[3].quest_id), [961]);
});

test('v2.5.0 Drop: a quest you drop is cancelled in the game and the quest log read again', async () => {
  const { g, T } = boot((g) => (g.quests = QUESTS.slice()));
  const orig = g.Ajax.remoteCall;
  g.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'quest' && action === 'cancel_quest') {
      g.calls.push(['call', win, action, params]);
      g.quests = g.quests.filter((x) => x.id !== params.quest_id);
      return cb({ error: false });
    }
    return orig.apply(this, arguments);
  };
  await T._.loadQuests(true);
  assert.equal(await T._.dropQuest(2), true);
  assert.deepEqual(g.calls.find((c) => c[2] === 'cancel_quest')[3], { quest_id: 2 });
  assert.match(logText(T), /Dropped the quest "Union flag \(Henry's Birthday\)" \(your choice\): one quest log slot free/);
  assert.ok(!T.caches.quests.list.some((x) => x.id === 2));
});

test('v2.5.0 a quest job that looks locked is tried in your best clothes for it: it opens, so it counts as doable', async () => {
  const { g, T } = boot((g) => {
    g.quests = [{ id: 970, title: 'Fort duty (Test)', accepted: true, finishable: false, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] }];
    g.jsp = { 5: 2 }; // malus 5: -3 labor points (4 short of the 1 it needs) in what you wear
    g.itemDefs[3002000] = { item_id: 3002000, name: 'Fort hat', type: 'head' };
    g.bag[3002000] = 1;
    g.bestSet[5] = [3002000];
    const carry = g.Wear.carry;
    g.Wear.carry = function (bi) {
      carry.apply(this, arguments);
      g.jsp = { 5: 12 }; // the hat adds labor points
    };
  });
  T.state.settings.autoEquip = true;
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  assert.equal(T.caches.jobs.byId[5].doable, false);
  assert.equal(await T._.tryGearUnlock([]), true);
  assert.match(logText(T), /Guarding the fort opens in your best clothes for it \(it was 4 labor points short in what you wore\)/);
  g.jsp = { 5: 2 }; // back in other clothes: still counted as doable (its clothes go on before each run)
  await T._.loadJobs(true);
  assert.equal(T.caches.jobs.byId[5].doable, true);
  assert.equal(await T._.tryGearUnlock([]), false, 'not again within 10 minutes');
});

// ---------------------------------------------------------------- v2.5.1: jobs no longer stop
test('v2.5.1 a skill shift the bot planned never holds up work: only you can do it at the shaman -> an idea for you, tasks go on being added', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.Character.money = 1000;
    g.Character.energy = 150;
    g.TaskQueue.queue = [Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9100, __twaf: true })];
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  assert.equal(T._.shamanByBot(), false, "the game's shaman request is not known");
  // a shift 2.5.0 queued, holding up the queue for it
  T._.queueShift(T._.shiftPlan(2), 'auto');
  T.state.shiftDrain = Date.now() - 60000;
  T.caches.shiftWait = 0;
  await T.step();
  assert.ok(!g.calls.some((c) => c[1] === 'task' && c[2] === 'cancel'), 'nothing cleared');
  assert.equal(T.state.shift.status, 'semi');
  assert.ok(T.state.shift.hint);
  assert.ok(!T.state.shiftDrain && !T._.shiftDraining(), 'no waiting');
  assert.ok(g.TaskQueue.queue.length > 1, 'new tasks added: ' + queued(g).join(', '));
  assert.match(logText(T), /Skill shift idea, one step for you whenever you like \(the bot keeps working, nothing waits for it\)/);
  // 12 hours on: the idea ends
  T.state.shift.semiAt = Date.now() - 13 * 3600000;
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.equal(T.state.shift, null);
  assert.match(logText(T), /Skill shift idea ended: nothing was freed at the shaman in 12 hours/);
});

test('v2.5.1 a skill shift the bot can do itself goes when the queue is empty by itself: nothing cleared, no waiting; skipped after a day', async () => {
  const setup = (g) => {
    g.skills = SHAMAN_SKILLS();
    g.Character.money = 1000;
    g.Character.energy = 150;
    g.applySkills = true;
    g.TaskQueue.queue = [
      Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9301, __twaf: true }),
      Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9302, __twaf: true }),
    ];
  };
  const { g, T } = boot(setup);
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  T.state.shamanTpl = LEARNED_TPL();
  await T._.loadSkillOverview(true);
  assert.ok(T._.shamanByBot());
  T._.queueShift(T._.shiftPlan(2), 'auto');
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.ok(!g.calls.some((c) => c[1] === 'task' && c[2] === 'cancel'), 'nothing cleared');
  assert.ok(!T.state.shiftDrain && !T._.shiftDraining(), 'no waiting');
  assert.equal(T.state.shift.status, 'queued');
  assert.equal((g.shamanCalls || []).length, 0, 'not with tasks queued');
  g.TaskQueue.queue = [];
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.equal((g.shamanCalls || []).length, 1, 'the queue was empty: it went');
  // never an empty queue in a day: dropped (planned again later)
  const b = boot(setup);
  b.T._.setDuelRisk('balanced');
  await b.T._.loadJobs();
  b.T.state.shamanTpl = LEARNED_TPL();
  await b.T._.loadSkillOverview(true);
  b.T._.queueShift(b.T._.shiftPlan(2), 'auto');
  b.T.state.shift.at = Date.now() - 25 * 3600000;
  b.T.caches.shiftWait = 0;
  await b.T._.maybeShift();
  assert.equal(b.T.state.shift, null);
  assert.match(logText(b.T), /Skill shift skipped: the queue was not empty when the bot looked/);
});

test('v2.5.1 the clothes test for a locked quest job puts your clothes back and reads the job list again: other jobs do not look doable in borrowed clothes', async () => {
  const { g, T } = boot((g) => {
    g.quests = [{ id: 970, title: 'Fort duty (Test)', accepted: true, finishable: false, requirements: [req('Guarding the fort (30 minutes)', 'task-finish-job', 5, 1800)] }];
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.itemDefs[3002000] = { item_id: 3002000, name: 'Fort hat', type: 'head' };
    g.worn.head = 3001000;
    g.bag[3002000] = 1;
    g.bestSet[5] = [3002000];
    // labor points come from the hat: the fort job and Hunting turkey open in the Fort hat only
    Object.defineProperty(g, 'jsp', { configurable: true, get: () => (g.worn.head === 3002000 ? { 5: 12, 3: 30 } : { 5: 2, 3: 2 }), set: () => {} });
  });
  T.state.settings.autoEquip = true;
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  assert.equal(T.caches.jobs.byId[3].doable, false);
  assert.equal(T.caches.jobs.byId[5].doable, false);
  assert.equal(await T._.tryGearUnlock([]), true);
  assert.equal(g.worn.head, 3001000, 'your own hat back on');
  assert.equal(T.caches.jobs.byId[3].doable, false, 'Hunting turkey only looked doable in the borrowed hat');
  assert.ok(T.caches.jobs.byId[5].doable && T.caches.jobs.byId[5].gearOnly, 'the fort job: doable in its own clothes');
  assert.ok(T._.needsOwnGear(5) && !T._.needsOwnGear(3));
  assert.match(logText(T), /Guarding the fort opens in your best clothes for it \(it was 4 labor points short in what you wore\)/);
});

test('v2.5.1 a job that needs its own clothes is not queued behind a waiting task; right behind the running one it goes in with its clothes on first', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.itemDefs[3002000] = { item_id: 3002000, name: 'Fort hat', type: 'head' };
    g.bag[3002000] = 1;
    g.bestSet[5] = [3002000];
  });
  T.state.settings.autoEquip = true;
  T.state.settings.questPriority = false;
  await T._.loadJobs(true);
  await T._.loadMap(true);
  T.caches.jobs.byId[5].gearOnly = true;
  T.state.chain = [{ id: 'a', type: 'job', jobId: 5, duration: 'middle', stop: 'runs', runs: 9 }];
  const run = Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9401, __twaf: true });
  const wait = Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9402, __twaf: true });
  assert.equal(T._.waitingAhead([run]), false);
  assert.equal(T._.waitingAhead([run, wait]), true);
  const held = T._.planNext([run, wait]);
  assert.equal(held.kind, 'idle');
  assert.match(held.why, /Guarding the fort goes in right behind the running task, in its own clothes/);
  const p = T._.planNext([run]);
  assert.equal(p.kind, 'job');
  assert.equal(p.jobId, 5);
  g.TaskQueue.queue = [run];
  g.calls.length = 0;
  assert.equal(await T._.addJob(p), true);
  const iCarry = g.calls.findIndex((c) => c[0] === 'carry' && c[1] === 3002000);
  const iAdd = g.calls.findIndex((c) => c[0] === 'add');
  assert.ok(iCarry >= 0 && iCarry < iAdd, 'the Fort hat went on before it was queued');
  assert.equal(g.TaskQueue.queue.length, 2);
  // outside planning the job is not held back (the flag lives only while planning)
  assert.equal(T._.isBlacklisted(5), false);
});

test('v2.5.1 a job the game drops when queued behind a waiting task (in its clothes) is learned: from then on only right behind the running task', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 150));
  T.state.settings.autoEquip = true;
  await T._.loadJobs();
  T.state.settings.dropCheckMs = 30;
  const add0 = g.TaskQueue.add.bind(g.TaskQueue);
  g.TaskQueue.add = (t) => {
    add0(t);
    setTimeout(() => g.TaskQueue.queue.pop(), 5); // shown, then dropped by the game
  };
  g.TaskQueue.queue = [Object.assign(g.TaskJob(3, 900, 1000, 600), { queueId: 9501, __twaf: true }), Object.assign(g.TaskJob(3, 900, 1000, 600), { queueId: 9502, __twaf: true })];
  const p = { kind: 'job', jobId: 7, x: 1020, y: 1000, duration: 600, cost: 5, why: 'Tending cotton 10m' };
  assert.equal(await T._.addJob(p), false);
  assert.ok(T._.needsOwnGear(7), 'learned: needs its own clothes');
  assert.ok(T.state.blacklist[7] < Date.now() + 2 * 60000, 'a short wait, not 30 minutes');
  assert.match(logText(T), /The game dropped Tending cotton when it was queued behind another task \(checked in that task's clothes\)/);
  // dropped again right behind the running task, in its own clothes: it can't be done now
  g.TaskQueue.queue = [Object.assign(g.TaskJob(3, 900, 1000, 600), { queueId: 9503, __twaf: true })];
  delete T.state.blacklist[7];
  assert.equal(await T._.addJob(p), false);
  assert.equal(T.caches.jobs.byId[7].doable, false, 'until the job list is read again');
  assert.ok(!T._.needsOwnGear(7));
  assert.ok(T.state.blacklist[7] > Date.now() + 25 * 60000);
});

test('v2.5.1 a quest job waiting for its place keeps the queue short (the running task and one more); nothing stops', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 150));
  await T._.loadJobs();
  g.TaskQueue.queue = [Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9601, __twaf: true }), Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9602, __twaf: true })];
  T.caches.gearHold = { id: 5, at: Date.now() };
  await T.step();
  assert.equal(g.TaskQueue.queue.length, 2, 'nothing added: ' + queued(g).join(', '));
  assert.match(logText(T), /Guarding the fort needs its own clothes \(the game checks labor points when a task is queued\): the queue is kept short/);
  // an old hold is gone: the queue fills again
  T.caches.gearHold = { id: 5, at: Date.now() - 11 * 60000 };
  await T.step();
  assert.ok(g.TaskQueue.queue.length > 2, queued(g).join(', '));
});

test('v2.5.1 with no quest work: XP jobs before town construction; construction only when no XP job can go, at most 2 runs queued', async () => {
  const setup = (g) => {
    g.Character.energy = 150;
    g.townhall = TOWNHALL;
    g.construction = CONSTRUCTION(180, '35.064'); // 1 h: 180 XP for 12 energy = as good as Tending cotton
  };
  const { g, T } = boot(setup);
  T.state.settings.buildLast = true;
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.equal(g.TaskQueue.queue[0] && g.TaskQueue.queue[0].type, 'job', 'an XP job, not construction: ' + queued(g).join(', '));
  // no XP job can go: construction, 2 runs at most
  const b = boot((g) => {
    setup(g);
    g.jsp = new Proxy({}, { get: () => -999 }); // every job (other tests add some) far out of reach
  });
  b.T.state.settings.buildLast = true;
  b.T.state.settings.queueSlots = 6;
  await b.T.step();
  await b.T.step();
  const builds = b.g.TaskQueue.queue.filter((t) => t.type === 'build').length;
  assert.equal(builds, 2, queued(b.g).join(', '));
});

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

test('v2.0.5 shaman: a due shift lets the queue run empty (nothing queued is touched, nothing new added), then runs at once', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.Character.money = 1000;
    g.Character.energy = 150;
    g.applySkills = true;
    g.TaskQueue.queue = [Object.assign(g.TaskJob(7, 1000, 1000, 600), { queueId: 9100 })];
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  T.state.shamanTpl = { modifier: 'shaman', str: true, data: { attribute_modifications: {}, skill_modifications: {}, attribute_points_used: 0, skill_points_used: 0 }, sign: -1, by: 'watched' };
  await T._.loadSkillOverview(true);
  T._.queueShift(T._.shiftPlan(2), 'you'); // v2.5.1: a shift you asked for (the bot's own never holds up the queue)
  await T.step();
  assert.equal((g.shamanCalls || []).length, 0, 'not with a task queued');
  assert.ok(T.state.shiftDrain > 0, 'waiting for an empty queue');
  assert.equal(g.TaskQueue.queue.length, 1, 'your task stays, nothing added');
  assert.match(logText(T), /only works with nothing queued, so no new tasks/);
  // the game refuses while something runs: it waits again, the request is not marked bad
  g.TaskQueue.queue = [];
  g.shamanReply = () => ({ error: true, msg: 'Skills can only be changed when no assignments are active!' });
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.ok(!T.state.shamanTpl.bad, 'the request is fine');
  assert.equal(T.state.shift.status, 'queued');
  assert.ok(T.state.shiftDrain > 0);
  // empty queue: the shift goes right away, then normal work
  delete g.shamanReply;
  T.caches.shiftWait = 0;
  await T.step();
  assert.equal(T.state.shift, null, 'done');
  assert.ok(!T.state.shiftDrain);
  assert.match(logText(T), /Shaman: moved/);
});

test('v2.0.5 shaman: a shift that cannot be paid does not hold up the queue; the cash for it stays out of the bank', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.Character.money = 20;
    g.TaskQueue.queue = [Object.assign(g.TaskJob(7, 1000, 1000, 600), { queueId: 9100 })];
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  T.state.shamanCost = 50;
  T._.queueShift(T._.shiftPlan(2), 'you'); // v2.5.1: a shift you asked for
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.ok(!T.state.shiftDrain, '$20 on you, $100 needed: no waiting');
  assert.equal(T._.shiftCashNeed(), 100, 'kept out of the bank');
});

test('v2.0.5 wake: asleep with no quest work waiting, up for the XP grind at 30% energy (HP clear of the sleep level)', async () => {
  const { g, T } = boot((g) => {
    g.TaskQueue.queue = [Object.assign(g.TaskSleep(55, 'luxurious_apartment'), { queueId: 358331888 })];
    g.Character.energy = 30; // 20 %
    g.Character.health = 300;
  });
  await T._.loadJobs();
  await T.step();
  assert.equal(g.calls.filter((c) => c[2] === 'cancel').length, 0, '20 %: still asleep');
  g.Character.energy = 50; // 33 %
  await T.step();
  assert.ok(g.calls.find((c) => c[2] === 'cancel'), 'woken for the XP grind');
  assert.match(logText(T), /Waking up early for the XP grind/);
});

test('v2.0.5 hunt: duels with up to $500 on you and HP 60%+; says why it waits; in town the cash over the limit is banked', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.duelLevel = 20;
    g.Character.health = 290; // 66 %
    g.Character.money = 400;
    g.opponents = [{ player_id: 4, player_name: 'Good', duellevel: 15, town_name: 'Elsewhere', way_time: 600 }];
  });
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  try {
    T.state.settings.duelPlayers = true;
    T._.setDuelRisk('hunt');
    T.caches.bestXpPE = { at: Date.now(), v: 99 };
    assert.equal(await T._.maybeDuelPlayer([]), true, '$400 and HP 66 %: hunt duels (10 min away is in reach now)');
    // hunt with $900: waits, says why
    g.TaskQueue.queue = [];
    g.Character.money = 900;
    T.caches.pduelWait = 0;
    assert.equal(await T._.maybeDuelPlayer([]), false);
    assert.match(logText(T), /Hunt: player duels wait while you carry \$900 \(more than \$500/);
    // in the home town: banked down so the duels can start
    g.Character.position = { x: HOME.x, y: HOME.y };
    T.state.settings.bankAbove = 1000;
    T.state.lastDepositAt = 0;
    assert.ok(await T._.maybeDeposit([]));
    assert.ok(g.Character.money <= 500, 'cash under the hunt limit');
    // balanced: not with $400 (a new boot replaces the game objects: last)
    const b = boot((g) => {
      g.Character.energy = 150;
      g.Character.duelLevel = 20;
      g.Character.health = 440;
      g.Character.money = 400;
      g.opponents = [{ player_id: 4, player_name: 'Good', duellevel: 10, town_name: 'Elsewhere', way_time: 60 }];
    });
    b.T.state.settings.duelPlayers = true;
    b.T._.setDuelRisk('balanced');
    assert.equal(await b.T._.maybeDuelPlayer([]), false);
  } finally {
    delete globalThis.TaskDuel;
  }
});

test('v2.0.5 trip: the game drops the walk to a quest location -> its reason is logged, the bot goes via the job next to it, then the last bit', async () => {
  const SPOT = { x: 1500, y: 1000 };
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 50;
  });
  await T._.loadJobs();
  await T._.loadMap();
  T.watchTasks && T.watchTasks();
  T._.watchTasks();
  T.state.settings.workOnTheWay = false;
  T.state.trip = { key: '2', x: SPOT.x + 10, y: SPOT.y + 300, name: 'The sword master (quest location 2)', when: 'now', bank: false, phase: 'go', walks: 0, at: Date.now() };
  assert.equal(await T._.tripStep([]), true);
  assert.match(logText(T), /Trip: walking to The sword master/);
  // the game drops it (a refusal comes back for the task request)
  g.TaskQueue.queue = [];
  T.caches.taskErr = { at: Date.now(), msg: 'You cannot walk there.' };
  assert.equal(await T._.tripStep([]), true);
  assert.match(logText(T), /the game dropped the walk \("You cannot walk there\."\)\. Going via/);
  const q = g.TaskQueue.queue;
  assert.equal(q.length, 1);
  assert.equal(q[0].type, 'job', 'a job next to the place');
  // while that job runs: nothing else
  assert.equal(await T._.tripStep(q), true);
  assert.equal(g.TaskQueue.queue.length, 1);
  // job done: the walk again from there
  g.TaskQueue.queue = [];
  g.Character.position = { x: q[0].wayData ? q[0].wayData.x : SPOT.x, y: q[0].wayData ? q[0].wayData.y : SPOT.y };
  assert.equal(await T._.tripStep([]), true);
  assert.equal(T.state.trip.walks, 2);
  // dropped again: no other walk type known -> it says so and stops the trip
  g.TaskQueue.queue = [];
  assert.equal(await T._.tripStep([]), true);
  assert.match(logText(T), /the game would not walk there \(it said: "You cannot walk there\."\).*Walk the last bit yourself/);
  assert.equal(T.state.trip, null);
});

test('v2.0.5 walks: a walk task counts by its own type too; "Go to Old fort" finds the minimap location that calls itself Old fort', async () => {
  const { T } = boot();
  assert.ok(T._.isWalkTask({ data: { type: 'questgiver' } }));
  assert.ok(T._.isWalkTask({ type: 'walk' }));
  assert.ok(!T._.isWalkTask({ type: 'job' }));
  T.state.locInfo = { 7: { at: Date.now(), x: 2000, y: 900, name: 'Old fort', quests: [] } };
  const p = T._.findPlace('Old fort');
  assert.deepEqual([p.key, p.x, p.y], ['7', 2000, 900]);
});

// ---------------------------------------------------------------- v2.0.6: the jobs & quests build, the one-time reskill
const RESKILL_JOB_SKILLS = { 1: { pitfall: 1, finger_dexterity: 1 }, 2: { endurance: 1, build: 1 }, 3: { aim: 1, hide: 1 }, 4: { repair: 1, swim: 1 }, 5: { leadership: 1, tactic: 1 }, 6: { trade: 1 }, 7: { animal: 1, endurance: 1 } };
const reskillGame = (extra) => (g) => {
  g.skills = SHAMAN_SKILLS();
  g.Character.money = 5000;
  g.applySkills = true;
  const orig = g.JobList.getJobById;
  g.JobList.getJobById = (id) => {
    const j = orig(id);
    return j ? Object.assign(j, { skills: RESKILL_JOB_SKILLS[id] }) : j;
  };
  if (extra) extra(g);
};
const LEARNED_TPL = () => ({ modifier: 'sub', str: true, data: { attribute_modifications: {}, skill_modifications: {}, attribute_points_used: 0, skill_points_used: 0 }, sign: -1, by: 'watched', at: Date.now() });
async function runShaman(T, max) {
  for (let i = 0; i < (max || 40) && (i === 0 || T.state.shift); i++) {
    T.caches.shiftWait = 0;
    await T._.maybeShift();
  }
}

test('v2.0.6 jobs build: job skills first, then health, riding, duels last; new points follow it', async () => {
  const { g, T } = boot(reskillGame());
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  const w = T._.jobsWeights();
  for (const k of ['endurance', 'animal', 'repair', 'swim', 'aim', 'hide']) assert.ok(w[k] > 0, 'job skill ' + k + ': ' + JSON.stringify(w));
  assert.ok(w.ride > 0 && w.health > 0.12, 'riding and health (v2.5.0: more health, less riding): ' + JSON.stringify(w));
  assert.ok(w.endurance > w.punch, 'a skill of two good jobs counts more than a duel-only skill');
  assert.ok(!w.trade, 'Bank robbery is ~890 labor points away: its skill gets nothing: ' + JSON.stringify(w));
  g.jsp = { 4: -3 }; // Gold prospecting (the best XP) 3 labor points short: worth opening, its skills count double
  await T._.loadJobs(true);
  const w2 = T._.jobsWeights();
  assert.ok(w2.repair > w.repair && w2.swim > w.swim, 'the job a few points away pulls its skills: ' + JSON.stringify(w2));
  g.jsp = null;
  await T._.loadJobs(true);
  const sum = Object.values(w).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, 'shares add up to 1: ' + sum);
  assert.ok(['strength', 'flexibility', 'dexterity', 'charisma'].includes(T._.jobsAttr()));
  // new level points: the attribute furthest below its share of the jobs build (v2.3.0), 3 skill points by the jobs build
  T.state.settings.skillFocus = 'jobs';
  assert.equal(T._.skillFocusNow(), 'jobs');
  const p = T._.skillPlanFor(1, 3);
  assert.deepEqual(Object.keys(p.attrs), Object.keys(T._.goalAttrs(1, T._.jobsWeights())));
  assert.equal(Object.values(p.skills).reduce((a, b) => a + b, 0), 3);
  assert.match(p.notes.join(' '), /jobs & quests build/);
  // on a character without duels: no duel-only skills in it
  const h = boot(reskillGame((g) => (g.Character.name = 'HelperChar')));
  Object.assign(h.T.state.settings, { helperName: 'HelperChar', noDuels: true }); // v2.1.4: duels off by setting
  await h.T._.loadJobs();
  const hw = h.T._.jobsWeights();
  assert.ok(!hw.punch && !hw.appearance, JSON.stringify(hw));
});

test('v2.0.6 one-time reskill: the plan per build, a limit to start, a day at a time, one point a call, stops at the limit', async () => {
  const { g, T } = boot(reskillGame());
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  // balanced (the main): duel skills stay; jobs (the secondary): duel skills over their share can move
  const bal = T._.reskillPlan('balanced');
  const jobs = T._.reskillPlan('jobs');
  assert.ok(!bal.from.punch && !bal.from.dodge, 'balanced never lowers duel skills: ' + JSON.stringify(bal.from));
  assert.ok(jobs.from.punch > 0, 'jobs build moves Vigor: ' + JSON.stringify(jobs.from));
  assert.ok(jobs.total > 13, 'more than a day: ' + jobs.total);
  assert.equal(T._.reskillBuild(), 'jobs', 'auto = jobs & quests first on both (v2.1.0)');
  // no limit, no start
  assert.match(T._.startReskill('jobs', 0), /dollar limit/);
  assert.equal(T.state.reskill, undefined);
  // learned shaman, $50 a point; limit $700
  T.state.settings.reskillPerDay = 10; // a day at a time (v2.1.0 default: all at once)
  T.state.shamanTpl = LEARNED_TPL();
  T.state.shamanCost = 50;
  g.TaskQueue.queue = [];
  assert.equal(T._.startReskill('jobs', 700), '');
  assert.equal(T.state.reskill.status, 'running');
  assert.equal(T.state.settings.skillFocus, 'jobs', 'new points follow the build');
  assert.match(logText(T), /One-time reskill started \(jobs & quests first\)/);
  // day 1: 10 points, one per call
  await runShaman(T);
  assert.equal(T.state.shift, null);
  assert.equal(g.shamanCalls.length, 10);
  for (const c of g.shamanCalls) {
    assert.equal(c.modifier, 'sub');
    assert.equal(Object.values(c.d.skill_modifications).reduce((a, b) => a + Math.abs(b), 0), 1, 'one point a call');
  }
  assert.equal(T.state.reskill.done, 10);
  assert.equal(T.state.reskill.spent, 500);
  assert.equal(g.Character.money, 4500);
  assert.ok(T.state.reskill.nextAt > Date.now() + 23 * 3600000, 'the next day in a day');
  assert.match(logText(T), /One-time reskill, day 1: moved .* for \$500\. In all: 10 of \d+ points, \$500 of \$700/);
  assert.equal(g.skills.open_skillPoints, 0, 'every freed point went back in');
  // nothing more today; the bot's own shifts wait while it runs
  T.state.settings.shamanAuto = true;
  T.state.shiftLast = 0;
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.equal(T.state.shift, null);
  // day 2: $200 left -> 3 points ($150), then the next one (~$62) would pass the limit
  T.state.reskill.nextAt = 0;
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  await runShaman(T);
  assert.equal(T.state.reskill.done, 13);
  assert.equal(T.state.reskill.spent, 650);
  assert.equal(T.state.reskill.status, 'limit');
  assert.equal(T.state.shift, null);
  assert.match(logText(T), /paused at your dollar limit: 13 of \d+ points moved for \$650 of \$700/);
  // go on: the new limit must be above what is spent
  assert.match(T._.resumeReskill(600), /above the \$650/);
  assert.equal(T._.resumeReskill(2000), '');
  assert.equal(T.state.reskill.status, 'running');
  assert.ok(T._.stopReskill('test'));
  assert.equal(T.state.reskill.status, 'stopped');
});

test('v2.0.6 one-time reskill: price unknown -> the first day is one step for you; what you pay counts; it ends when nothing is left', async () => {
  const { g, T } = boot(reskillGame());
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  g.TaskQueue.queue = [];
  T.state.settings.reskillPerDay = 4;
  g.Character.money = 20000;
  assert.equal(T._.startReskill('balanced', 10000), '');
  const total = T.state.reskill.total;
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  const sh = T.state.shift;
  assert.equal(sh.status, 'semi');
  assert.equal(sh.total, Math.min(4, total));
  assert.match(logText(T), /One-time reskill, day 1, one step for you .*your reskill limit has \$10,?000 left/);
  assert.deepEqual(T.shamanPermit.from, sh.from, 'the helper script lets exactly these through');
  assert.ok(T._.shiftDraining(), 'no new tasks while it waits for you (the shaman needs an empty queue)');
  assert.match(logText(T), /adds no new tasks for up to 3 h/);
  // you, at the shaman: those points out, $50 each
  const mods = {};
  for (const k of Object.keys(sh.from)) mods[k] = -sh.from[k];
  await new Promise((res) => Ajax.remoteCall('skill', 'save_skill_changes', { modifier: 'sub', data: JSON.stringify({ attribute_modifications: {}, skill_modifications: mods, attribute_points_used: 0, skill_points_used: -sh.total }) }, res));
  assert.equal(T.state.reskill.spent, 50 * sh.total);
  assert.equal(T.state.shamanCost, 50);
  T.caches.skillWait = 0;
  await T._.maybeSkills();
  assert.equal(T.state.shift, null);
  assert.equal(T.state.reskill.done, sh.total);
  assert.match(logText(T), /One-time reskill, day 1 \(by hand\): moved/);
  assert.ok(!T._.shiftDraining(), 'day done: normal work again');
  // the following days run by themselves until the plan is empty
  for (let d = 0; d < 20 && T.state.reskill.status === 'running'; d++) {
    T.state.reskill.nextAt = 0;
    T.caches.shiftWait = 0;
    await T._.maybeShift();
    await runShaman(T);
  }
  assert.equal(T.state.reskill.status, 'done');
  assert.match(logText(T), /One-time reskill done \(balanced\): \d+ points moved for \$\d/);
  await T._.loadSkillOverview(true);
  assert.equal(T._.reskillPlan('balanced').total, 0, 'nothing left to move');
  assert.ok(T.state.reskill.spent <= 10000);
});

test('v2.0.6 one-time reskill: the helper script saying no stops it (nothing learned is dropped); a queued task waits', async () => {
  const { g, T } = boot(reskillGame((g) => (g.shamanReply = () => ({ error: true, msg: 'no skill reset (only the skill shift AutoFarm announces, with allowShaman on)' }))));
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  T.state.shamanTpl = LEARNED_TPL();
  T.state.shamanCost = 50;
  assert.equal(T._.startReskill('jobs', 500), '');
  // a task is queued: the day waits for an empty queue (nothing queued is touched)
  g.TaskQueue.queue = [{ type: 'job', data: { job: { id: 7 }, duration: 600 }, queueId: 1 }];
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.ok(T.state.shift && T.state.shift.status === 'queued');
  assert.ok(T._.shiftDraining(), 'no new tasks meanwhile');
  assert.ok(T._.shiftCashNeed() > 0, 'its price is kept out of the bank');
  assert.equal(g.TaskQueue.queue.length, 1);
  g.TaskQueue.queue = [];
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  assert.equal(T.state.reskill.status, 'stopped');
  assert.match(logText(T), /helper script blocks the shaman/);
  assert.ok(!T.state.shamanTpl.bad, 'the learned request stays good');
});

// ---------------------------------------------------------------- v2.0.7: the duel energy budget, the job-danger guard
test('v2.0.7 duel energy budget: duels use at most a share of the day\'s energy; jobs count as they finish; daily-order duels and 0 = no limit', async () => {
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.health = 440;
  });
  Object.assign(T.state.settings, { duelNpc: true, duelRisk: 'balanced', duelEnergyPct: 33 });
  await T._.loadJobs();
  const at = Date.now();
  // 4 saloon duels today at 12 energy = 48; the next (12) would make 60 of a 150 bar: over 33 %
  T.state.duelHist = [1, 2, 3, 4].map((i) => ({ at: at - i * 60000, kind: 'npc', won: true, xp: 40, energy: 12 }));
  assert.equal(T._.duelEnergyToday(), 48);
  assert.equal(T._.duelEnergyOk('npc'), false);
  assert.match(logText(T), /Duels wait: they used 48 of the 48 energy spent today/);
  const n0 = g.calls.length;
  T.state.duels = { day: T._.localDate(new Date()), n: 5, pauseUntil: 0 }; // v2.0.9: past the first 5 (those only need the odds)
  assert.equal(await T._.maybeDuelNpc(), false);
  assert.ok(!g.calls.slice(n0).some((c) => c[1] === 'duel'), 'no duel asked for');
  // jobs finish: their energy counts (a 10 min Tending cotton = 5 energy, read from the queue as it goes)
  const task = { type: 'job', data: { job: { id: 7 }, duration: 600 }, queueId: 777 };
  g.TaskQueue.queue = [task];
  T._.trackQueue(g.TaskQueue.queue);
  g.TaskQueue.queue = [];
  T._.trackQueue(g.TaskQueue.queue);
  assert.equal(T._.workEnergyToday(), 5);
  T.state.days.ework.n = 200; // a day of jobs
  assert.equal(T._.duelEnergyOk('npc'), true, '60 of 260 is under 33 %');
  // daily-order duels don't count; 0 = no limit
  T.state.days.ework.n = 0;
  T.state.duelHist.forEach((d) => (d.daily = true));
  assert.equal(T._.duelEnergyToday(), 0);
  assert.equal(T._.duelEnergyOk('npc'), true);
  T.state.duelHist.forEach((d) => delete d.daily);
  T.state.settings.duelEnergyPct = 0;
  assert.equal(T._.duelEnergyOk('npc'), true);
  // yesterday's duels don't count either
  T.state.settings.duelEnergyPct = 33;
  T.state.duelHist.forEach((d) => (d.at -= 2 * 86400000));
  assert.equal(T._.duelEnergyToday(), 0);
});

test('v2.0.7 job-danger guard: the shaman never lowers a skill the jobs you work most use; switch it off and it may', async () => {
  const { T } = boot(reskillGame());
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  await T._.loadSkillOverview(true);
  const before = T._.reskillPlan('balanced');
  assert.ok(before.from.build > 0, 'without work history Construction moves: ' + JSON.stringify(before.from));
  // you worked Sugar cane (Stamina, Construction) 40 times
  T.state.report = { since: Date.now(), runMs: 0, quests: [], accepted: [], jobs: { '2:600': { j: 2, d: 600, n: 40, e: 200, xp: 800 } }, items: {}, bagSeen: {}, crafted: {}, sold: {}, soldMoney: 0, sleeps: 0, sleepMs: 0 };
  assert.deepEqual(T._.workedJobs(5).map((x) => x.name), ['Sugar cane']);
  const p = T._.reskillPlan('balanced');
  assert.ok(!p.from.build && !p.from.endurance, 'Construction and Stamina stay: ' + JSON.stringify(p.from));
  assert.match(p.notes.join(' '), /kept for the jobs you work most \(Sugar cane\)[^:]*: Construction/);
  assert.ok(p.total < before.total);
  // the bot's own daily shift follows the same rule
  assert.ok(!T._.shiftPlan(5).from.build);
  T.state.settings.shiftKeepWorked = false;
  assert.ok(T._.reskillPlan('balanced').from.build > 0);
});

test('v2.0.8 look-ahead (tw-db.info): holding "The sword master" (538), the 2 planks step 539 at Little Eagle wants are farmed before the trip and kept', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.itemDefs[2106000] = { item_id: 2106000, name: 'Wooden boards', image: 'https://cdn.example/images/items/yield/planks.png', sell_price: 5 };
    g.quests = [{ id: 538, title: 'The sword master (Save the saloon, part 2)', accepted: true, finishable: false, requirements: [req('The sword master', null)] }];
  });
  await T._.loadJobs();
  await T._.loadMap();
  await T._.loadQuests(true);
  const la = T._.lookAheadQuests();
  assert.deepEqual(la.map((x) => x.qid), [539, 540, 541], 'the next three steps, all at Little Eagle');
  assert.equal(la[0].place, 'Little Eagle');
  assert.equal(la[0].reqs.length, 1);
  assert.equal(T._.baseId(la[0].reqs[0].itemId), 2106, 'found by its picture (planks.png)');
  assert.equal(la[0].reqs[0].count, 2);
  assert.deepEqual(la[1].jobs, ['Tanning deer skin (4x)']);
  const need = T._.itemNeeds([], T._.orderedQuests()).find((e) => e.base === 2106);
  assert.ok(need && need.need === 2, 'gathered before the trip');
  assert.equal(T._.questReserve()[2106], 2, 'not sold meanwhile');
  assert.equal(T._.questsIdleNow([], g.Character.position), false, 'the far trip waits until they are gathered');
  T.state.settings.queueSlots = 1;
  await T.step();
  assert.deepEqual(queued(g), ['Picking cotton@15'], 'the cotton job (drops them) queued');
  assert.match(logText(T), /Look-ahead \(tw-db\.info\): after "The sword master \(Save the saloon, part 2\)" comes "The sword master \(Save the saloon, part 2\)" at Little Eagle: 2× Wooden boards gathered before the trip/);
  assert.match(logText(T), /there, after accepting: Tanning deer skin \(4x\)/);
});

test('v2.0.8 look-ahead: a step you already hold is not looked ahead; a saloon step ends it; switched off -> nothing; name fallback', async () => {
  const { T } = boot((g) => {
    g.itemDefs[2106000] = { item_id: 2106000, name: 'Planks' }; // no picture: found by its name
    g.quests = [
      { id: 538, title: 'The sword master (Save the saloon, part 2)', accepted: true, requirements: [req('The sword master', null)] },
      { id: 539, title: 'The sword master (Save the saloon, part 2)', accepted: true, requirements: [req('Planks 0/2', 'inventory_changed', 2106000, 2)] },
      { id: 22, title: 'Unforgiven (Unforgiven)', accepted: true, requirements: [req('Defeat Unforgiven', null)] },
    ];
  });
  await T._.loadJobs();
  await T._.loadQuests(true);
  assert.deepEqual(T._.lookAheadQuests().map((x) => x.qid), [540, 541], '539 is yours already; 542 is given in town');
  assert.equal(T._.laItem('planks'), 2106);
  T.state.settings.questLookAhead = false;
  assert.deepEqual(T._.lookAheadQuests(), []);
});

test('v2.0.9 duel session: jobs queued -> no new tasks and no duel until the queue is empty; then the duel set, then the duel; nothing else until it is fought', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.duelLevel = 20;
    g.Character.health = 440;
    g.Character.money = 50;
    g.opponents = [{ player_id: 3, player_name: 'Easy', duellevel: 12, town_name: 'Elsewhere', way_time: 120 }];
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.itemDefs[3003000] = { item_id: 3003000, name: 'Duel hat', type: 'head' };
    g.worn.head = 3001000;
    g.bag[3003000] = 1;
    g.bestSkillSet = [3003000];
    g.TaskQueue.queue = [Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9100, __twaf: true })]; // the bot's own job
  });
  globalThis.TaskDuel = function (pid) {
    return { type: 'duel', data: { player_id: pid } };
  };
  try {
    Object.assign(T.state.settings, { duelNpc: false, queueSlots: 4 });
    T.state.defaultWear = { head: 3001000 };
    await T._.loadJobs();
    await T._.loadMap();
    T.caches.bestXpPE = { at: Date.now(), v: 0.1 };
    await T.step();
    assert.match(logText(T), /Duel time: a duel against Easy\. No new tasks until the queue is done/);
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.type), ['job'], 'your job stays, nothing added, no duel yet');
    assert.equal(g.calls.filter((c) => c[0] === 'carry').length, 0, 'no clothes change while a job is queued');
    await T.step();
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.type), ['job'], 'still waiting');
    g.TaskQueue.queue = []; // the job is done
    await T.step();
    assert.deepEqual(g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]), [3003000], 'the duel set first');
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.type), ['duel'], 'then the duel');
    assert.equal(T.state.duelSess.phase, 'wait');
    await T.step();
    assert.deepEqual(g.TaskQueue.queue.map((t) => t.type), ['duel'], 'nothing else while it is queued');
    g.TaskQueue.queue = []; // fought
    await T.step();
    assert.equal(T.state.duelSess, null);
    assert.ok(g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]).indexOf(3001000) >= 0, 'normal clothes back');
    assert.ok(g.TaskQueue.queue.length > 0 && g.TaskQueue.queue.every((t) => t.type === 'job'), 'back to work');
  } finally {
    delete globalThis.TaskDuel;
  }
});

test('v2.0.9 duels on by default (balanced: 3 player, 10 NPC a day, bounties); old settings switched on once; the first 5 NPC duels only need the odds', async () => {
  const fresh = boot();
  const s0 = fresh.T.state.settings;
  assert.deepEqual([s0.duelPlayers, s0.duelNpc, s0.bountyHunt, s0.duelSession, s0.duelRisk, s0.duelPlayersPerDay, s0.duelNpcPerDay, s0.duelNpcMin], [true, true, true, true, 'balanced', 3, 10, 5]);
  const old = boot(null, { running: true, settingsVersion: 16, settings: { duelPlayers: false, duelNpc: false, duelRisk: 'off', duelPlayersPerDay: 0, duelNpcPerDay: 0 } });
  const s1 = old.T.state.settings;
  assert.deepEqual([s1.duelPlayers, s1.duelNpc, s1.duelRisk, s1.duelPlayersPerDay, s1.duelNpcPerDay], [true, true, 'balanced', 3, 10]);
  const later = boot(null, { running: true, settingsVersion: 17, settings: { duelNpc: false } });
  assert.equal(later.T.state.settings.duelNpc, false, 'switched off after 2.0.9: stays off');
  // jobs pay far more than an NPC duel: the first 5 still go (odds only), the 6th does not
  const { g, T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.health = 440;
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 1, npc_name: 'Drunk', npc_level: 5, arrival_delta: 0 }] } };
    g.duelResults = [1, 2, 3, 4, 5, 6, 7].map(() => ({ error: false, health: 440, experience: 20, data: { duelResult: 'You won' } }));
  });
  Object.assign(T.state.settings, { duelEnergyPct: 0 });
  T.caches.bestXpPE = { at: Date.now(), v: 999 };
  for (let i = 0; i < 7; i++) await T._.maybeDuelNpc({ session: true });
  assert.equal(g.calls.filter((c) => c[2] === 'duel_npc').length, 5);
});

test('v2.0.9 sleep: a full queue waits for a slot (no "did not add" loop); a refused sleep says why and waits 10 minutes', async () => {
  const { g, T } = boot((g) => {
    g.Character.health = 30; // 7 %
    g.TaskQueue.queue = [1, 2, 3, 4].map((i) => Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9200 + i }));
  });
  await T.step();
  assert.equal(g.TaskQueue.queue.filter((t) => /sleep/.test(t.type)).length, 0);
  assert.doesNotMatch(logText(T), /did not add the sleep task/);
  // refused: one line with the game's words, then 10 minutes of quiet
  g.TaskQueue.queue = [];
  const orig = g.TaskQueue.add;
  g.TaskQueue.add = () => {};
  T.caches.taskErr = { at: Date.now(), msg: 'You cannot sleep now.' };
  await T._.goSleep('HP is low', 80, 75);
  await T._.goSleep('HP is low', 80, 75);
  g.TaskQueue.add = orig;
  const lines = T.state.log.filter((l) => /did not add the sleep task/.test(l.m));
  assert.equal(lines.length, 1);
  assert.match(lines[0].m, /"You cannot sleep now\."\)\. Trying again in 10 minutes/);
});

test('v2.1.0 quest fights to win go in the duel session (duel set on, queue empty); a loss the quest wants is fought in normal clothes', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.health = 440;
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.duelData = { npcs: { arrival_delay: 0, npcs: [{ duelnpc_id: 5, npc_name: 'Henchman', npc_level: 20, arrival_delta: 0 }] } };
    g.duelResults = [{ error: false, health: 400, data: { duelResult: 'You won' } }];
    g.quests = [{ id: 71, title: '3 henchmen (Unforgiven)', accepted: true, requirements: [req('Defeat Henchman', null)] }];
    g.itemDefs[3001000] = { item_id: 3001000, name: 'Old hat', type: 'head' };
    g.itemDefs[3003000] = { item_id: 3003000, name: 'Duel hat', type: 'head' };
    g.worn.head = 3001000;
    g.bag[3003000] = 1;
    g.bestSkillSet = [3003000];
  });
  Object.assign(T.state.settings, { duelNpc: false, duelPlayers: false });
  T.state.defaultWear = { head: 3001000 };
  await T._.loadQuests(true);
  assert.equal(await T._.questFights(), false, 'not outside a session');
  await T._.duelStep([]);
  assert.match(logText(T), /Duel time: quest fights/);
  const carries = g.calls.filter((c) => c[0] === 'carry').map((c) => c[1]);
  const fight = g.calls.findIndex((c) => c[2] === 'duel_npc');
  assert.ok(fight > 0 && carries[0] === 3003000, 'duel hat on first');
  assert.ok(g.calls.findIndex((c) => c[0] === 'carry' && c[1] === 3003000) < fight, '... before the fight');
  assert.match(logText(T), /Quest fight for "3 henchmen \(Unforgiven\)": beat Henchman\./);
  assert.match(logText(T), /Duel session done: 1 quest fight/);
  assert.equal(carries[carries.length - 1], 3001000, 'normal hat back');
});

test('v2.1.0 far quests: the walk uses the giver key from the location reply, not the minimap number', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
    g.Character.money = 50;
  });
  await T._.loadJobs();
  T.state.locInfo = { 2: { at: Date.now(), x: 1500, y: 1300, name: 'Little Eagle', ekey: 'tiny_eagle', quests: [] } };
  assert.equal(T._.walkKey('2'), 'tiny_eagle');
  assert.equal(T._.walkKey('9'), '9', 'no key known: the number');
  T.state.settings.workOnTheWay = false;
  Object.assign(T.state.settings, { duelSession: false });
  T.state.trip = { key: '2', x: 1500, y: 1300, name: 'The sword master (quest location 2)', when: 'now', bank: false, phase: 'go', walks: 0, at: Date.now() };
  assert.equal(await T._.tripStep([]), true);
  const w = g.TaskQueue.queue.find((t) => t.type === 'walk');
  assert.equal(w.post.unitId, 'tiny_eagle');
  assert.equal(w.post.type, 'questgiver');
  const p = T._.findPlace('Little Eagle');
  assert.equal(p.key, 'tiny_eagle');
});

test('v2.1.0 shaman: the bot clears its own waiting tasks (yours stay, the running one finishes); one big reskill by default; settings check', async () => {
  const { g, T } = boot((g) => {
    g.skills = SHAMAN_SKILLS();
    g.Character.money = 1000;
    g.TaskQueue.queue = [
      Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9301, __twaf: true, data: Object.assign(g.TaskJob(7, 1020, 1000, 600).data || {}, { date_start: Math.floor(Date.now() / 1000) - 60 }) }),
      Object.assign(g.TaskJob(7, 1020, 1000, 600), { queueId: 9302, __twaf: true }),
      Object.assign(g.TaskJob(1, 1050, 1000, 600), { queueId: 9303 }),
    ];
  });
  T._.setDuelRisk('balanced');
  await T._.loadJobs();
  T.state.shamanTpl = LEARNED_TPL();
  await T._.loadSkillOverview(true);
  T._.queueShift(T._.shiftPlan(2), 'you'); // v2.5.1: a shift you asked for (the bot's own never clears tasks)
  T.caches.shiftWait = 0;
  await T._.maybeShift();
  const cancel = g.calls.find((c) => c[1] === 'task' && c[2] === 'cancel');
  assert.ok(cancel, 'cancel sent');
  assert.deepEqual(Object.values(cancel[3].tasks).map((t) => t.queueId), [9302], 'only the waiting one of the bot');
  assert.match(logText(T), /Cleared 1 waiting task of the bot for the shaman/);
  assert.equal(T._.reskillChunk(), 9999, 'one big reskill: all at once');
  Object.assign(T.state.settings, { stuckReloadMin: 3, energyFirst: false, wakeEnergyPct: 95 });
  const fixes = T._.reasonSettings();
  assert.equal(T.state.settings.stuckReloadMin, 10);
  assert.equal(T.state.settings.energyFirst, true);
  assert.equal(T.state.settings.wakeEnergyPct, 80);
  assert.ok(fixes.length >= 3);
  assert.match(logText(T), /Settings check: stuckReloadMin: 3 → 10/);
});

test('v2.1.0 restructure assumes no gear bonus: a key job kept doable on your own points, not on what your clothes add', async () => {
  const { T } = boot();
  T.caches.skillOv = { at: Date.now(), attrs: {}, skills: {}, bonus: { build: 10 } };
  const x = { j: { lp: 25 }, w: { build: 2, punch: 1 } };
  assert.equal(T._.lpNoBonus(x), 5, '25 labor points, 20 of them from clothes');
});


test('v2.1.2 "trying to get unknown quest employer id": that location is not asked again for a week; the place giver key is used instead', async () => {
  const { g, T } = boot((g) => {
    g.Character.energy = 150;
  });
  await T._.loadJobs();
  await T._.loadMap();
  T.caches.map.questLocs = { 2: [[1500, 1300]] };
  const orig = globalThis.Ajax.remoteCall;
  let asked = 0;
  globalThis.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'quest_employer') {
      asked++;
      return cb({ error: true, msg: 'trying to get unknown quest employer id' });
    }
    return orig.apply(this, arguments);
  };
  try {
    await T._.identifyLocations();
    assert.equal(asked, 1);
    assert.ok(T.state.locInfo[2].bad);
    assert.match(logText(T), /Quest location 2: the game does not know it as a quest giver/);
    T.caches.locWait = 0;
    await T._.identifyLocations();
    assert.equal(asked, 1, 'not asked again');
    assert.equal(T._.walkKey('2', 'The sword master (quest location 2)'), 'tiny_eagle');
    assert.equal(T._.placeGiver("Chivington's farm"), 'chivington');
    // a giver key the game doesn't know is not asked again on arrival either
    await T._.atGiver({ key: '8', x: 1, y: 1, name: 'Master Field Cook' }, true);
    T.state.atGiverDone = {};
    await T._.atGiver({ key: '8', x: 1, y: 1, name: 'Master Field Cook' }, true);
    assert.equal(asked, 2);
  } finally {
    globalThis.Ajax.remoteCall = orig;
  }
});

// ---------------------------------------------------------------- v2.1.3: dropped tasks, wake to fill the queue,
// repeatable quests off, quests that can't be finished, same-series items, places, quieter log
test('v2.1.3 a task the game drops right after queueing is not a run: no counting, the job waits 30 min; a kept task counts', async () => {
  const { g, T } = boot((g) => (g.Character.energy = 150));
  await T._.loadJobs();
  T.state.settings.dropCheckMs = 30;
  T.state.reqRuns = { 'q1:7': { p: 0, n: 0, stuckAt: 0 } };
  const add0 = g.TaskQueue.add.bind(g.TaskQueue);
  g.TaskQueue.add = (t) => {
    add0(t);
    setTimeout(() => g.TaskQueue.queue.pop(), 5); // shown, then dropped by the game
  };
  const p = { kind: 'job', jobId: 7, x: 1020, y: 1000, duration: 600, cost: 5, reqKey: 'q1:7', why: 'Tending cotton 10m' };
  assert.equal(await T._.addJob(p), false);
  assert.equal(T.state.reqRuns['q1:7'].n, 0, 'not counted as a run');
  assert.ok(T.state.blacklist[7] > Date.now() + 25 * 60000, 'that job waits 30 min');
  assert.match(logText(T), /The game dropped Tending cotton right after it was queued \(no reason given\): not counted as a run/);
  // the game keeps it: counted as before
  g.TaskQueue.add = add0;
  delete T.state.blacklist[7];
  assert.equal(await T._.addJob(p), true);
  assert.equal(T.state.reqRuns['q1:7'].n, 1);
  assert.equal(g.TaskQueue.queue.length, 1);
});

test('v2.1.3 asleep with quest work waiting: up once the energy fills the queue (or finishes the step), not for one run', async () => {
  const { T } = boot((g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.quests = [{ id: 51, title: 'Long watch', accepted: true, requirements: [req('Guarding the fort (0 minutes / 3 hours)', 'task-finish-job', 5, 1)] }];
  });
  Object.assign(T.state.settings, { smartWake: true, questPriority: true, questWakeEnergy: 20, queueSlots: 4 });
  await T._.loadJobs();
  await T._.loadMap();
  await T._.loadQuests(true);
  const r = T._.planQuests([], { x: HOME.x, y: HOME.y });
  assert.equal(r.plan.cost, 12, 'one hour runs');
  assert.equal(r.plan.energyNeed, 36, 'three of them');
  const w = T._.wakeTarget({ type: 'sleep' });
  assert.equal(w.e, Math.ceil((100 * 36) / 150), 'up at 36 energy (the whole step), not at 20');
});

test('v2.1.3 repeatable quests are off: not worked on (finished ones still turned in); the switch brings them back', async () => {
  const { T } = boot((g) => {
    g.quests = [
      { id: 61, title: 'Escort (Repeatable quests)', accepted: true, requirements: [req('Guarding the fort (0 minutes / 30 minutes)', 'task-finish-job', 5, 1)] },
      { id: 62, title: 'Wily coyotes (Repeatable quests)', accepted: true, finishable: true, requirements: [] },
      { id: 63, title: 'Berries for Maya', accepted: true, requirements: [req('Berries 0/3', 'inventory_changed', 2101000, 3)] },
    ];
  });
  await T._.loadJobs();
  await T._.loadQuests(true);
  assert.equal(T.state.settings.workRepeatable, false);
  assert.deepEqual(T._.orderedQuests().map((q) => q.id), [62, 63], 'the unfinished repeatable one waits; the finished one is still turned in');
  T.state.settings.workRepeatable = true;
  assert.deepEqual(T._.orderedQuests().map((q) => q.id), [61, 62, 63]);
});

test('v2.1.3 quests that can\'t be finished count little; an item no job gives comes from the same-series quest, which goes first', async () => {
  const { T } = boot((g) => {
    g.quests = [
      { id: 71, title: 'Grandma in the North (The Last Frontier)', accepted: true, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1), req('Berries 0/2', 'inventory_changed', 2101000, 2)] },
      { id: 72, title: 'The coats (The Last Frontier)', accepted: true, requirements: [req('Sugar 0/2', 'inventory_changed', 2102000, 2)] },
      { id: 73, title: 'A flag for the town (Lonely)', accepted: true, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1), req('Berries 0/1', 'inventory_changed', 2101000, 1)] },
      { id: 74, title: 'To the weapons (Fort battle)', accepted: true, requirements: [req('Fort battle completed: 0/1', null)] },
      { id: 75, title: 'Meeting with the Chief (New worlds)', accepted: true, requirements: [req("Go to Waupee's Indian village", null)] },
    ];
  });
  await T._.loadJobs();
  await T._.loadMap();
  await T._.loadQuests(true);
  const r = T._.planQuests([], { x: 1000, y: 1000 });
  const b = r.blocked;
  assert.ok(!b.has(71), 'Grandma: the flag comes from "The coats" (same series)');
  assert.ok(b.feeds.has(72), '"The coats" goes first');
  assert.match(b.get(73), /no way to get Union flag/);
  assert.match(b.get(74), /needs you: Fort battle completed/);
  assert.match(b.get(75), /nobody knows where Waupee's Indian village is/);
  const log = logText(T);
  assert.match(log, /No job drops Union flag .*comes from "The coats \(The Last Frontier\)" \(same series\), so that quest goes first/);
  assert.match(log, /Quest "A flag for the town \(Lonely\)" can't be finished now \(no way to get Union flag/);
  // Berries help Grandma (finishable) and the Lonely quest (blocked): Grandma's share counts fully, Lonely's at 0.15
  const berries = r.cands.find((c) => /Berries/.test(c.why));
  const sugar = r.cands.find((c) => /Sugar/.test(c.why));
  assert.ok(berries && sugar, r.cands.map((c) => c.why).join(' | '));
  assert.ok(sugar.value > 1.5, '"The coats" (feeds another quest) counts 1.5×: ' + sugar.value);
});

test('v2.1.3 places: learned the moment a "Go to" step ticks, picked by you on the Status tab, from the step\'s own link; the walk is a trip', async () => {
  const { g, T } = boot((g) => {
    g.questLocs = { 2: [[2800, 1000]], 14: [[1900, 1000]] };
    g.quests = [{ id: 81, title: 'Meeting with the Chief (New worlds)', accepted: true, requirements: [req("Go to Waupee's Indian village", null)] }];
  });
  await T._.loadJobs();
  await T._.loadMap();
  await T._.loadQuests(true);
  assert.deepEqual(T._.unknownPlaces().map((u) => u.name), ["Waupee's Indian village"]);
  // you pick quest location 14 once
  assert.ok(T._.setPlace("Waupee's Indian village", '14'));
  const pl = T.state.places["waupee's indian village"];
  assert.deepEqual([pl.x, pl.y, pl.loc, pl.key], [1900, 1000, '14', 'grandpa'], 'walks with the grandfather\'s giver key');
  assert.equal(T._.unknownPlaces().length, 0);
  const r = T._.planQuests([], { x: 1000, y: 1000 });
  const go = r.cands.find((c) => c.kind === 'goto');
  assert.ok(go && go.loc === '14', JSON.stringify(go && go.why));
  assert.match(go.why, /walk to Waupee's Indian village \(the spot you picked\)/);
  assert.equal(await T._.walkFor(go), true);
  assert.deepEqual([T.state.trip.key, T.state.trip.ekey, T.state.trip.x, T.state.trip.phase], ['14', 'grandpa', 1900, 'go']);
  // the step's own link: a minimap location number
  const fromJs = T._.placeFromStep('Ghost town', { walkId: '2' });
  assert.deepEqual([fromJs.x, fromJs.y, fromJs.loc], [2800, 1000, '2']);
  // learned: "Go to Ghost town" ticks while you stand at 2800,1000
  const prev = { list: [{ id: 90, reqs: [{ info: 'Go to Ghost town', solved: false }] }] };
  const cur = { list: [{ id: 90, reqs: [{ info: 'Go to Ghost town', solved: true }] }] };
  g.Character.position = { x: 2800, y: 1000 };
  T._.learnPlaces(prev, cur);
  const gt = T._.findPlace('Ghost town');
  assert.deepEqual([gt.x, gt.y, gt.loc], [2800, 1000, '2']);
  assert.match(logText(T), /Learned where Ghost town is \(2800,1000\)/);
});

test('v2.1.3 the planner\'s "no job drops X" lines are said once in 6 hours, also across page reloads', async () => {
  const setup = (g) => (g.quests = [{ id: 91, title: 'A flag (Lonely)', accepted: true, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1)] }]);
  const a = boot(setup);
  await a.T._.loadJobs();
  await a.T._.loadQuests(true);
  a.T._.planQuests([], { x: 1000, y: 1000 });
  assert.match(logText(a.T), /No job you can do drops Union flag/);
  const saved = JSON.parse(JSON.stringify(a.T.state));
  const b = boot(setup, saved); // a page reload
  await b.T._.loadJobs();
  await b.T._.loadQuests(true);
  const n0 = b.T.state.log.length;
  b.T._.planQuests([], { x: 1000, y: 1000 });
  assert.ok(!b.T.state.log.slice(n0).some((l) => /No job you can do drops Union flag/.test(l.m)), 'not said again after the reload');
});

// ---------------------------------------------------------------- v2.1.4: compound durations, same-series loops,
// waiting pickups, crafting when quests wait, job items open quests, commands, money limits
test('v2.1.4 quest step durations with several units ("1 hour 4 minutes 45 seconds / 3 hours")', () => {
  const { T } = boot();
  assert.deepEqual(T._.parseStep('Putting up posters (1 hour 4 minutes 45 seconds / 3 hours)'), { kind: 'time', done: 3885, total: 10800 });
  assert.deepEqual(T._.parseStep('Guarding the fort (11 minutes / 30 minutes)'), { kind: 'time', done: 660, total: 1800 });
  assert.deepEqual(T._.parseStep('Serving in the army (3 hours)'), { kind: 'time', done: 0, total: 10800 });
  assert.deepEqual(T._.parseStep('Cowboy (1/4)'), { kind: 'count', done: 1, total: 4 });
});

test('v2.1.4 same series: two quests pointing at each other both wait; an item on the market is a market item', async () => {
  const { T } = boot((g) => {
    g.quests = [
      { id: 71, title: 'Grandma in the North (The Last Frontier)', accepted: true, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1)] },
      { id: 72, title: 'The coats (The Last Frontier)', accepted: true, requirements: [req('Black headband 0/1', 'inventory_changed', 2105000, 1)] },
    ];
  });
  await T._.loadJobs();
  await T._.loadQuests(true);
  let b = T._.planQuests([], { x: 1000, y: 1000 }).blocked;
  assert.match(b.get(71) || '', /no way to get its item/);
  assert.match(b.get(72) || '', /no way to get its item/);
  assert.ok(!b.feeds.size);
  // only one points across, and its item is listed on a market (over the limit): the other one is a market item
  T.state.wanted = { 2105: { base: 2105, name: 'Black headband', market: { unit: 20000, buyNow: 20000, count: 1 }, offers: 6, quests: ['The coats'] } };
  assert.ok(T._.onMarketItem(2105));
  b = T._.planQuests([], { x: 1000, y: 1000 }).blocked;
  assert.match(b.get(72) || '', /no way to get Black headband/);
  assert.match(b.get(71) || '', /waits for "The coats \(The Last Frontier\)" \(same series\)/, 'Grandma waits for "The coats", which waits for its item');
});

test('v2.1.4 a bought item waiting at another market counts as had: not bought twice', async () => {
  const { T } = boot((g) => (g.quests = [{ id: 81, title: 'The salt in the soup', accepted: true, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1)] }]));
  await T._.loadJobs();
  await T._.loadQuests(true);
  assert.deepEqual(T._.questBuyList().map((e) => e.base), [2104]);
  T.state.pickups = [{ town: { id: 9, name: 'Other Town', x: 1, y: 1 }, name: '1× Union flag', at: Date.now(), base: 2104, count: 1 }];
  assert.deepEqual(T._.questBuyList(), [], 'on its way: nothing to buy');
});

test('v2.1.4 stops that only help quests that cannot be finished make way; quests all waiting: crafting materials before the XP grind', async () => {
  const { T } = boot((g) => {
    g.Character.energy = 150;
    g.quests = [{ id: 91, title: 'A flag and berries (Lonely)', accepted: true, requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1), req('Berries 0/3', 'inventory_changed', 2101000, 3)] }];
  });
  Object.assign(T.state.settings, { xpBackup: true, craftWhenIdle: true, autoCraft: true, farmMaterials: false });
  T.state.chain = [{ id: 'q', type: 'quests' }];
  T.state.materials = [{ id: 2102000, count: 5 }]; // stock list: Sugar
  await T._.loadJobs();
  await T._.loadMap();
  await T._.loadQuests(true);
  const r = T._.planQuests([], { x: 1000, y: 1000 });
  assert.equal(r.plan, null, 'berries would only help a quest that cannot be finished');
  assert.ok(r.blockedOnly >= 1);
  const p = T._.planNextStop([], { x: 1000, y: 1000 });
  assert.match(p.why, /quests all waiting, crafting: materials Sugar/);
  T.state.settings.craftWhenIdle = false;
  const p2 = T._.planNextStop([], { x: 1000, y: 1000 });
  assert.match(p2.why || '', /backup/, 'without it: the XP grind');
});

test('v2.1.4 a job item that adds enough labor points keeps a quest open (it is used when the job comes up)', async () => {
  const { g, T } = boot((g) => {
    g.bagList = true;
    g.jsp = { 5: 0 }; // Guarding the fort: a few labor points short
    g.quests = [{ id: 1302, title: 'Bravery', accepted: true, requirements: [req('Fort duty (0 minutes / 30 minutes)', 'task-finish-job', 5, 1800)] }];
  });
  await T._.loadJobs(true);
  await T._.loadQuests(true);
  let b = T._.planQuests([], { x: 1000, y: 1000 }).blocked;
  assert.match(b.get(1302) || '', /not enough labor points for Guarding the fort/);
  g.itemDefs[3803000] = { item_id: 3803000, name: 'Strengthening Fancy jewelry', type: 'yield', usetype: 'use', usebonus: ['+50 labor points towards Work as a travelling merchant', '+50 labor points towards Guarding the fort', '+40 labor points towards Trading'], description: 'Uses: 5' };
  g.bag[3803000] = 1;
  assert.equal(T._.boostFor(T.caches.jobs.byId[5], 6).name, 'Strengthening Fancy jewelry');
  b = T._.planQuests([], { x: 1000, y: 1000 }).blocked;
  assert.ok(!b.has(1302), 'the jewelry opens it');
});

test('v2.1.4 commands (the command box): help, status, set (money only down), skip, place, reskill needs a number; all logged', async () => {
  const { g, T } = boot((g) => {
    g.questLocs = { 22: [[2800, 1000]] };
    g.quests = [{ id: 95, title: 'The town drenched in fog (The ghost town)', accepted: true, requirements: [req('Go to Ghost town', null)] }];
  });
  await T._.loadJobs();
  await T._.loadMap();
  await T._.loadQuests(true);
  assert.match(await T.cmd('help'), /reskill <dollars>/);
  assert.match(await T.cmd('status'), /TW AutoFarm \d+\.\d+\.\d+.*level 17/);
  assert.match(await T.cmd('set duelrisk safe'), /Set duelrisk = safe/);
  assert.equal(T.state.settings.duelRisk, 'safe');
  assert.match(await T.cmd('set duelrisk crazy'), /can be: off, safe, balanced, bold, hunt/);
  T.state.settings.marketBuyMax = 1000;
  assert.match(await T.cmd('set buymax 5000'), /can only go down here/);
  assert.equal(T.state.settings.marketBuyMax, 1000);
  assert.match(await T.cmd('set buymax 400'), /Set buymax = 400/);
  assert.equal(T.state.settings.marketBuyMax, 400);
  assert.match(await T.cmd('set repeatable on'), /Set repeatable/);
  assert.ok(T.state.settings.workRepeatable && T.state.settings.acquireRepeatable);
  assert.match(await T.cmd('places'), /Ghost town[\s\S]*22: quest location 22 \(2800,1000\)/);
  assert.match(await T.cmd('place Ghost town = 22'), /Ghost town is now minimap spot 22/);
  assert.equal(T.state.places['ghost town'].x, 2800);
  assert.match(await T.cmd('skip ghost'), /Left out: The town drenched in fog/);
  assert.ok(T.state.excludedQuests[95]);
  assert.match(await T.cmd('reskill lots'), /Use: reskill <dollars>/);
  assert.match(await T.cmd('fly'), /Unknown command/);
  assert.match(logText(T), /Command: set duelrisk safe/);
  assert.doesNotMatch(logText(T), /Command: status/, 'reading commands are not logged');
});

test('v2.1.4 migration: money limits come down (quest items only bought up to $1,000, $2,500 a day); stale run counters go', async () => {
  const { T } = boot(null, { running: true, settingsVersion: 19, settings: { marketBuyMax: 30000, marketDayMax: 10000, craftWhenIdle: false }, reqRuns: { '1:5': { p: 0, n: 9, stuckAt: Date.now() } }, unknownTries: { 2104: { n: 12, last: Date.now() } } });
  const s = T.state.settings;
  assert.equal(s.marketBuyMax, 1000);
  assert.equal(s.marketDayMax, 2500);
  assert.equal(s.craftWhenIdle, true);
  assert.deepEqual(T.state.reqRuns, {});
  assert.deepEqual(T.state.unknownTries, {});
  const low = boot(null, { running: true, settingsVersion: 19, settings: { marketBuyMax: 300, marketDayMax: 1000 } });
  assert.equal(low.T.state.settings.marketBuyMax, 300, 'lower limits stay');
});

// ---------------------------------------------------------------- v2.1.5: item ids either way, duel weapon, level profiles
test('v2.1.5 the same item reported as a short or a long id: worn is worn (no false "would not go on", quest clothes stay on)', async () => {
  const { g, T } = boot((g) => {
    g.itemDefs[9000] = { item_id: 9000, name: 'Lamb bell', type: 'neck' };
    g.quests = [{ id: 5, title: 'Ring the bell', accepted: true, requirements: [req('Equip Lamb bell 1/1', 'wear_changed', 9000, 1, true)] }];
  });
  await T._.loadQuests(true);
  g.worn.neck = 9; // the game reports the short id
  assert.ok(T._.sameItem(9, 9000) && T._.sameItem(2105000, 2105) && !T._.sameItem(9, 10));
  assert.equal(T._.slotFree('neck'), false, 'the quest\'s Lamb bell stays on, whichever id the game reports');
});

test('v2.1.5 level profiles: a new install picks by level; auto moves to 40+ at level 40; older installs keep their settings', async () => {
  const a = boot((g) => (g.Character.level = 23));
  Object.assign(a.T.state, { fresh: true, profile: '' });
  a.T._.profileTick();
  assert.equal(a.T.state.profile, 'starter');
  assert.equal(a.T.state.settings.duelPlayers, false);
  assert.equal(a.T.state.settings.craftWhenIdle, false, 'under 40: the XP grind first when quests wait');
  assert.match(logText(a.T), /Profile "under level 40" \(new install, level 23\)/);
  a.g.Character.level = 40;
  a.T._.profileTick();
  assert.equal(a.T.state.profile, 'veteran');
  assert.equal(a.T.state.settings.craftWhenIdle, true);
  assert.equal(a.T.state.settings.duelPlayers, true);
  assert.match(logText(a.T), /Profile "level 40 and up" \(you reached level 40\)/);
  // picked by hand: no automatic move
  const b = boot((g) => (g.Character.level = 41));
  Object.assign(b.T.state, { fresh: true, profile: '' });
  b.T.state.settings.levelProfile = 'starter';
  b.T._.profileTick();
  assert.equal(b.T.state.profile, 'starter', 'your pick wins over the level');
  // saved before profiles: nothing changes
  const c = boot(null, { running: true, settingsVersion: 20, settings: { duelPlayers: true, craftWhenIdle: false } });
  c.T._.profileTick();
  assert.equal(c.T.state.profile, 'kept');
  assert.equal(c.T.state.settings.craftWhenIdle, false);
});

// ---------------------------------------------------------------- helper edition (branch "helper")
const helperGame = (extra) => (g) => {
  g.bagList = true;
  g.Character.position = { x: HOME.x, y: HOME.y };
  g.itemDefs[2120000] = { item_id: 2120000, name: 'Feather', type: 'yield', usetype: 'none', price: 10, sell_price: 4 };
  g.itemDefs[2122000] = { item_id: 2122000, name: 'Corn', type: 'yield', usetype: 'none', price: 8, sell_price: 3 };
  g.bag[2120000] = 13;
  g.bag[2122000] = 2;
  const at = { auction_ends_in: 999, market_town_x: HOME.x, market_town_y: HOME.y, direction: 'BUY' };
  g.marketBuy = [
    Object.assign({ market_offer_id: 7, item_id: 2120000, item_count: 10, max_price: 90, seller_player_id: 777 }, at), // the main's
    Object.assign({ market_offer_id: 8, item_id: 2120000, item_count: 5, max_price: 200, seller_player_id: 555 }, at), // someone else's
    Object.assign({ market_offer_id: 9, item_id: 2122000, item_count: 5, max_price: 30, seller_player_id: 777 }, at), // the main's, not enough in the bag
    Object.assign({ market_offer_id: 10, item_id: 2120000, item_count: 1, max_price: 9, seller_player_id: 777 }, at, { market_town_x: 9999, market_town_y: 9999, market_town_name: 'Far town' }), // another town
  ];
  if (extra) extra(g);
};

test('helper edition: the helper fills only the main character\'s orders at the home market, and farms the rest', async () => {
  const { g, T } = boot(helperGame());
  Object.assign(T.state.settings, { helperRole: 'helper', mainName: 'MainChar', mainId: 777, helperName: '' });
  assert.equal(T._.isHelperChar(), true);
  await T._.helperSide();
  const bids = g.calls.filter((c) => c[2] === 'bid');
  assert.deepEqual(bids.map((c) => [c[3].market_offer_id, c[3].direction, c[3].bid]), [[7, 'BUY', 90]], 'only the main\'s Feather order (not the $200 one, not the other town)');
  assert.ok(g.calls.some((c) => c[2] === 'fetch_all'), 'the money it paid is picked up');
  assert.match(logText(T), /Delivered 10× Feather to MainChar \(its buy order, \$90\)/);
  assert.deepEqual(T.state.materials.map((m) => [m.id, m.count]), [[2122, 5]], 'the Corn it ordered is farmed; the delivered Feathers are off the list');
  // the order is gone: the next read takes the Corn off the stock list too
  g.marketBuy = [];
  T.state.mainOrders = {};
  T.state.settings.deliverOrders = true;
  await T._.deliverToMain().then(() => {}); // within 10 minutes: not read again
  assert.equal(T.state.materials.length, 1);
});

test('helper edition: its own quests keep what they need; nothing without the main\'s id or the helper role', async () => {
  const a = boot(helperGame((g) => (g.quests = [{ id: 1, title: 'Pillow (Bedtime)', accepted: true, finishable: false, requirements: [req('Feather 0/4', 'inventory_changed', 2120000, 4)] }])));
  Object.assign(a.T.state.settings, { helperRole: 'helper', mainName: 'MainChar', mainId: 777 });
  await a.T._.loadQuests(true);
  await a.T._.helperSide();
  assert.equal(a.g.calls.filter((c) => c[2] === 'bid').length, 0, '13 Feathers − 4 for its own quest = 9, the order wants 10');
  const b = boot(helperGame());
  Object.assign(b.T.state.settings, { helperRole: 'helper', mainName: 'MainChar', mainId: 0 });
  await b.T._.helperSide();
  assert.equal(b.g.calls.filter((c) => c[2] === 'bid').length, 0, 'no id: no orders recognised');
  const c = boot(helperGame());
  Object.assign(c.T.state.settings, { helperRole: 'main', mainId: 777, helperName: 'HelperChar' });
  assert.equal(c.T._.isHelperChar(), false);
  await c.T._.helperSide();
  assert.equal(c.g.calls.filter((x) => x[2] === 'bid').length, 0, 'the main character never delivers');
});

test('helper edition: bank money above the floor goes to the main character, only when ticked; refusals wait', async () => {
  const transferGame = (reply) => (g) => {
    g.Character.position = { x: HOME.x, y: HOME.y };
    g.Character.deposit = 1000;
    const orig = g.Ajax.remoteCall;
    g.Ajax.remoteCall = function (win, action, params, cb) {
      if (win === 'building_bank' && action === 'transfer') {
        g.calls.push(['call', win, action, params]);
        return cb(reply(params));
      }
      return orig.apply(this, arguments);
    };
  };
  // off by default
  const off = boot(transferGame(() => ({ error: false })));
  Object.assign(off.T.state.settings, { helperRole: 'helper', mainName: 'MainChar', mainId: 777 });
  assert.equal(off.T.state.settings.sendBank, false);
  await off.T._.sendToMain({ id: 55 });
  assert.equal(off.g.calls.filter((c) => c[2] === 'transfer').length, 0);
  // on: $1,000 banked, keep $300 → $700 goes, the fee is learned
  const on = boot(transferGame(() => ({ success: true, fee: 35, deposit: 265 })));
  Object.assign(on.T.state.settings, { helperRole: 'helper', mainName: 'MainChar', sendBank: true, sendKeep: 300, sendMin: 200 });
  await on.T._.sendToMain({ id: 55 });
  const t = on.g.calls.filter((c) => c[2] === 'transfer');
  assert.equal(t.length, 1);
  assert.deepEqual([t[0][3].player, t[0][3].dollar, t[0][3].town_id, t[0][3].agree], ['MainChar', 700, 55, true]);
  assert.equal(on.T.state.mainSent, 700);
  assert.equal(on.T.state.sendFeeRate, 0.05);
  assert.equal(on.g.Character.deposit, 265);
  assert.match(logText(on.T), /Sent \$700 from the bank to MainChar \(fee \$35\)/);
  // below the floor: nothing
  const low = boot(transferGame(() => ({ success: true })));
  Object.assign(low.T.state.settings, { helperRole: 'helper', mainName: 'MainChar', sendBank: true, sendKeep: 300, sendMin: 200 });
  low.g.Character.deposit = 450;
  await low.T._.sendToMain({ id: 55 });
  assert.equal(low.g.calls.filter((c) => c[2] === 'transfer').length, 0, '$150 over the floor is under the $200 minimum');
  // refused for the fee: both agree forms tried, a higher fee assumed, a retry in 15 minutes
  const no = boot(transferGame(() => ({ error: true, msg: 'You do not have enough money' })));
  Object.assign(no.T.state.settings, { helperRole: 'helper', mainName: 'MainChar', sendBank: true, sendKeep: 300, sendMin: 200 });
  await no.T._.sendToMain({ id: 55 });
  assert.deepEqual(no.g.calls.filter((c) => c[2] === 'transfer').map((c) => c[3].agree), [true, 1]);
  assert.equal(no.T.state.sendFeeRate, 0.1);
  assert.ok(no.T.state.sendNext > Date.now() + 14 * 60000 && no.T.state.sendNext < Date.now() + 16 * 60000);
  assert.match(logText(no.T), /Bank transfer to MainChar refused: You do not have enough money/);
});

// ---------------------------------------------------------------- telegram edition (branch "telegram")
const tgGame = (cfg) => (g) => {
  g.bagList = true;
  g.Character.position = { x: HOME.x, y: HOME.y };
  g.Character.name = cfg.name || 'HelperChar';
  g.tg = { list: cfg.list || [], threads: cfg.threads || {}, sent: [], replies: [] };
  if (cfg.extra) cfg.extra(g);
  const orig = g.Ajax.remoteCall;
  g.Ajax.remoteCall = function (win, action, params, cb) {
    if (win === 'messages') {
      g.calls.push(['call', win, action, params]);
      if (action === 'get_messages') return cb({ page: 1, count: 1, messages: g.tg.list });
      if (action === 'get_message') return cb({ subject: (g.tg.list.find((m) => m.message_id === params.tid) || {}).subject, page: 0, pages: 1, posts: g.tg.threads[params.tid] || [] });
      if (action === 'reply') return g.tg.replies.push(params), cb([true, 'ok']);
      if (action === 'send') return g.tg.sent.push(params), cb([true, 'ok', ['ok', params.to]]);
    }
    return orig.apply(this, arguments);
  };
};
const tgPost = (name, pid, date, text) => ({ name, player_id: pid, post_date: date, text });

test('telegram edition: a helper runs only the main\'s new commands, answers in the thread, changes things only when allowed', async () => {
  const { g, T } = boot(tgGame({
    list: [{ message_id: 1, subject: 'AF: status', last_post_date: 'd1', own_status: 3 }, { message_id: 2, subject: 'Hello there', last_post_date: 'd2', own_status: 3 }],
    threads: { 1: [tgPost('MainChar', 777, 'p1', 'status')], 2: [tgPost('MainChar', 777, 'p2', 'status')] },
  }));
  Object.assign(T.state.settings, { helperRole: 'helper', mainName: 'MainChar', mainId: 777, tgOn: true, tgActions: false, farmMode: 'quests' });
  await T._.tgTick(true);
  assert.equal(g.tg.replies.length, 0, 'commands already in the inbox when it was switched on are not run');
  assert.match(logText(T), /Telegram commands on/);
  // a new command telegram from the main, one from a stranger, and one without "AF"
  g.tg.list.push({ message_id: 4, subject: 'AF: status', last_post_date: 'd4', own_status: 3 }, { message_id: 5, subject: 'AF: stop', last_post_date: 'd5', own_status: 3 }, { message_id: 6, subject: 'Lunch?', last_post_date: 'd6', own_status: 3 });
  g.tg.threads[4] = [tgPost('MainChar', 777, 'p4', 'status<br>set farmmode xp')];
  g.tg.threads[5] = [tgPost('Stranger', 555, 'p5', 'stop')];
  g.tg.threads[6] = [tgPost('MainChar', 777, 'p6', 'stop')];
  await T._.tgTick(true);
  assert.equal(g.tg.replies.length, 1, 'only the main\'s AF telegram is answered');
  assert.equal(g.tg.replies[0].message_id, 4);
  assert.match(g.tg.replies[0].text, /^HelperChar \([\d.]+ telegram\):/);
  assert.match(g.tg.replies[0].text, /> status\nTW AutoFarm/);
  assert.match(g.tg.replies[0].text, /> set farmmode xp\nNot done: this character takes only status/);
  assert.equal(T.state.settings.farmMode, 'quests');
  assert.equal(T.state.running, true, 'the stranger\'s "stop" did nothing');
  // nothing new: no second answer
  await T._.tgTick(true);
  assert.equal(g.tg.replies.length, 1);
  // allowed now: a new post in the same thread is run
  T.state.settings.tgActions = true;
  g.tg.list.find((m) => m.message_id === 4).last_post_date = 'd4b';
  g.tg.threads[4].push(tgPost('HelperChar', 4242, 'p4r', 'HelperChar (2.1.5.2 telegram): ...'), tgPost('MainChar', 777, 'p4c', 'set farmmode xp'));
  await T._.tgTick(true);
  assert.equal(g.tg.replies.length, 2);
  assert.match(g.tg.replies[1].text, /Set farmmode = xp/);
  assert.equal(T.state.settings.farmMode, 'xp');
});

test('telegram edition: the main sends commands to its helpers and collects their answers once', async () => {
  const { g, T } = boot(tgGame({ name: 'MainChar' }));
  Object.assign(T.state.settings, { helperRole: 'main', helperName: 'HelperA', tgHelpers: 'HelperA, HelperB', tgOn: true });
  await T._.tgSendCommands('*', 'status\nreport');
  assert.deepEqual(g.tg.sent.map((x) => [x.to, x.subject, x.text, x.masstelegramm]), [['HelperA;HelperB', 'AF: status', 'status\nreport', 0]]);
  await T._.tgSendCommands('HelperB', 'log 5');
  assert.equal(g.tg.sent[1].to, 'HelperB');
  g.tg.list.push({ message_id: 9, subject: 'AF: status', last_post_date: 'x1', own_status: 2 });
  g.tg.threads[9] = [tgPost('MainChar', 4242, 'a', 'status'), tgPost('HelperA', 101, 'b', 'HelperA (2.1.5.2 telegram):\n> status\nTW AutoFarm ...')];
  await T._.tgTick(true);
  assert.equal(T.state.tgInbox.length, 1, 'its own post is not an answer');
  assert.equal(T.state.tgInbox[0].from, 'HelperA');
  g.tg.list[0].last_post_date = 'x2';
  g.tg.threads[9].push(tgPost('HelperB', 102, 'c', 'HelperB (2.1.5.2 telegram): ...'));
  await T._.tgTick(true);
  assert.deepEqual(T.state.tgInbox.map((x) => x.from), ['HelperB', 'HelperA'], 'only the new answer is added');
});

test('telegram edition: "work" puts a job first for a while; "sell" lists at the home market; the daily report goes once', async () => {
  const { g, T } = boot(tgGame({ extra: (g) => {
    g.itemDefs[2120000] = { item_id: 2120000, name: 'Feather', type: 'yield', usetype: 'none', price: 10, sell_price: 4 };
    g.bag[2120000] = 13;
  } }));
  Object.assign(T.state.settings, { helperRole: 'helper', mainName: 'MainChar', mainId: 777, tgOn: true, tgActions: true });
  await T._.loadJobs(true);
  await T._.loadMap(true);
  assert.match(await T._.workCommand('picking ber 3h'), /Working on Picking berries for 3 h/);
  const p = T._.planNext([]);
  assert.equal(p.kind, 'job', JSON.stringify(p));
  assert.equal(p.jobId, 1);
  assert.match(p.why, /work command/);
  assert.match(await T._.workCommand('stop'), /Stopped working on Picking berries/);
  assert.equal(T.state.pinJob, null);
  // sell: queued, then listed while in the home town
  assert.match(T._.sellCommand('5 feather at 9'), /Listing 5× Feather at \$9 each/);
  await T._.tgSellPending();
  const put = g.calls.find((c) => c[2] === 'putup');
  assert.ok(put, 'listed');
  assert.deepEqual([put[3].item_id, put[3].itemcount, put[3].maxprice, put[3].direction], [2120000, 5, 45, 'SELL']);
  assert.equal(T.state.tgSell.length, 0);
  assert.match(T._.sellCommand('Gold bar'), /No "Gold bar" in the bag/);
  // the daily report: once a day at the hour set
  T.state.settings.tgReportHourUtc = new Date().getUTCHours();
  assert.equal(await T._.tgDailyReport(false), true);
  assert.equal(g.tg.sent.length, 1);
  assert.deepEqual([g.tg.sent[0].to, g.tg.sent[0].subject], ['MainChar', 'AF report: HelperChar']);
  assert.equal(await T._.tgDailyReport(false), false, 'not twice the same day');
});

// ---------------------------------------------------------------- v2.2.0: item upgrades
const upGame = (extra) => (g) => {
  g.bagList = true;
  g.Character.level = 40;
  g.Character.money = 2000;
  g.Character.position = { x: HOME.x, y: HOME.y };
  g.itemDefs[510000] = { item_id: 510000, name: 'Precise shotgun', type: 'right_arm', level: 25, price: 300, sell_price: 100, upgradeable: true };
  g.itemDefs[511000] = { item_id: 511000, name: 'Black hat', type: 'head', level: 12, price: 400, sell_price: 120 };
  g.itemDefs[512000] = { item_id: 512000, name: 'Gold watch', type: 'neck', level: 30, price: 5000, sell_price: 1000, upgradeable: false };
  g.worn.right_arm = 510000;
  g.worn.head = 511000;
  g.worn.neck = 512000;
  if (extra) extra(g);
};

test('v2.2.0 upgrades: copies an upgrade needs are kept; pieces under level 20 or marked not upgradeable are still sold', async () => {
  const a = boot(upGame((g) => {
    g.bag[510000] = 2; // + the worn one = 3: exactly an upgrade
    g.bag[511000] = 1; // an extra Black hat (level 12: can't be upgraded)
    g.bag[512000] = 1; // an extra Gold watch (not upgradeable)
  }));
  const names = a.T._.gearSellCandidates(true).map((x) => x.name).sort();
  assert.deepEqual(names, ['Black hat', 'Gold watch'], 'the shotguns stay for the upgrade');
  const t = a.T._.upgradeTargets(true);
  assert.deepEqual(t.map((x) => x.name), ['Precise shotgun']);
  assert.equal(t[0].ready, 0);
  assert.equal(t[0].missing, 0);
  // 5 copies: 2 more than an upgrade to level 1 needs, those can go
  const b = boot(upGame((g) => (g.bag[510000] = 4)));
  const sh = b.T._.gearSellCandidates(true).find((x) => x.name === 'Precise shotgun');
  assert.equal(sh && sh.count, 2);
  // up to level 2: 9 copies needed, so all 5 stay
  const c = boot(upGame((g) => (g.bag[510000] = 4)));
  c.T.state.settings.upgradeTarget = 2;
  assert.ok(!c.T._.gearSellCandidates(true).some((x) => x.name === 'Precise shotgun'));
  // a level-1 shotgun counts as three
  const d = boot(upGame((g) => {
    g.itemDefs[510001] = Object.assign({}, g.itemDefs[510000], { item_id: 510001 });
    g.bag[510001] = 1;
  }));
  d.T.state.settings.upgradeTarget = 2;
  const dt = d.T._.upgradeTargets(true)[0];
  assert.equal(dt.equiv, 4, 'worn level 0 + a level 1 (3)');
  assert.equal(dt.missing, 5);
});

test('v2.2.0 upgrades: missing copies are bought at the home-town shops within the limits, then it says the upgrade is ready', async () => {
  const { g, T } = boot(upGame((g) => (g.shops = { gunsmith: { trader_inv: [{ item_id: 510000 }], charge: 1 } })));
  await T._.loadJobs(true);
  await T._.maybeUpgradeBuy();
  const buys = g.calls.filter((c) => c[2] === 'buy');
  assert.deepEqual(buys.map((c) => [c[1], c[3].item_id]), [['building_gunsmith', 510000], ['building_gunsmith', 510000]], 'two copies: with the worn one that makes three');
  assert.equal(g.bag[510000], 2);
  assert.equal(g.Character.money, 1400);
  assert.match(logText(T), /Bought Precise shotgun at the gunsmith for \$300 \(for an upgrade: 2 of 3\)/);
  assert.match(logText(T), /Ready to upgrade: 3× Precise shotgun → level 1\. Inventory → "Upgrade Items" \(take off the one you wear first\)/);
  assert.match(T._.upgradesText(), /READY Precise shotgun: 3×/);
  // over the per-piece limit: nothing bought, and it says why
  const b = boot(upGame((g) => (g.shops = { gunsmith: { trader_inv: [{ item_id: 510000 }], charge: 1 } })));
  b.T.state.settings.upgradeBuyMax = 200;
  await b.T._.maybeUpgradeBuy();
  assert.equal(b.g.calls.filter((c) => c[2] === 'buy').length, 0);
  assert.match(logText(b.T), /costs \$300 at the gunsmith, over the upgrade limit of \$200 a piece/);
  // the daily limit: one copy today
  const c = boot(upGame((g) => (g.shops = { gunsmith: { trader_inv: [{ item_id: 510000 }], charge: 1 } })));
  c.T.state.settings.upgradeDayMax = 400;
  await c.T._.maybeUpgradeBuy();
  assert.equal(c.g.calls.filter((x) => x[2] === 'buy').length, 1);
  // not in the home town: nothing
  const d = boot(upGame((g) => {
    g.shops = { gunsmith: { trader_inv: [{ item_id: 510000 }], charge: 1 } };
    g.Character.position = { x: 5, y: 5 };
  }));
  await d.T._.maybeUpgradeBuy();
  assert.equal(d.g.calls.filter((x) => x[2] === 'buy').length, 0);
});

test('v2.2.0 upgrades: your own upgrade in the game window is recorded for diagnostics; the bot never sends one', async () => {
  const { g, T } = boot(upGame((g) => (g.bag[510000] = 2)));
  await T._.maybeUpgradeBuy();
  assert.equal(g.calls.filter((c) => c[1] === 'item_upgrade').length, 0, 'the bot itself never upgrades');
  T._.watchUpgrade();
  await new Promise((r) => g.Ajax.remoteCall('item_upgrade', 'upgrade', { item_id: 510000, upgrade_amount: 1 }, r));
  await new Promise((r) => setTimeout(r, 1700));
  const up = T.state.upgLearn && T.state.upgLearn.upgrades && T.state.upgLearn.upgrades[0];
  assert.ok(up, 'recorded');
  assert.equal(up.params.item_id, 510000);
  assert.equal(up.cash0, 2000);
  assert.match(logText(T), /Saw your item upgrade \(item 510000\)/);
});


// ---------------------------------------------------------------- v2.3.0: goal-based skill points
test('v2.3.0 skills: a skill your gear already lifts gets fewer points; what you lack gets more; with and without gear shown', async () => {
  const { g, T } = boot();
  const ov = T._.skillOvFrom({ open_attrPoints: 0, open_skillPoints: 0, attributes: { strength: 5, flexibility: 5, dexterity: 5, charisma: 5 }, skills: { ride: 60, health: 60, aim: 50 }, skillBonuspoints: { ride: 230 }, attributeBonuspoints: { charisma: 4 } });
  assert.equal(ov.bonus.ride, 230);
  assert.equal(ov.bonus.trade, 4, 'an attribute bonus adds to its five skills');
  assert.equal(ov.attrBonus.charisma, 4);
  const w = { ride: 1, health: 1, aim: 1 };
  // with gear (counted half): Riding 60 + 115 is far over its third: nothing for it
  const withGear = T._.goalPoints(3, w, T._.skillHave(ov));
  assert.ok(!withGear.ride, JSON.stringify(withGear));
  assert.equal((withGear.aim || 0) + (withGear.health || 0), 3);
  assert.ok((withGear.aim || 0) <= 2, 'at most 60 % of a batch to one skill (2 of 3)');
  // without the gear Riding would get one
  const noGear = T._.goalPoints(3, w, { ride: 60, health: 60, aim: 50 });
  assert.equal(noGear.ride, 1, JSON.stringify(noGear));
  // the plan and the text: the balanced build, with what the gear adds
  await T._.loadJobs(true);
  T.caches.skillOv = T._.skillOvFrom({ open_attrPoints: 0, open_skillPoints: 0, attributes: { strength: 9, flexibility: 9, dexterity: 4, charisma: 3 }, skills: { build: 25, punch: 19, tough: 9, health: 13, dodge: 15, reflex: 11, aim: 10, shot: 4, hide: 18, ride: 60, endurance: 12, finger_dexterity: 8, animal: 6, pitfall: 11 }, skillBonuspoints: { ride: 290 } });
  T.state.settings.skillFocus = 'balanced';
  const p = T._.skillPlanFor(1, 3);
  assert.ok(!p.skills.ride, 'Riding 60 + 290 gear gets no new point: ' + JSON.stringify(p.skills));
  assert.match(p.notes.join(' '), /balanced build: to what is furthest below its share/);
  const txt = T._.skillsText();
  assert.match(txt, /Your gear adds: Riding \+290 \(yours 60\)/);
  assert.match(txt, /Furthest below their share/);
});
