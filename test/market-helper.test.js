// Tests for addons/tw-market-helper.user.js against a small fake of the game. Run: node test/market-helper.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SCRIPT = path.join(__dirname, '..', 'addons', 'tw-market-helper.user.js');
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const S = 1000;
const MIN = 60 * S;
const DAY = 86400 * S;

// The two telegrams from the game (text as the game shows it).
const TG_OUTBID = 'You were outbid on your offer of $310 for the item (1) Highlander\'s chest. The current offer is $315. The item will be on your watch list until the end of the auction.<br>You were paid back $ 0 in cash.<br>$ 310 were credited to your account.';
const TG_SOLD = 'You were outbid on your offer of $360 for the item (1) Boatswain\'s chest. The item was sold for $45000.<br>You were paid back $ 0 in cash.<br>$ 360 were credited to your account.';

function makeGame() {
  const g = { calls: [], defs: {}, offers: {}, myBids: new Set(), watch: new Set(), messages: [], posts: {}, me: 'Mainguy', bidError: '' };
  const d = (id, name, extra) => (g.defs[id] = Object.assign({ item_id: id, name, type: 'yield', price: 0, sell_price: 0 }, extra || {}));
  d(51001000, "Highlander's chest", { price: 0, sell_price: 0 });
  d(51002000, 'Holiday 2022 chest', { price: 0, sell_price: 0 });
  d(51003000, "Boatswain's chest");
  d(2101000, 'Grain', { price: 12, sell_price: 5 });
  g.Character = { playerId: 77, name: g.me, money: 500, deposit: 5000, nuggets: 5, level: 30, professionId: 1, position: { x: 100, y: 100 }, homeTown: { town_id: 55, x: 100, y: 100, name: 'Hometown' } };
  // the bag, worn clothes, quests, recipes and the best-items calculator (for the Sell tab)
  Object.assign(g, { bag: {}, worn: {}, quests: [], learned: [], best: { melee: [], shooter: [], build: [], adv: [] }, jobs: { 1: { name: 'Picking berries', skills: { finger_dexterity: 1 } } }, putups: [], shopSells: [], putupCost: 6 });
  const inv = (id) => ({ obj: g.defs[id], inv_id: 900 + (id % 1000), getCount: () => g.bag[id] || 0 });
  g.Bag = {
    get items_by_id() {
      const o = {};
      for (const k of Object.keys(g.bag)) if (g.bag[k] > 0) o[k] = inv(Number(k));
      return o;
    },
    getItemByItemId: (id) => (g.bag[id] > 0 ? inv(Number(id)) : null),
    getLastInvId: () => 1,
  };
  g.Wear = { get: (slot) => (g.worn[slot] ? { obj: { item_id: g.worn[slot] } } : null) };
  const kindOf = (sk) => (sk.punch ? 'melee' : sk.shot && sk.reflex === 0.7 ? 'shooter' : sk.build ? 'build' : 'adv');
  g.west = { item: { Calculator: { getBestSet: (skills, jobId) => ({ getItems: () => (jobId ? g.best['job' + jobId] : g.best[kindOf(skills)]) || [] }) } } };
  g.JobList = {
    getSortedJobs: () => Object.keys(g.jobs).map((id) => ({ id: Number(id), name: g.jobs[id].name })),
    getJobById: (id) => (g.jobs[id] ? { id: Number(id), name: g.jobs[id].name, skills: g.jobs[id].skills } : undefined),
  };
  // offer: {id, itemId, count, start, current, buyNow, endAt, seller, bidder, town}
  g.offer = (o) => (g.offers[o.id] = Object.assign({ count: 1, start: 0, current: 0, buyNow: 0, seller: 'Sellerman', bidder: '', town: { id: 9, name: 'Far Town', x: 130, y: 140 } }, o));
  const raw = (o) => ({
    market_offer_id: o.id,
    item_id: o.itemId,
    item_count: o.count,
    auction_price: o.start || null,
    current_bid: o.current || null,
    max_price: o.buyNow || null,
    auction_ends_in: o.sold ? -1 : Math.round((o.endAt - Date.now()) / 1000),
    seller_name: o.seller,
    seller_player_id: 5,
    bidder_name: o.bidder,
    is_highest_bidder: o.bidder === g.me,
    market_town_id: o.town.id,
    market_town_name: o.town.name,
    market_town_x: o.town.x,
    market_town_y: o.town.y,
    direction: 'SELL',
  });
  g.raw = raw;
  g.Ajax = {
    remoteCallMode(win, action, params, cb) {
      g.calls.push(['mode', win, action, params]);
      if (win === 'building_quest' && action === 'get_open_quests') return cb({ quests: g.quests });
      cb({ error: true, msg: 'fake' });
    },
    remoteCall(win, action, params, cb) {
      g.calls.push(['call', win, action, params]);
      if (win === 'crafting') return cb({ recipes_content: g.learned.map((id) => ({ item_id: id })) });
      if (/^building_(general|tailor|gunsmith)$/.test(win) && action === 'sell') {
        g.shopSells.push([win, params.item_id, params.count]);
        g.bag[params.item_id] -= params.count;
        return cb({ error: false, money: 1 });
      }
      if (win === 'building_market' && action === 'putup') {
        if (g.putupError) return cb({ error: true, msg: g.putupError });
        g.putups.push(params);
        g.bag[params.item_id] -= params.itemcount;
        return cb({ error: false, msg: { costs: g.putupCost, money: g.Character.money - g.putupCost, deposit: g.Character.deposit } });
      }
      if (win === 'building_market' && action === 'fetch_all') return cb({ error: false, msg: { money: 70 } });
      if (win === 'building_market') {
        if (action === 'search') {
          const pat = String(params.pattern || '').toLowerCase();
          const list = Object.values(g.offers).filter((o) => !o.sold && o.endAt > Date.now() && g.defs[o.itemId].name.toLowerCase().includes(pat));
          return cb({ error: false, msg: { search_result: list.map(raw), next: false } });
        }
        if (action === 'fetch_bids') return cb({ error: false, msg: { search_result: [...g.myBids].map((id) => raw(g.offers[id])) } });
        if (action === 'get_watchlist') return cb(g.watchError ? { error: true, msg: 'no list' } : { error: false, msg: { search_result: [...g.watch].map((id) => raw(g.offers[id])) } });
        if (action === 'to_watchlist') {
          if (g.noWatch) return cb({ error: true, msg: 'not possible' });
          g.watch.add(params.offer_id);
          return cb({ error: false });
        }
        if (action === 'bid') {
          const o = g.offers[params.market_offer_id];
          if (g.bidError) return cb({ error: true, msg: g.bidError });
          const min = o.current ? o.current + 1 : o.start || o.buyNow;
          if (params.bid < min) return cb({ error: true, msg: 'Your bid is too low.' });
          const purse = params.bidtype === 1 ? 'deposit' : 'money';
          if (g.Character[purse] < params.bid) return cb({ error: true, msg: 'Not enough money.' });
          g.Character[purse] -= params.bid;
          if (g.eatNuggets) g.Character.nuggets -= 1;
          o.current = params.bid;
          o.bidder = g.me;
          g.myBids.add(o.id);
          const instant = !!(o.buyNow && params.bid >= o.buyNow);
          if (instant) o.sold = true;
          return cb({ error: false, msg: { money: g.Character.money, deposit: g.Character.deposit, instantBuy: instant } });
        }
      }
      if (win === 'messages') {
        if (action === 'get_messages') return cb({ messages: g.messages.map((m) => ({ message_id: m.id, subject: m.subject, own_status: 3, last_post_date: '' })) });
        if (action === 'get_message') return cb({ subject: '', posts: [{ name: '', player_id: 0, post_date: '', text: g.posts[params.tid] }] });
      }
      cb({ error: false });
    },
  };
  g.ItemManager = { get: (id) => g.defs[id] || null };
  g.GameMap = { calcWayTime: (a, b) => Math.hypot(a.x - b.x, a.y - b.y) * 40 };
  g.d = d;
  return g;
}

const store = {};
function boot(setup, keep) {
  const g = makeGame();
  if (setup) setup(g);
  if (!keep) for (const k of Object.keys(store)) delete store[k];
  Object.assign(globalThis, {
    window: globalThis,
    __TWAH_TEST__: true,
    __TWAH_QUIET__: true,
    TWAH: undefined,
    location: { host: 'en1.the-west.net' },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = String(v)), removeItem: (k) => delete store[k] },
    Character: g.Character,
    ItemManager: g.ItemManager,
    Ajax: g.Ajax,
    GameMap: g.GameMap,
    Bag: g.Bag,
    Wear: g.Wear,
    west: g.west,
    JobList: g.JobList,
    TWAF: g.TWAF,
    TWIM: g.TWIM,
  });
  new Function(fs.readFileSync(SCRIPT, 'utf8'))();
  globalThis.__TWAH_MAIN__();
  return { g, T: globalThis.TWAH };
}
const logText = (T) => T.state.log.map((l) => l.m).join('\n');
const newsText = (T) => T.state.news.map((l) => l.m).join('\n');
const bids = (g) => g.calls.filter((c) => c[1] === 'building_market' && c[2] === 'bid');
const live = (T, extra) => Object.assign(T.state.settings, { live: true, totalCap: 10000, chars: 'Mainguy, Helperguy' }, extra || {});

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('offers: fields read like the market window, the lowest bid it takes, an unknown end is not "ended"', async () => {
  const { T } = boot();
  const o = T._.parseOffer({ market_offer_id: 3, item_id: 51001000, item_count: 1, auction_price: 300, current_bid: 350, max_price: 180000, auction_ends_in: 120, seller_name: 'Sellerman', bidder_name: 'Other', is_highest_bidder: false, market_town_name: 'Far Town', market_town_x: 1, market_town_y: 2, direction: 'SELL' });
  assert.strictEqual(o.name, "Highlander's chest");
  assert.strictEqual(T._.minBid(o), 351);
  assert.strictEqual(T._.minBid(Object.assign({}, o, { current: 0 })), 300);
  assert.ok(o.endAt > Date.now() + 119 * S);
  const u = T._.parseOffer({ market_offer_id: 4, item_id: 2101000, current_bid: 5 });
  assert.strictEqual(u.endsIn, null);
  assert.strictEqual(T._.decide({ cap: 100, mode: 'top' }, u).act !== 'no' || !/ended/.test(T._.decide({ cap: 100, mode: 'top' }, u).why), true);
});

test('your own bids show up in Watching without a cap, and nothing is bid for them', async () => {
  const { g, T } = boot((g) => {
    g.offer({ id: 10, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 5 * S });
    g.myBids.add(10);
  });
  live(T);
  await T._.readMine('all');
  assert.ok(T.state.picks[10]);
  assert.strictEqual(T.state.picks[10].cap, 0);
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0);
  assert.match(T.state.picks[10].status, /no cap/);
});

test('snipe: waits while there is time, practice only says what it would bid, live bids the offer + raise from the bank', async () => {
  const { g, T } = boot((g) => g.offer({ id: 11, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 5 * MIN }));
  T.state.settings.totalCap = 10000;
  await T._.watchOffer(T._.parseOffer(g.raw(g.offers[11])), 400, 'snipe');
  assert.ok(g.watch.has(11), 'on the game\'s watch list');
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0);
  assert.match(T.state.picks[11].status, /last 10 s/);
  // 8 seconds left, practice
  skew += 5 * MIN - 8 * S;
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0, 'practice bids nothing');
  assert.match(logText(T), /Practice: would bid \$309 on 1× Highlander's chest from your bank account/);
  // live
  live(T);
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 1);
  assert.deepStrictEqual(bids(g)[0][3], { bidtype: 1, bid: 309, market_offer_id: 11, direction: 'SELL' });
  assert.strictEqual(g.Character.deposit, 5000 - 309);
  // leading now: no second bid
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 1);
  assert.match(T.state.picks[11].status, /you lead/);
  skew = 0;
});

test('never above the cap: the last bid is the cap, then "cap reached"', async () => {
  const { g, T } = boot((g) => g.offer({ id: 12, itemId: 51001000, start: 300, current: 398, bidder: 'Rival', endAt: Date.now() + 5 * S }));
  live(T);
  T._.addPick(T._.parseOffer(g.raw(g.offers[12])), 400, 'snipe', true);
  g.watch.add(12);
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g)[0][3].bid, 400);
  g.offers[12].current = 401;
  g.offers[12].bidder = 'Rival';
  T._.caches.offers[12].at = 0;
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 1);
  assert.match(T.state.picks[12].status, /cap reached: the next bid would be \$402, your cap is \$400/);
});

test('your characters: never against one that leads, never again once it bid, never on what they sell', async () => {
  const { g, T } = boot((g) => {
    g.offer({ id: 13, itemId: 51001000, start: 300, current: 320, bidder: 'Helperguy', endAt: Date.now() + 5 * S });
    g.offer({ id: 14, itemId: 51002000, start: 300, current: 0, seller: 'helperguy', endAt: Date.now() + 5 * S });
  });
  live(T);
  for (const id of [13, 14]) {
    T._.addPick(T._.parseOffer(g.raw(g.offers[id])), 5000, 'snipe', true);
    g.watch.add(id);
  }
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0);
  assert.match(T.state.picks[13].status, /Helperguy \(yours\) leads|Helperguy \(yours\) bid on this too/);
  assert.match(T.state.picks[14].status, /offered by helperguy \(yours\)/);
  // a stranger outbids the helper: this character still stays out
  g.offers[13].current = 330;
  g.offers[13].bidder = 'Rival';
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0);
  assert.match(T.state.picks[13].status, /bid on this too: pick it on one character only/);
});

test('the second character in your list snipes later (from 6 s), so the first one\'s bid shows up before it looks', async () => {
  const { g, T } = boot((g) => {
    g.me = 'Helperguy';
    g.Character.name = 'Helperguy';
    g.offer({ id: 15, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 8 * S });
  });
  live(T);
  assert.strictEqual(T._.myRank(), 1);
  assert.strictEqual(T._.snipeWindow(), 6);
  T._.addPick(T._.parseOffer(g.raw(g.offers[15])), 500, 'snipe', true);
  g.watch.add(15);
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0);
  skew += 3 * S;
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 1);
  skew = 0;
});

test('money: bank only by default; bank-then-cash uses cash when the bank is short; the total cap counts leading bids', async () => {
  const { g, T } = boot((g) => {
    g.Character.deposit = 100;
    g.offer({ id: 16, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 5 * S });
    g.offer({ id: 17, itemId: 51002000, start: 250, current: 300, bidder: 'Mainguy', endAt: Date.now() + DAY });
    g.myBids.add(17);
  });
  live(T);
  T._.addPick(T._.parseOffer(g.raw(g.offers[16])), 500, 'snipe', true);
  g.watch.add(16);
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0);
  assert.match(T.state.picks[16].status, /not enough money: \$309 needed, \$100 in the bank \(bank only\)/);
  T.state.settings.payFrom = 'bankcash';
  T.state.settings.totalCap = 500; // $300 held in offer 17 + $309 > $500
  await T._.actOnPicks();
  assert.match(T.state.picks[16].status, /total cap: \$300 held in your leading bids \+ \$309 is over \$500/);
  T.state.settings.totalCap = 1000;
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 1);
  assert.strictEqual(bids(g)[0][3].bidtype, 0, 'cash');
});

test('buy-now: a bid that would reach the buy-now price buys at that price; "Buy now if within cap" buys at once', async () => {
  const { g, T } = boot((g) => {
    g.offer({ id: 18, itemId: 51001000, start: 300, current: 990, buyNow: 1000, bidder: 'Rival', endAt: Date.now() + 5 * S });
    g.offer({ id: 19, itemId: 51003000, start: 100, current: 0, buyNow: 700, endAt: Date.now() + 3 * DAY });
  });
  live(T);
  T._.addPick(T._.parseOffer(g.raw(g.offers[18])), 1200, 'snipe', true);
  T._.addPick(T._.parseOffer(g.raw(g.offers[19])), 800, 'buynow', true);
  g.watch.add(18);
  g.watch.add(19);
  await T._.readMine('all');
  await T._.actOnPicks();
  const amounts = bids(g).map((c) => [c[3].market_offer_id, c[3].bid]);
  assert.deepStrictEqual(amounts, [[18, 1000], [19, 700]]);
  assert.strictEqual(T.state.picks[18].done, 'won');
  assert.strictEqual(T.state.picks[19].done, 'won');
  assert.match(newsText(T), /Won 1× Boatswain's chest for \$700 from Sellerman\. Pick it up at the market in Far Town \(00:33:20 away\)/);
});

test('keep on top: bids again as soon as you are outbid, days before the end', async () => {
  const { g, T } = boot((g) => g.offer({ id: 20, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 3 * DAY }));
  live(T);
  T._.addPick(T._.parseOffer(g.raw(g.offers[20])), 400, 'top', true);
  g.watch.add(20);
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 1);
});

test('the game\'s outbid telegrams: what you bid, the offer now or the buy-now sale, and what came back where', async () => {
  const { g, T } = boot((g) => {
    g.messages = [
      { id: 501, subject: 'You were outbid: (1) Boatswain\'s chest' },
      { id: 500, subject: 'You were outbid: (1) Highlander\'s chest' },
      { id: 400, subject: 'Hello from a friend' },
    ];
    g.posts = { 500: TG_OUTBID, 501: TG_SOLD, 400: 'hi' };
    g.offer({ id: 21, itemId: 51001000, start: 300, current: 300, bidder: 'Mainguy', endAt: Date.now() + DAY });
    g.offer({ id: 22, itemId: 51003000, start: 300, current: 350, bidder: 'Mainguy', endAt: Date.now() + DAY });
  });
  const a = T._.parseOutbid(TG_OUTBID);
  assert.deepStrictEqual(a, { yours: 310, count: 1, item: "Highlander's chest", current: 315, soldFor: 0, cashBack: 0, bankBack: 310 });
  const b = T._.parseOutbid(TG_SOLD);
  assert.strictEqual(b.soldFor, 45000);
  assert.strictEqual(b.bankBack, 360);
  T._.addPick(T._.parseOffer(g.raw(g.offers[21])), 400, 'top', true);
  T._.addPick(T._.parseOffer(g.raw(g.offers[22])), 400, 'snipe', true);
  await T._.readTelegrams();
  const n = newsText(T);
  assert.match(n, /Outbid on 1× Highlander's chest: your \$310, the offer now \$315\. Paid back: \$310 back to your bank account\. Cap \$400, Keep on top\./);
  assert.match(n, /Outbid on 1× Boatswain's chest: someone paid the buy-now price, \$45,000\. Your \$360 came back: \$360 back to your bank account\./);
  assert.doesNotMatch(n, /Hello from a friend/);
  assert.strictEqual(T.state.picks[22].done, 'lost');
  assert.strictEqual(T.state.picks[21].mine, false);
  assert.strictEqual(T._.caches.refreshAt, 0, 'reads the offer again at once');
  // read once only
  const opened = g.calls.filter((c) => c[2] === 'get_message').length;
  await T._.readTelegrams();
  assert.strictEqual(g.calls.filter((c) => c[2] === 'get_message').length, opened);
  // the buy-now sale went into the prices
  assert.strictEqual(T._.priceInfo(51003).soldTypical, 45000);
});

test('buy-now tab: buys a listing under your limit from the bank, not from your own characters, within the day cap', async () => {
  const { g, T } = boot((g) => {
    g.offer({ id: 30, itemId: 51002000, buyNow: 900, endAt: Date.now() + DAY });
    g.offer({ id: 31, itemId: 51002000, buyNow: 800, seller: 'Helperguy', endAt: Date.now() + DAY });
    g.offer({ id: 32, itemId: 51002000, buyNow: 1200, endAt: Date.now() + DAY });
    g.offer({ id: 33, itemId: 51002000, buyNow: 950, endAt: Date.now() + DAY });
  });
  live(T, { dayBuyCap: 1000, huntOn: true });
  T.state.hunt.push({ pattern: 'holiday 2022 chest', max: 1000, on: true });
  await T._.hunt();
  const b = bids(g).map((c) => [c[3].market_offer_id, c[3].bid, c[3].bidtype]);
  assert.deepStrictEqual(b, [[30, 900, 1]], 'the cheapest one; 33 would go over the day cap; 31 is yours; 32 is over the limit');
  assert.match(newsText(T), /Bought 1× Holiday 2022 chest at buy-now for \$900 from your bank account \(seller Sellerman\)/);
  assert.match(logText(T), /daily buy-now cap has \$100 left/);
  await T._.hunt();
  assert.strictEqual(bids(g).length, 1, 'never twice');
});

test('ended auctions: won with where to pick it up, lost with the price; never a pick-up request', async () => {
  const { g, T } = boot((g) => {
    g.offer({ id: 40, itemId: 51001000, start: 300, current: 310, bidder: 'Mainguy', endAt: Date.now() + 2 * S });
    g.offer({ id: 41, itemId: 51002000, start: 300, current: 700, bidder: 'Rival', endAt: Date.now() + 2 * S });
    g.myBids.add(40);
    g.myBids.add(41);
  });
  live(T);
  await T._.readMine('all');
  T.state.picks[41].cap = 500;
  T.state.picks[41].myBid = 450;
  skew += 3 * S;
  await T._.readMine('all');
  assert.strictEqual(T.state.picks[40].done, 'won');
  assert.strictEqual(T.state.picks[41].done, 'lost');
  const n = newsText(T);
  assert.match(n, /Won 1× Highlander's chest for \$310 from Sellerman\. Pick it up at the market in Far Town/);
  assert.match(n, /Lost 1× Holiday 2022 chest: it went for \$700 to Rival \(your cap was \$500\)/);
  assert.ok(!g.calls.some((c) => /^(fetch|fetch_all|putup|offtake)$/.test(c[2])), 'never picks up, lists or withdraws');
  skew = 0;
});

test('timing: every second in the last seconds, 5 s in the last 90 s, 20 s in the last 10 minutes', async () => {
  const { g, T } = boot((g) => g.offer({ id: 50, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 12 * S }));
  T._.addPick(T._.parseOffer(g.raw(g.offers[50])), 400, 'snipe', true);
  assert.strictEqual(T._.nextDelay(), 1000);
  T.state.picks[50].endAt = Date.now() + 60 * S;
  assert.strictEqual(T._.nextDelay(), 5000);
  T.state.picks[50].endAt = Date.now() + 5 * MIN;
  assert.strictEqual(T._.nextDelay(), 20000);
  T.state.picks[50].endAt = Date.now() + 3 * DAY;
  assert.strictEqual(T._.nextDelay(), 60000);
  T.state.picks[50].cap = 0; // no cap: not defended, no fast reads
  T.state.picks[50].endAt = Date.now() + 5 * S;
  assert.strictEqual(T._.nextDelay(), 60000);
});

test('one cycle in the last seconds reads both lists and bids; it reads the market every second, not more', async () => {
  const { g, T } = boot((g) => g.offer({ id: 51, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 9 * S }));
  live(T);
  T.state.settings.tgOn = false;
  T._.addPick(T._.parseOffer(g.raw(g.offers[51])), 400, 'snipe', true);
  g.watch.add(51);
  await T._.cycle();
  const reads = g.calls.filter((c) => /^(fetch_bids|get_watchlist)$/.test(c[2])).length;
  assert.strictEqual(reads, 2);
  assert.strictEqual(bids(g).length, 1);
});

test('a pick the game would not put on its watch list is found with the market search', async () => {
  const { g, T } = boot((g) => {
    g.noWatch = true;
    g.offer({ id: 52, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 8 * S });
  });
  live(T);
  await T._.watchOffer(T._.parseOffer(g.raw(g.offers[52])), 400, 'snipe');
  assert.match(logText(T), /did not put it on its watch list/);
  T.state.settings.tgOn = false;
  await T._.cycle();
  assert.ok(g.calls.some((c) => c[2] === 'search'));
  assert.strictEqual(bids(g).length, 1);
});

test('a refused bid is logged and read again; nuggets going down turns live bidding off', async () => {
  const { g, T } = boot((g) => g.offer({ id: 53, itemId: 51001000, start: 300, current: 302, bidder: 'Rival', endAt: Date.now() + 5 * S }));
  live(T);
  T._.addPick(T._.parseOffer(g.raw(g.offers[53])), 400, 'snipe', true);
  g.watch.add(53);
  g.bidError = 'The auction is over.';
  await T._.readMine('all');
  await T._.actOnPicks();
  assert.match(T.state.picks[53].status, /refused: The auction is over/);
  g.bidError = '';
  g.eatNuggets = true;
  T.state.picks[53].lastBidAt = 0;
  await T._.actOnPicks();
  assert.strictEqual(T.state.settings.live, false);
  assert.match(newsText(T), /Nuggets went from 5 to 4 right after a bid\. Live bidding is OFF/);
});

test('prices: shop values from the game, buy-now prices and sales seen, shared between characters', async () => {
  const { g, T } = boot((g) => {
    g.offer({ id: 60, itemId: 2101000, count: 4, buyNow: 40, endAt: Date.now() + DAY });
    g.offer({ id: 61, itemId: 2101000, count: 1, buyNow: 12, endAt: Date.now() + DAY });
  });
  await T._.search('grain', 1);
  await T._.search('grain', 1); // the same offers twice count once
  const p = T._.priceInfo(2101);
  assert.strictEqual(p.shop, 12);
  assert.strictEqual(p.shopPays, 5);
  assert.strictEqual(p.bnN, 2);
  assert.strictEqual(p.bnLow, 10);
  const text = T._.ecoExport();
  const second = boot(null, false).T; // another character, an empty list
  for (const k of Object.keys(store)) if (/TWAH:eco/.test(k)) delete store[k];
  second._.load();
  assert.strictEqual(second._.priceInfo(2101).bnN, 0);
  assert.strictEqual(second._.ecoImport(text), 2);
  assert.strictEqual(second._.priceInfo(2101).bnN, 2);
  assert.strictEqual(second._.ecoImport(text), 0, 'nothing twice');
});

test('your other character\'s own auctions are never bid on (names typed in Settings, any capitals)', async () => {
  const { g, T } = boot((g) => {
    g.offer({ id: 80, itemId: 51001000, start: 600, current: 650, buyNow: 700, seller: 'HELPERGUY', bidder: 'Rival', endAt: Date.now() + 5 * S });
    g.myBids.add(80);
  });
  assert.strictEqual(T.state.settings.chars, '', 'nobody is listed until you type the names');
  Object.assign(T.state.settings, { live: true, totalCap: 10000, chars: 'Mainguy, Helperguy' });
  assert.ok(T._.isPartner('helperguy'));
  await T._.readMine('all');
  T.state.picks[80].cap = 5000;
  T.state.picks[80].mode = 'top';
  await T._.actOnPicks();
  assert.strictEqual(bids(g).length, 0);
  assert.match(T.state.picks[80].status, /offered by HELPERGUY \(yours\): bid on it by hand/);
});

// ---------------------------------------------------------------- selling (the Sell tab)
const req = (type, id, count) => ({ solved: false, jsInfo: { type, id, count } });
// a bag with products, recipes and clothes of every kind
function bag(g) {
  const d = g.d;
  d(20000000, 'Recipe: Berry pie', { type: 'recipe', profession_id: 1, sell_price: 10, resources: [{ item: 2102000, count: 2 }] });
  d(20001000, 'Recipe: Jam', { type: 'recipe', profession_id: 1, sell_price: 12 });
  d(20050000, 'Recipe: Horseshoe', { type: 'recipe', profession_id: 2, sell_price: 40, price: 80 });
  d(2102000, 'Berries', { sell_price: 2, price: 5 });
  d(2115000, 'Feathers', { sell_price: 30, price: 60 });
  d(2104000, 'Union flag', { sell_price: 5, price: 12 });
  d(2130000, 'Coffee', { usetype: 'use', sell_price: 6, price: 15 });
  d(3010000, 'Cowboy hat', { type: 'head', level: 10, set: 'set_cowboy', set_name: 'Cowboy set', sell_price: 40, price: 90 });
  d(3020000, 'Duelist hat', { type: 'head', level: 25, set: 'set_duel', set_name: 'Duelist set', sell_price: 200, price: 450 });
  d(3030000, 'Old shoes', { type: 'foot', level: 3, sell_price: 3, price: 8 });
  d(3031000, 'Good shoes', { type: 'foot', level: 22, sell_price: 50, price: 120 });
  d(3040000, 'Fine pistol', { type: 'right_arm', level: 60, sub_type: 'shot', sell_price: 900 });
  Object.assign(g.bag, { 20000000: 1, 20001000: 1, 20050000: 1, 2102000: 20, 2115000: 13, 2104000: 2, 2130000: 3, 3010000: 2, 3020000: 2, 3030000: 1, 3040000: 1 });
  g.worn = { foot: 3031000, head: 3020000 };
  g.learned = [20001000];
  g.quests = [{ id: 1, title: 'Flags', requirements: [req('inventory_changed', 2104000, 2)] }];
}
const row = (T, name) => T._.sellRows().find((r) => r.name === name);
// nothing is ticked until you tick it: tick every row (as "Tick" with the All filter does)
const tickAll = (T) => T._.sellRows().forEach((r) => (T.state.sell[r.base] = Object.assign(T.state.sell[r.base] || {}, { on: true })));
const kept = (T, name) => (T._.caches.sorted.kept.find((e) => e.name === name) || {}).why;

test('sorting: quest items, your recipes\' ingredients and usable things stay; spare products, other and known recipes go', async () => {
  const { T } = boot(bag);
  await T._.scan(true);
  assert.match(kept(T, 'Union flag'), /a quest needs it/);
  assert.match(kept(T, 'Berries'), /crafting \(Berry pie\)/);
  assert.match(kept(T, 'Coffee'), /usable/);
  assert.match(kept(T, 'Recipe: Berry pie'), /^recipe$/);
  assert.strictEqual(row(T, 'Feathers').count, 10, '3 kept');
  assert.match(row(T, 'Feathers').why, /no quest or recipe of yours needs it \(3 kept\)/);
  assert.match(row(T, 'Recipe: Horseshoe').why, /another profession/);
  assert.match(row(T, 'Recipe: Jam').why, /you know this recipe already/);
});

test('sorting: a second copy of a set piece goes; an upgradeable piece you wear keeps 3 copies; later pieces stay', async () => {
  const { g, T } = boot((g) => {
    bag(g);
    g.bag[3020000] = 4; // worn + 4 in the bag = 5 copies of an upgradeable (level 25) piece
  });
  await T._.scan(true);
  const cow = row(T, 'Cowboy hat');
  assert.strictEqual(cow.count, 1);
  assert.match(cow.why, /extra copy of a set piece \(Cowboy set, one kept\)/);
  const duel = row(T, 'Duelist hat');
  assert.strictEqual(duel.count, 2, '5 copies, 3 kept to upgrade');
  assert.match(duel.why, /3 copies kept to upgrade it/);
  assert.match(row(T, 'Old shoes').why, /levelled out: level 3, you wear Good shoes \(level 22\)/);
  assert.match(kept(T, 'Fine pistol'), /for later \(level 60\)/);
  // with only 2 in the bag, none of the Duelist hats can go
  g.bag[3020000] = 2;
  T._.caches.sorted = T._.classify();
  assert.ok(!row(T, 'Duelist hat'));
  assert.match(kept(T, 'Duelist hat'), /3 copies kept to upgrade it/);
});

test('sorting next to TW AutoFarm: its upgrade copies, kept items and stock list count', async () => {
  const { T } = boot((g) => {
    bag(g);
    g.bag[3020000] = 4;
    g.TWAF = { state: { settings: {}, keepItems: { 2115: true }, materials: [], questItems: {} }, _: { upSpare: (x) => (Math.floor(x.itemId / 1000) === 3020 ? 1 : null) } };
  });
  await T._.scan(true);
  assert.strictEqual(row(T, 'Duelist hat').count, 1, 'AutoFarm says 1 is spare');
  assert.match(row(T, 'Duelist hat').why, /AutoFarm keeps copies to upgrade it/);
  assert.match(kept(T, 'Feathers'), /kept in AutoFarm/);
  assert.strictEqual(row(T, 'Cowboy hat').count, 1, 'not an upgrade target: the extra goes');
});

test('prices: what it went for, else under the cheapest buy-now seen, else halfway; never under the shop', async () => {
  const { g, T } = boot((g) => {
    bag(g);
    g.offer({ id: 90, itemId: 2115000, count: 1, buyNow: 45, endAt: Date.now() + DAY });
  });
  await T._.scan(true);
  assert.strictEqual(row(T, 'Recipe: Horseshoe').unit, 60, 'halfway from $40 to $80');
  assert.match(row(T, 'Recipe: Horseshoe').basis, /50% from what the shop pays/);
  await T._.checkPrices(40);
  assert.strictEqual(row(T, 'Feathers').unit, 44);
  assert.match(row(T, 'Feathers').basis, /\$1 under the cheapest buy-now seen \(\$45\)/);
  T._.ecoSold(2115, 'Feathers', 52, 'x1');
  T._.caches.sorted = T._.classify();
  assert.strictEqual(row(T, 'Feathers').unit, 52);
  T._.ecoSold(3030, 'Old shoes', 1, 'x2');
  T._.caches.sorted = T._.classify();
  assert.strictEqual(row(T, 'Old shoes').unit, 4, 'the shop pays $3: + $1');
  assert.ok(g.calls.filter((c) => c[2] === 'search').length >= 5);
});

test('selling: only in your home town; everyone, 5 days, auctions from the shop value + $10; cheap things to the shop', async () => {
  const { g, T } = boot(bag);
  await T._.scan(true);
  assert.strictEqual(row(T, 'Old shoes').where, 'shop', '$4 on the market minus the fee is less than the $3 the shop pays');
  assert.strictEqual(row(T, 'Feathers').where, 'market');
  assert.ok(T._.sellRows().every((r) => !r.on), 'nothing is ticked until you tick it');
  assert.deepStrictEqual(await T._.sellNow(), { listed: 0, sold: 0 });
  tickAll(T);
  g.Character.position = { x: 1, y: 1 };
  await assert.rejects(() => T._.sellNow(), /go to Hometown first/);
  assert.strictEqual(g.putups.length + g.shopSells.length, 0);
  g.Character.position = { x: 100, y: 100 };
  const r = await T._.sellNow();
  assert.deepStrictEqual(r, { listed: 3, sold: 2 }, "Feathers, Horseshoe, Cowboy hat on the market; Jam and Old shoes to the shop");
  const f = g.putups.find((p) => p.item_id === 2115000);
  assert.deepStrictEqual(f, { town_id: 55, item_id: 2115000, itemcount: 10, auctioncount: 1, sellrights: 2, auctionlength: 5, description: '', direction: 'SELL', bidtype: 0, maxprice: 450, auctionprice: 310 });
  assert.deepStrictEqual(g.shopSells.find((x) => x[1] === 3030000), ['building_tailor', 3030000, 1]);
  assert.ok(T.state.stage > 0, 'the market level is learned from the fee');
  assert.match(newsText(T), /Sold off at Hometown: \d+ listed on the market, \d+ sold to the shop/);
  assert.match(logText(T), /Listed 10× Feathers at the Hometown market for everyone, 5 days: auction from \$310, buy-now \$450/);
});

test('selling: your changes (untick, count, price, shop) and the days and buy-now-only setting are used', async () => {
  const { g, T } = boot(bag);
  await T._.scan(true);
  Object.assign(T.state.settings, { sellDays: '2', sellAuction: false });
  tickAll(T);
  Object.assign(T.state.sell[2115], { count: 4, unit: 70 });
  T.state.sell[20050].on = false;
  T.state.sell[3010].where = 'shop';
  await T._.sellNow();
  const f = g.putups.find((p) => p.item_id === 2115000);
  assert.strictEqual(f.itemcount, 4);
  assert.strictEqual(f.maxprice, 280);
  assert.strictEqual(f.auctionlength, 2);
  assert.ok(!('auctionprice' in f));
  assert.ok(!g.putups.some((p) => p.item_id === 20050000), 'unticked');
  assert.ok(g.shopSells.some((x) => x[1] === 3010000), 'to the shop as you picked');
});

test('town members only: not before it is known; learned from your own listing; then used', async () => {
  const { g, T } = boot(bag);
  await T._.scan(true);
  T.state.settings.sellTo = 'town';
  tickAll(T);
  assert.strictEqual(T._.rightsValue(), null);
  await assert.rejects(() => T._.sellNow(), /town members only" is not known yet/);
  assert.strictEqual(g.putups.length, 0);
  // you list one by hand in the game's market window, set to town members
  T.state.learn = { on: true, seen: null };
  await new Promise((r) => globalThis.Ajax.remoteCall('building_market', 'putup', { town_id: 55, item_id: 2102000, itemcount: 1, sellrights: 1, direction: 'SELL' }, r));
  assert.strictEqual(T.state.learn.seen.value, 1);
  T._.answerLearn(true);
  assert.strictEqual(T._.rightsValue(), 1);
  g.putups.length = 0;
  await T._.scan(true);
  tickAll(T);
  await T._.sellNow();
  assert.ok(g.putups.length > 0 && g.putups.every((p) => p.sellrights === 1));
});

test('filters: clothes, weapons (guns), products, recipes, potions, set pieces; search and sort; buttons act on what is shown', async () => {
  const { T } = boot((g) => {
    bag(g);
    g.d(2160000, 'Health potion', { usetype: 'use', sell_price: 20, price: 50 });
    g.d(3060000, 'Old rifle', { type: 'right_arm', level: 5, sub_type: 'shot', sell_price: 25, price: 60 });
    g.d(3061000, 'Good rifle', { type: 'right_arm', level: 20, sub_type: 'shot', sell_price: 90, price: 200 });
    Object.assign(g.bag, { 2160000: 8, 3060000: 1 });
    g.worn.right_arm = 3061000;
  });
  await T._.scan(true);
  const cats = Object.fromEntries(T._.sellRows().map((r) => [r.name, r.cat]));
  assert.deepStrictEqual(cats, { Feathers: 'products', 'Recipe: Horseshoe': 'recipes', 'Recipe: Jam': 'recipes', 'Cowboy hat': 'clothes', 'Old shoes': 'clothes', 'Old rifle': 'weapons', 'Health potion': 'usable' });
  assert.strictEqual(row(T, 'Health potion').count, 3, '5 kept');
  assert.match(row(T, 'Health potion').why, /potion, food, buff or box: 5 kept/);
  assert.ok(row(T, 'Old rifle').shot);
  T.state.ui.sellCat = 'clothes';
  assert.deepStrictEqual(T._.shownRows().map((r) => r.name).sort(), ['Cowboy hat', 'Old shoes']);
  T.state.ui.sellCat = 'sets';
  assert.deepStrictEqual(T._.shownRows().map((r) => r.name), ['Cowboy hat']);
  T.state.ui.sellCat = 'all';
  T.state.ui.sellQ = 'rifle';
  assert.deepStrictEqual(T._.shownRows().map((r) => r.name), ['Old rifle']);
  T.state.ui.sellQ = 'another profession'; // a reason works too
  assert.deepStrictEqual(T._.shownRows().map((r) => r.name), ['Recipe: Horseshoe']);
  T.state.ui.sellQ = '';
  T.state.ui.sellSort = 'name';
  assert.strictEqual(T._.shownRows()[0].name, 'Cowboy hat');
  // 1 of each to start with
  T.state.settings.sellQty = 'one';
  assert.strictEqual(row(T, 'Feathers').count, 1);
  assert.strictEqual(row(T, 'Health potion').count, 1);
  T.state.settings.sellQty = 'all';
  assert.strictEqual(row(T, 'Feathers').count, 10);
  // potions stay when you don't want them offered
  T.state.settings.offerUsable = false;
  T._.caches.sorted = T._.classify();
  assert.ok(!row(T, 'Health potion'));
});

test('pick up: only in your home town; Keep takes an item off the list; AutoFarm\'s selling can be handed over', async () => {
  const { g, T } = boot((g) => {
    bag(g);
    g.TWAF = { state: { settings: { sellSpareGear: 'market', marketSell: true, autoSell: true, sellRecipes: true }, keepItems: {}, materials: [], questItems: {} }, _: {} };
  });
  g.Character.position = { x: 1, y: 1 };
  await assert.rejects(() => T._.pickUp(), /only in your home town/);
  g.Character.position = { x: 100, y: 100 };
  assert.strictEqual(await T._.pickUp(), 70);
  await T._.scan(true);
  T._.keepIt(2115, true);
  assert.ok(!row(T, 'Feathers'));
  assert.strictEqual(T._.otherSellers().length, 4);
  T._.handSelling();
  assert.deepStrictEqual(g.TWAF.state.settings, { sellSpareGear: 'off', marketSell: false, autoSell: false, sellRecipes: false });
  assert.strictEqual(T._.otherSellers().length, 0);
});

test('saved per character: picks, caps and settings survive a reload; practice is the default', async () => {
  const { g, T } = boot((g) => g.offer({ id: 70, itemId: 51001000, start: 300, endAt: Date.now() + DAY }));
  assert.strictEqual(T.state.settings.live, false);
  assert.strictEqual(T.state.settings.payFrom, 'bank');
  assert.strictEqual(T.state.settings.totalCap, 0);
  T._.addPick(T._.parseOffer(g.raw(g.offers[70])), 450, 'snipe', true);
  T._.save(true);
  const again = boot(null, true).T;
  assert.strictEqual(again.state.picks[70].cap, 450);
});

(async () => {
  let ok = 0;
  for (const t of tests) {
    try {
      skew = 0;
      await t.fn();
      ok++;
      console.log('ok   ' + t.name);
    } catch (e) {
      console.log('FAIL ' + t.name + '\n     ' + (e && e.stack ? e.stack.split('\n').slice(0, 5).join('\n     ') : e));
    }
  }
  console.log('\n' + ok + '/' + tests.length + ' passed');
  process.exit(ok === tests.length ? 0 : 1);
})();
