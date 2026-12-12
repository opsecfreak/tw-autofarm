// Tests for tw-item-manager.user.js against a small fake of the game. Run: node test/item-manager.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SCRIPT = path.join(__dirname, '..', 'tw-item-manager.user.js');
const HOME = { town_id: 55, x: 1100, y: 1000, name: 'Hometown' };
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const H = 3600000;

const item = (id, name, type, extra) => Object.assign({ item_id: id, name, type, level: 0, sell_price: 0, price: 0 }, extra || {});
function makeGame() {
  const g = {
    calls: [],
    bag: {},
    defs: {},
    worn: {},
    quests: [],
    learned: [20000000],
    jobs: { 1: { name: 'Picking berries', skills: { finger_dexterity: 1 } }, 2: { name: 'Hunting turkey', skills: { aim: 1 } } },
    best: { melee: [], shooter: [], build: [], adv: [], job1: [], job2: [] },
    returnOnFetch: true,
  };
  const d = (x) => (g.defs[x.item_id] = x);
  d(item(20000000, 'Recipe: Berry pie', 'recipe', { profession_id: 1, craftitem: 2120000, resources: [{ item: 2101000, count: 2 }, { item: 2102000, count: 1 }] }));
  const Character = { playerId: 4242, level: 30, professionId: 1, position: { x: HOME.x, y: HOME.y }, homeTown: HOME };
  const inv = (id) => ({ obj: g.defs[id], inv_id: 900 + (id % 1000), getCount: () => g.bag[id] || 0 });
  const Bag = {
    get items_by_id() {
      const o = {};
      for (const k of Object.keys(g.bag)) if (g.bag[k] > 0) o[k] = inv(Number(k));
      return o;
    },
    getItemByItemId: (id) => (g.bag[id] > 0 ? inv(Number(id)) : null),
    getLastInvId: () => 1,
  };
  const ItemManager = { get: (id) => g.defs[id] || null };
  const Wear = {
    get: (slot) => (g.worn[slot] ? { obj: { item_id: g.worn[slot] } } : null),
    carry(bi) {
      const id = bi.obj.item_id;
      const slot = g.defs[id].type;
      g.calls.push(['wear', slot, id]);
      if (g.worn[slot]) g.bag[g.worn[slot] >= 100000 ? g.worn[slot] : g.worn[slot] * 1000] = (g.bag[g.worn[slot] >= 100000 ? g.worn[slot] : g.worn[slot] * 1000] || 0) + 1;
      g.worn[slot] = id;
      g.bag[id]--;
    },
  };
  const kindOf = (skills) => (skills.punch ? 'melee' : skills.shot && skills.reflex === 0.7 ? 'shooter' : skills.build ? 'build' : 'adv');
  const west = { item: { Calculator: { getBestSet: (skills, jobId) => ({ getItems: () => (jobId ? g.best['job' + jobId] : g.best[kindOf(skills)]) || [] }) } } };
  const JobList = {
    getSortedJobs: () => Object.keys(g.jobs).map((id) => ({ id: Number(id), name: g.jobs[id].name })),
    getJobById: (id) => (g.jobs[id] ? { id: Number(id), name: g.jobs[id].name, skills: g.jobs[id].skills } : undefined),
  };
  const Ajax = {
    remoteCallMode(win, action, params, cb) {
      g.calls.push(['mode', win, action, params]);
      if (win === 'building_quest' && action === 'get_open_quests') return cb(g.questsFail ? { error: true, msg: 'no quest log' } : { quests: g.quests });
      cb({ error: true, msg: 'fake: ' + win });
    },
    remoteCall(win, action, params, cb) {
      g.calls.push(['call', win, action, params]);
      if (win === 'crafting') return cb({ recipes_content: g.learned.map((id) => ({ item_id: id })) });
      if (win === 'building_market' && action === 'putup') {
        if (g.putupError) return cb({ error: true, msg: g.putupError });
        if (params.direction === 'SELL') g.bag[params.item_id] -= params.itemcount;
        g.onMarket = (g.onMarket || []).concat([{ id: params.item_id, n: params.itemcount }]);
        return cb({ error: false, msg: { costs: 3 } });
      }
      if (win === 'building_market' && action === 'fetch_all') {
        if (g.returnOnFetch) for (const o of g.onMarket || []) g.bag[o.id] = (g.bag[o.id] || 0) + o.n;
        g.onMarket = [];
        return cb({ error: false, msg: { money: g.returnOnFetch ? 0 : 70 } });
      }
      if (/^building_(general|tailor|gunsmith)$/.test(win) && action === 'sell') {
        g.bag[params.item_id] -= params.count;
        return cb({ error: false });
      }
      cb({ error: false });
    },
  };
  Object.assign(g, { Character, Bag, ItemManager, Wear, west, JobList, Ajax, d });
  return g;
}

const store = {};
function boot(setup) {
  const g = makeGame();
  if (setup) setup(g);
  for (const k of Object.keys(store)) delete store[k];
  Object.assign(globalThis, {
    window: globalThis,
    __TWIM_TEST__: true,
    __TWIM_QUIET__: true,
    TWIM: undefined,
    location: { host: 'en1.the-west.net' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] },
    Character: g.Character,
    Bag: g.Bag,
    ItemManager: g.ItemManager,
    Wear: g.Wear,
    west: g.west,
    JobList: g.JobList,
    Ajax: g.Ajax,
    TaskQueue: { queue: [] },
  });
  new Function(fs.readFileSync(SCRIPT, 'utf8'))();
  globalThis.__TWIM_MAIN__();
  return { g, T: globalThis.TWIM };
}
const logText = (T) => T.state.log.map((l) => l.m).join('\n');
const req = (info, type, id, count) => ({ solved: false, info, jsInfo: { type, id, count } });
const byName = (list, name) => list.find((e) => e.name === name);
const putups = (g) => g.calls.filter((c) => c[2] === 'putup');

// a bag with products of every kind
function products(g) {
  g.d(item(2101000, 'Berries', 'yield', { usetype: 'none', sell_price: 2, price: 5 }));
  g.d(item(2115000, 'Feathers', 'yield', { usetype: 'none', sell_price: 3, price: 10 }));
  g.d(item(2104000, 'Union flag', 'yield', { usetype: 'none', sell_price: 5, price: 12 }));
  g.d(item(2103000, 'T-Bone-Steak', 'yield', { usetype: 'none', sell_price: 4, price: 9 }));
  g.d(item(2130000, 'Coffee', 'yield', { usetype: 'use', sell_price: 6, price: 15 }));
  g.d(item(2131000, 'Nugget pouch', 'yield', { usetype: 'none', sell_price: 50, price: 100 }));
  g.d(item(2132000, 'Old letter', 'yield', { usetype: 'none', sell_price: 0 }));
  g.d(item(20050000, 'Recipe: Horseshoe', 'recipe', { profession_id: 2, sell_price: 40, price: 80 }));
  Object.assign(g.bag, { 2101000: 20, 2115000: 13, 2104000: 2, 2103000: 12, 2130000: 3, 2131000: 1, 2132000: 1, 20050000: 1 });
  g.quests = [{ id: 1, title: 'Flags', requirements: [req('Union flag 0/1', 'inventory_changed', 2104000, 1), req('T-Bone-Steak 0/5', 'inventory_changed', 2103000, 5)] }];
}
// clothes and weapons, with the sets that use them
function gear(g) {
  g.d(item(3002000, 'Fine hat', 'head', { level: 25, sell_price: 30, price: 70 }));
  g.d(item(3001000, 'Old hat', 'head', { level: 5, sell_price: 4, price: 10 }));
  g.d(item(3100000, 'Leather coat', 'body', { level: 20, sell_price: 20, price: 50 }));
  g.d(item(3101000, 'Duelist jacket', 'body', { level: 28, sell_price: 40, price: 90 }));
  g.d(item(3200000, 'Rusty knife', 'right_arm', { level: 10, sub_type: 'hand', sell_price: 8, price: 20, damage: { damage_min: 5, damage_max: 9 } }));
  g.d(item(3201000, 'Gold-plated pistol', 'right_arm', { level: 45, sub_type: 'shot', sell_price: 300, price: 700 }));
  g.d(item(3300000, 'Workman pants', 'pants', { level: 12, sell_price: 10, price: 25 }));
  g.d(item(3003000, 'Mexican sombrero', 'head', { level: 20, set: 'set_mexican', set_name: "Mexican's set", sell_price: 25, price: 60 }));
  g.d(item(3400000, 'Shiny boots', 'foot', { level: 29, sell_price: 35, price: 80 }));
  g.d(item(3500000, 'Quest belt', 'belt', { level: 1, sell_price: 2, price: 5 }));
  g.d(item(3501000, 'Strong belt', 'belt', { level: 20, sell_price: 15, price: 35 }));
  g.worn = { head: 3002, body: 3100000, right_arm: 3200000 }; // the hat reported by its short id
  Object.assign(g.bag, { 3002000: 1, 3001000: 1, 3101000: 2, 3201000: 1, 3300000: 1, 3003000: 1, 3400000: 1, 3500000: 1 });
  g.best.melee = [3101000, 3200000];
  g.best.job1 = [3300000];
  g.quests = (g.quests || []).concat([{ id: 2, title: 'Dress up', requirements: [req('Equip Quest belt 0/1', 'wear_changed', 3500000, 1)] }]);
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('products: quest needs, recipe ingredients, usable and special items stay; the rest can go', async () => {
  const { T } = boot(products);
  const s = await T._.scan(true);
  const off = (n) => byName(s.offload, n);
  const kept = (n) => byName(s.kept, n);
  assert.match(kept('Berries').why, /crafting \(Berry pie\)/, 'an ingredient of a Field cook recipe');
  assert.equal(off('Feathers').count, 10, '13 − 3 kept');
  assert.match(off('Feathers').why, /nothing needs it \(3 kept\)/);
  assert.match(kept('Union flag').why, /a quest needs it/);
  assert.equal(off('T-Bone-Steak').count, 7, '12 − the 5 the quest wants');
  assert.match(kept('Coffee').why, /usable/);
  assert.match(kept('Nugget pouch').why, /special item/);
  assert.match(kept("Old letter").why, /can't be sold/);
  assert.match(off('Recipe: Horseshoe').why, /another profession/);
});

test('gear: extra copies and pieces you levelled out of go; best sets, set pieces, quest clothes and later pieces stay', async () => {
  const { T } = boot((g) => {
    products(g);
    gear(g);
  });
  const s = await T._.scan(true);
  const off = (n) => byName(s.offload, n);
  const kept = (n) => byName(s.kept, n);
  assert.match(off('Fine hat').why, /extra copy \(you wear one\)/, 'worn as 3002, in the bag as 3002000: the same hat');
  assert.match(off('Old hat').why, /levelled out: level 5, you wear Fine hat \(level 25\)/);
  assert.equal(off('Duelist jacket').count, 1, 'one of two');
  assert.match(off('Duelist jacket').why, /one kept: the melee duel set/);
  assert.match(kept('Workman pants').why, /best for Picking berries/, 'the best set for a job');
  assert.match(kept('Mexican sombrero').why, /set piece \(Mexican's set\)/);
  assert.match(kept('Shiny boots').why, /your call/, 'as new as what you wear: not offered by default');
  assert.match(kept('Gold-plated pistol').why, /for later \(level 45\)/);
  assert.match(kept('Quest belt').why, /a quest needs it/);
  // options
  Object.assign(T.state.settings, { sellNewerUnused: true, sellLoneSetPieces: true });
  const s2 = T._.classify();
  assert.ok(byName(s2.offload, 'Shiny boots') && byName(s2.offload, 'Mexican sombrero'));
});

test('safety: with the quest log unread nothing is offered', async () => {
  const { T } = boot((g) => {
    products(g);
    gear(g);
    g.questsFail = true;
  });
  const s = await T._.scan(true);
  assert.deepEqual(s.offload, [], 'not even the extra hat or the other profession recipe');
  assert.match(byName(s.kept, 'Feathers').why, /quest log not read yet/);
  assert.match(T._.caches.scanErr, /quest log/);
});

test('listing: town value known, a day to look it over, only at home, halfway price, one at a time, a daily cap', async () => {
  skew = 0;
  const { g, T } = boot(products);
  await T._.scan(true);
  await T._.maybeList(false);
  assert.equal(putups(g).length, 0, 'the town-only value is not known');
  assert.match(T._.caches.listNote, /not known yet/);
  T.state.settings.townRights = '0';
  await T._.maybeList(false);
  assert.equal(putups(g).length, 0, 'still in the review day');
  skew = 25 * H;
  g.Character.position = { x: 5, y: 5 };
  await T._.maybeList(false);
  assert.equal(putups(g).length, 0, 'away from home');
  assert.match(T._.caches.listNote, /when you are in Hometown/);
  g.Character.position = { x: HOME.x, y: HOME.y };
  await T._.maybeList(false);
  const p = putups(g);
  assert.equal(p.length, 1, 'one per check');
  assert.deepEqual(
    [p[0][3].item_id, p[0][3].itemcount, p[0][3].sellrights, p[0][3].direction, p[0][3].bidtype, p[0][3].auctionlength, p[0][3].town_id],
    [2115000, 10, 0, 'SELL', 0, 3, 55],
    'the most valuable first (10 Feathers, $70), town members only'
  );
  assert.equal(p[0][3].maxprice, 70, 'Feathers: $3 (store pays) → $10 (store charges), halfway rounds to $7 each');
  assert.match(logText(T), /Listed 10× Feathers at the Hometown market for town members: \$70 \(\$7 each; the store pays \$3/);
  // a daily cap, even when you press "List the ready ones now"
  T.state.settings.listPerDay = 2;
  await T._.maybeList(true);
  assert.equal(putups(g).length, 2);
  const r = putups(g)[1][3];
  assert.deepEqual([r.item_id, r.maxprice], [20050000, 60], 'the recipe: halfway between $40 and $80');
  skew = 0;
});

test('learning "town members only" from your own listing, never from the item manager\'s', async () => {
  skew = 0;
  const { g, T } = boot(products);
  T.state.learn.on = true;
  // AutoFarm or the game putting up a buy order: not a sale, ignored
  g.Ajax.remoteCall('building_market', 'putup', { direction: 'BUY', sellrights: 2, item_id: 2115000 }, () => {});
  assert.equal(T.state.learn.seen, null);
  // you, in the game's market, selling one item to town members
  g.Ajax.remoteCall('building_market', 'putup', { direction: 'SELL', sellrights: 0, item_id: 2115000, itemcount: 1 }, () => {});
  assert.deepEqual([T.state.learn.seen.value, T.state.learn.seen.item], [0, 'Feathers']);
  T._.answerLearn(true);
  assert.equal(T.state.settings.townRights, '0');
  assert.equal(T.state.learn.on, false);
  // its own listings are never taken for yours
  T.state.learn.on = true;
  skew = 25 * H;
  await T._.scan(true);
  await T._.maybeList(false);
  assert.equal(putups(g).length, 2, 'yours + its own');
  assert.equal(T.state.learn.seen, null, 'its own listing was not noted');
  skew = 0;
});

test('not sold: picked up, listed again, then sold to the store; sold: noted', async () => {
  skew = 0;
  const { g, T } = boot((g) => {
    g.d(item(2115000, 'Feathers', 'yield', { usetype: 'none', sell_price: 3, price: 10 }));
    g.bag[2115000] = 13;
  });
  T.state.settings.townRights = '0';
  await T._.scan(true);
  skew = 25 * H;
  await T._.maybeList(false);
  assert.equal(putups(g).length, 1);
  assert.equal(g.bag[2115000], 3, '10 on the market');
  skew += 3 * 24 * H + 2 * H; // the listing ran out
  await T._.maybeList(false);
  assert.ok(g.calls.some((c) => c[2] === 'fetch_all'), 'picked up');
  assert.match(logText(T), /Not sold: 10× Feathers came back from the market \(1 time\)/);
  assert.equal(putups(g).length, 2, 'listed a second time after the first came back');
  assert.equal(T.state.listings[2115].unsold, 1);
  skew += 3 * 24 * H + 2 * H; // ran out again
  await T._.maybeList(false);
  assert.equal(putups(g).length, 2, 'not a third time');
  assert.equal(T.state.listings[2115], undefined);
  assert.ok(g.calls.some((c) => c[1] === 'building_general' && c[2] === 'sell' && c[3].count === 10), 'not sold twice: to the general store');
  assert.match(logText(T), /Sold 10× Feathers to the store/);
  // sold to a town member
  const b = boot((g) => {
    g.d(item(2115000, 'Feathers', 'yield', { usetype: 'none', sell_price: 3, price: 10 }));
    g.bag[2115000] = 13;
    g.returnOnFetch = false;
  });
  b.T.state.settings.townRights = '0';
  await b.T._.scan(true);
  skew += 25 * H;
  await b.T._.maybeList(false);
  skew += 3 * 24 * H + 2 * H;
  await b.T._.maybeList(false);
  assert.equal(b.T.state.listings[2115], undefined);
  assert.deepEqual([b.T.state.sold[0].name, b.T.state.sold[0].count, b.T.state.sold[0].total], ['Feathers', 10, 70]);
  assert.match(logText(b.T), /Picked up \$70 from the market[\s\S]*Sold to a town member: 10× Feathers/);
  skew = 0;
});

test('an item the market refuses is kept from then on', async () => {
  skew = 0;
  const { g, T } = boot(products);
  T.state.settings.townRights = '0';
  g.putupError = "This item can't be sold";
  await T._.scan(true);
  skew = 25 * H;
  await T._.maybeList(false);
  assert.equal(T.state.keep[2115], true, 'the first one tried (Feathers)');
  assert.match(byName(T._.classify().kept, 'Feathers').why, /you keep it/);
  assert.match(logText(T), /Feathers is kept from now on/);
  skew = 0;
});

test('next to TW AutoFarm: its keeps count, its selling can be handed over, and no dressing while it runs', async () => {
  let saved = 0;
  try {
    const { g, T } = boot((g) => {
      products(g);
      gear(g);
      g.d(item(2116000, 'Flour', 'yield', { usetype: 'none', sell_price: 2, price: 6 }));
      g.d(item(2117000, 'Cotton', 'yield', { usetype: 'none', sell_price: 2, price: 6 }));
      g.d(item(3600000, 'Lucky charm', 'neck', { level: 15, sell_price: 12, price: 30 }));
      Object.assign(g.bag, { 2116000: 15, 2117000: 8, 3600000: 1 });
      globalThis.TWAF = {
        state: { running: true, settings: { sellSpareGear: 'market', marketSell: true, autoSell: true, autoEquip: true }, keepItems: { 2115: true }, materials: [{ id: 2116, count: 20 }], questItems: { 2117: { n: 6 } }, defaultWear: { neck: 3600000 }, presets: {} },
        _: { save: () => saved++ },
      };
    });
    const s = await T._.scan(true);
    assert.match(byName(s.kept, 'Feathers').why, /kept in AutoFarm/);
    assert.match(byName(s.kept, 'Flour').why, /stock list/);
    assert.equal(byName(s.offload, 'Cotton').count, 2, 'AutoFarm remembers quests asking for 6');
    assert.match(byName(s.kept, 'Lucky charm').why, /AutoFarm's normal clothes/);
    assert.equal(T._.afSelling().length, 3);
    T._.handSelling();
    assert.deepEqual([globalThis.TWAF.state.settings.sellSpareGear, globalThis.TWAF.state.settings.marketSell, globalThis.TWAF.state.settings.autoSell], ['off', false, false]);
    assert.equal(saved, 1);
    assert.equal(T._.afSelling().length, 0);
    // dressing while idle: never while AutoFarm runs
    T.state.settings.idleWear = 'job:1';
    g.worn.pants = 0;
    assert.equal(await T._.idleWear(), false);
    assert.equal(g.calls.filter((c) => c[0] === 'wear').length, 0);
    globalThis.TWAF.state.running = false;
    assert.equal(await T._.idleWear(), true);
    assert.deepEqual(g.calls.filter((c) => c[0] === 'wear').map((c) => c[2]), [3300000]);
  } finally {
    delete globalThis.TWAF;
  }
});

test('gear tab: the best set for a pick goes on, but a quest\'s clothes stay on', async () => {
  const { g, T } = boot(gear);
  await T._.scan(true);
  g.worn.belt = 3500000; // the quest wants it worn
  g.bag[3501000] = 1;
  g.best.job2 = [3501000, 3400000];
  const map = T._.bestFor('job:2');
  assert.deepEqual(map, { belt: 3501000, foot: 3400000 });
  const n = await T._.wearSet(map);
  assert.equal(n, 1, 'only the boots');
  assert.equal(g.worn.belt, 3500000);
  assert.equal(g.worn.foot, 3400000);
  // duel: a melee fighter keeps a melee weapon
  g.best.melee = [3101000, 3201000];
  assert.equal(T._.bestFor('duel').right_arm, 3200000, 'the pistol is level 45 and a gun: the knife stays');
});

test('Keep takes an item off the list and is saved', async () => {
  const { T } = boot(products);
  await T._.scan(true);
  T._.keepIt(2115, true);
  const s = T._.classify();
  assert.ok(!byName(s.offload, 'Feathers'));
  assert.match(byName(s.kept, 'Feathers').why, /you keep it/);
  const saved = JSON.parse(store['TWIM:en1.the-west.net:4242']);
  assert.equal(saved.keep[2115], true);
  T._.keepIt(2115, false);
  assert.ok(byName(T._.classify().offload, 'Feathers'));
});

(async () => {
  let ok = 0;
  for (const t of tests) {
    try {
      await t.fn();
      ok++;
      console.log('ok   ' + t.name);
    } catch (e) {
      console.log('FAIL ' + t.name + '\n     ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n     ') : e));
    }
  }
  console.log('\n' + ok + '/' + tests.length + ' passed');
  process.exit(ok === tests.length ? 0 : 1);
})();
