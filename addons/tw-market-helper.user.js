// ==UserScript==
// @name         TW Market Helper - sell what you don't need, auctions and sniping
// @namespace    twah.local
// @version      2.1.0
// @description  Sorts your bag into what quests, crafting, your sets and upgrades still need and what can go, with a price for each, and sells what you tick in one go: on your home-town market (town members or everyone, the days you pick) or to the shop. Shows the market with shop prices and what items really sell for. Watches your auctions and bids again in the last seconds, never above your cap; buys under your buy-now limits; reads the game's "You were outbid" telegrams. An add-on for TW AutoFarm, or on its own.
// @include      https://*.the-west.*/game.php*
// @include      http://*.the-west.*/game.php*
// @match        https://*.the-west.net/game.php*
// @exclude      https://classic.the-west.net*
// @homepageURL  https://github.com/opsecfreak/tw-autofarm/blob/main/docs/MARKET-HELPER.md
// @supportURL   https://github.com/opsecfreak/tw-autofarm/issues
// @updateURL    https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/addons/tw-market-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/addons/tw-market-helper.user.js
// @grant        none
// @run-at       document-end
// ==/UserScript==

// Runs inside the game page so it can use the game's own objects (Character, Bag, Wear, ItemManager, Ajax, GameMap,
// the best-items calculator) and the requests the game's own windows send (building_market search / fetch_bids /
// get_watchlist / to_watchlist / bid / putup / fetch_all, the shops' sell, the quest log, crafting). It picks things
// up only at your home-town market while you stand in it (picking up from another town costs nuggets).
// The bag sorting comes from TW Item Manager 1.0.0 (branch item-manager); the selling, the auctions and the prices are
// this script's own. It runs alone or next to TW AutoFarm, whose kept items, stock list and upgrade copies it respects.
// 2.1.0: a wider panel you can resize; Sell tab filters (clothes, weapons, horses, products, recipes, potions / food /
// boxes, set pieces), search and sort, buttons for what the filter shows, "1 of each"; nothing is ticked until you
// tick it; potions, food and boxes above a keep count can go too.
(function (main) {
  if (typeof window !== 'undefined' && window.__TWAH_TEST__) {
    window.__TWAH_MAIN__ = main; // the test harness calls it directly
    return;
  }
  var s = document.createElement('script');
  s.type = 'text/javascript';
  s.textContent = '(' + main.toString() + ')();';
  (document.body || document.head || document.documentElement).appendChild(s);
  s.parentNode.removeChild(s);
})(function twahMain() {
  'use strict';
  const TEST = !!window.__TWAH_TEST__;
  if (window.TWAH && window.TWAH.version && !TEST) return; // already running in this page
  const VERSION = '2.1.0';

  const DEFAULTS = {
    live: false, // false = practice: it says what it would bid, and bids nothing
    chars: '', // if you play more than one character on this world (see the warning in the docs): their names, the main one first. They never bid against each other
    payFrom: 'bank', // 'bank' (bank account only), 'bankcash' (bank, else cash), 'cash'
    totalCap: 0, // your leading bids together hold at most this much (0 = not set: no bids)
    dayBuyCap: 0, // buy-now purchases (Buy-now tab) a day at most, in dollars (0 = none)
    raiseBy: 5, // a new bid is the current offer + this, or + raisePct %, whichever is more (never above your cap)
    raisePct: 2,
    snipeSec: 10, // "Snipe" bids only in the last this many seconds, checking every second
    laterSnipeSec: 6, // a character that isn't first in your list waits until this (so two of yours never bid at once)
    refreshSec: 60, // how often your bids and watch list are read when nothing ends soon
    tgOn: true, // read the game's "You were outbid" telegrams
    tgSec: 60,
    huntOn: false, // Buy-now tab: look for listings under your limits
    huntSec: 120,
    searchPages: 3, // pages a search reads (the market sends 10 or so offers a page)
    notify: true, // a message in the game when something happens
    sound: false,
    // selling
    sellTo: 'all', // who may buy what you list: 'all' (everyone) or 'town' (town members only)
    townRights: '', // the value the market sends for "town members only": learned from a listing of yours ('' = not known)
    sellDays: 5, // days a listing runs (1-7)
    sellAuction: true, // an auction from the shop value + $10, with your price as the buy-now price (else buy-now only)
    pricePct: 50, // with no market prices seen: 0 = what the shop pays, 100 = what the shop charges
    keepProducts: 3, // of each product nothing needs, keep this many
    keepUpgrade: 3, // copies kept of an upgradeable piece you wear or a set of yours uses (TW AutoFarm's own count wins when it runs)
    otherRecipes: true, // offer recipes for another profession
    knownRecipes: true, // offer recipes you already know
    sellNewerUnused: false, // offer clothes no set of yours uses that are as new as what you wear
    sellLoneSetPieces: false, // offer set pieces no set of yours uses (kept by default: set bonuses)
    duelStyle: 'auto', // for the duel sets it protects: 'auto' (from the weapon in your hand), 'melee', 'shooter'
    sellQty: 'all', // how many of each to start with: 'all' (every spare one) or 'one'
    offerUsable: true, // potions, food, buffs and boxes above keepUsable can go (shown under their own filter)
    keepUsable: 5, // of each potion, food, buff or box, keep this many
  };
  // The Sell tab's filters.
  const CATS = [
    ['all', 'All'],
    ['clothes', 'Clothes'],
    ['weapons', 'Weapons'],
    ['horses', 'Horses'],
    ['products', 'Products'],
    ['recipes', 'Recipes'],
    ['usable', 'Potions, food, boxes'],
    ['sets', 'Set pieces'],
  ];
  const CAT_NAME = { clothes: 'clothes', weapons: 'weapon', horses: 'horse', products: 'product', recipes: 'recipe', usable: 'usable' };
  function catOf(e) {
    if (e.type === 'recipe') return 'recipes';
    if (/^(head|neck|body|belt|pants|foot)$/.test(e.type)) return 'clothes';
    if (e.type === 'right_arm' || e.type === 'left_arm') return 'weapons';
    if (e.type === 'animal') return 'horses';
    if (e.kind === 'usable') return 'usable';
    return 'products';
  }
  const inCat = (e, cat) => !cat || cat === 'all' || (cat === 'sets' ? !!e.isSet : catOf(e) === cat);
  // ---- selling (the sorting comes from TW Item Manager 1.0.0)
  const GEAR = ['head', 'neck', 'body', 'right_arm', 'left_arm', 'belt', 'pants', 'foot', 'animal'];
  // Skill weights for the sets it works out (the same ones TW AutoFarm uses).
  const DUEL_W = {
    melee: 'punch:1.5, aim:1, dodge:1, tactic:1, appearance:1, health:1, tough:0.7, reflex:0.5',
    shooter: 'shot:1.5, aim:1, dodge:1, tactic:1, appearance:1, health:1, reflex:0.7, tough:0.5',
  };
  const BUILD_W = 'build:3, repair:1, leadership:1';
  const ADV_W = 'health:1, dodge:1, tough:1, reflex:1, aim:1, shot:1, hide:0.5, leadership:0.5';
  // Recipe item ids per profession (TW-Calc's list; the Field cook is known). Their ingredients are kept even before
  // you learn the recipe.
  const RECIPES = {
    1: [
      20000000, 20001000, 20002000, 20083000, 20084000, 20085000, 20086000, 20003000, 20004000, 52031000, 52515000, 52522000, 53342000, 53346000,
      20005000, 20006000, 20007000, 52875000, 20008000, 20009000, 20010000, 20011000, 20012000, 20013000, 20014000, 20015000, 20016000, 20017000,
      20116000, 20018000, 20134000, 20019000, 20096000, 20120000, 20124000, 20097000, 20098000, 20135000, 20099000, 20100000, 20136000, 51622000,
      51617000, 51621000, 51619000, 51620000, 51618000, 52524000, 53942000, 54383000, 54516000, 54517000, 54518000, 54519000, 54520000, 54623000,
      54830000,
    ],
  };
  // Never offered, whatever they are: premium, nuggets, bonds, tickets, resets.
  const KEEP_ITEM = /automat|premium|\bvip\b|nugget|\bbonds?\b|\bupb\b|lottery|ticket|reskill|reset|character/i;
  const EVERYONE = 2; // the market's "who may buy" value for everyone (the one TW AutoFarm uses)

  const MODES = { snipe: 'Snipe (last seconds)', top: 'Keep on top', buynow: 'Buy now if within cap', off: 'Watch only' };
  const OUTBID_SUBJECT = /^\s*You were outbid:/i;
  const MARKET_SUBJECT = /outbid|auction|market|was sold|you bought|you sold|won the/i;

  // ---------------------------------------------------------------- small helpers
  const now = () => Date.now();
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const baseId = (id) => {
    id = Number(id) || 0;
    return id >= 100000 ? Math.floor(id / 1000) : id;
  };
  const fullId = (id) => {
    id = Number(id) || 0;
    return id >= 100000 ? id : id * 1000;
  };
  const pad2 = (n) => String(n).padStart(2, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtWhen = (t) => {
    const d = new Date(t);
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  };
  const fmtLeft = (ms) => {
    if (!(ms > 0)) return 'ended';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d) return d + 'd ' + h + 'h';
    if (h) return h + 'h ' + pad2(m) + 'm';
    return m + ':' + pad2(s % 60);
  };
  const fmtWalk = (sec) => {
    if (!(sec >= 0) || !isFinite(sec)) return '?';
    const s = Math.round(sec);
    return pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor((s % 3600) / 60)) + ':' + pad2(s % 60);
  };
  const localDate = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
  const money = (n) => '$' + num(n);
  const toNum = (t) => Number(String(t == null ? '' : t).replace(/[^\d.]/g, '')) || 0;
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const strip = (html) =>
    String(html == null ? '' : html)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .trim();
  const oneLine = (t) => strip(t).replace(/\s+/g, ' ');
  const lc = (t) => oneLine(t).toLowerCase();
  const median = (a) => {
    if (!a.length) return 0;
    const b = a.slice().sort((x, y) => x - y);
    const m = Math.floor(b.length / 2);
    return b.length % 2 ? b[m] : Math.round((b[m - 1] + b[m]) / 2);
  };

  // Promise wrapper around the game's own Ajax helpers.
  function ajax(kind, win, action, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          reject(new Error(win + '/' + action + ': no reply'));
        }
      }, timeoutMs || 20000);
      const cb = (resp) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(resp || {});
      };
      try {
        if (kind === 'mode') Ajax.remoteCallMode(win, action, params || {}, cb);
        else Ajax.remoteCall(win, action, params || {}, cb);
      } catch (e) {
        done = true;
        clearTimeout(timer);
        reject(e);
      }
    });
  }
  const errText = (r) => oneLine((r && (r.msg || r.error)) || 'refused') || 'refused';
  const listOf = (r) => {
    if (!r) return [];
    const m = r.msg;
    if (Array.isArray(m)) return m;
    if (m && Array.isArray(m.search_result)) return m.search_result;
    if (m && m.search_result && typeof m.search_result === 'object') return Object.values(m.search_result);
    if (Array.isArray(r.search_result)) return r.search_result;
    if (m && typeof m === 'object' && m.market_offer_id == null) {
      const v = Object.values(m).filter((x) => x && typeof x === 'object' && x.market_offer_id != null);
      if (v.length) return v;
    }
    return [];
  };

  // ---------------------------------------------------------------- game access
  const G = {
    ready() {
      try {
        return typeof Character !== 'undefined' && !!Character.playerId && typeof ItemManager !== 'undefined' && typeof Ajax !== 'undefined';
      } catch (e) {
        return false;
      }
    },
    name: () => oneLine((typeof Character !== 'undefined' && Character.name) || '') || 'this character',
    cash: () => Math.floor(Number(Character.money) || 0),
    bank: () => Math.floor(Number(Character.deposit) || 0),
    nuggets() {
      try {
        const n = Number(Character.nuggets);
        return isFinite(n) && Character.nuggets != null ? n : null;
      } catch (e) {
        return null;
      }
    },
    item(id) {
      try {
        const exact = ItemManager.get(Number(id));
        if (exact && exact.item_id != null && Number(exact.item_id) === Number(id)) return exact;
      } catch (e) {
        /* the full id below */
      }
      try {
        return ItemManager.get(fullId(id)) || null;
      } catch (e) {
        return null;
      }
    },
    itemName(id) {
      const it = G.item(id);
      return it && it.name ? oneLine(it.name) : 'item ' + baseId(id);
    },
    position() {
      try {
        const p = typeof Character.getPosition === 'function' ? Character.getPosition() : Character.position;
        if (p && Number(p.x) && Number(p.y)) return { x: Number(p.x), y: Number(p.y) };
      } catch (e) {
        /* unknown */
      }
      return null;
    },
    wayTime(b) {
      const a = G.position();
      if (!a || !b || !b.x) return NaN;
      try {
        if (typeof GameMap !== 'undefined' && typeof GameMap.calcWayTime === 'function') {
          const v = Number(GameMap.calcWayTime(a, b));
          if (isFinite(v) && v >= 0) return v;
        }
      } catch (e) {
        /* the estimate below */
      }
      try {
        const v = Math.hypot(a.x - b.x, a.y - b.y) * Number(Game.travelSpeed) * Number(Character.speed);
        if (isFinite(v) && v >= 0) return v;
      } catch (e) {
        /* unknown */
      }
      return NaN;
    },
    level: () => Number(Character.level) || 0,
    professionId: () => Number(Character.professionId) || 0,
    bagItems() {
      const out = [];
      try {
        const all = Bag.items_by_id;
        if (!all || typeof all !== 'object') return out;
        for (const k of Object.keys(all)) {
          const bi = all[k];
          if (!bi) continue;
          const item = bi.obj || G.item(k);
          const itemId = Number((item && item.item_id) || k);
          const count = typeof bi.getCount === 'function' ? Number(bi.getCount()) : Number(bi.count);
          if (itemId && count > 0) out.push({ itemId, count, item, inv: bi });
        }
      } catch (e) {
        /* no bag list */
      }
      return out;
    },
    bagCount(id) {
      let n = 0;
      for (const x of G.bagItems()) if (baseId(x.itemId) === baseId(id)) n += x.count;
      return n;
    },
    bagItem(id) {
      try {
        if (typeof Bag.getItemByItemId === 'function') {
          const bi = Bag.getItemByItemId(Number(id)) || Bag.getItemByItemId(fullId(id));
          if (bi) return bi;
        }
      } catch (e) {
        /* the list below */
      }
      const x = G.bagItems().find((y) => Number(y.itemId) === Number(id)) || G.bagItems().find((y) => baseId(y.itemId) === baseId(id));
      return x ? x.inv : null;
    },
    invId(bi) {
      try {
        return Number((bi && (bi.inv_id || (typeof bi.getInvId === 'function' && bi.getInvId()) || (bi.obj && bi.obj.inv_id))) || 0);
      } catch (e) {
        return 0;
      }
    },
    lastInvId() {
      try {
        if (typeof Bag.getLastInvId === 'function') return Number(Bag.getLastInvId()) || 0;
        return Number(Bag.lastInvId || Bag.last_inv_id || 0);
      } catch (e) {
        return 0;
      }
    },
    wornId(slot) {
      try {
        if (typeof Wear === 'undefined') return 0;
        const w = typeof Wear.get === 'function' ? Wear.get(slot) : Wear.wear && Wear.wear[slot];
        if (!w) return 0;
        return Number((w.obj && w.obj.item_id) || w.item_id || (typeof w.getId === 'function' && w.getId()) || 0);
      } catch (e) {
        return 0;
      }
    },
    wearNow() {
      const out = {};
      for (const slot of GEAR) {
        const id = G.wornId(slot);
        if (id) out[slot] = id;
      }
      return out;
    },
    homeTown() {
      try {
        const h = Character.homeTown;
        if (h && Number(h.town_id)) return { id: Number(h.town_id), x: Number(h.x), y: Number(h.y), name: h.name ? oneLine(h.name) : 'your home town' };
      } catch (e) {
        /* none */
      }
      return null;
    },
    inHomeTown() {
      const h = G.homeTown();
      const p = G.position();
      return !!(h && p && p.x === h.x && p.y === h.y);
    },
    jobDef(id) {
      try {
        return JobList.getJobById(Number(id)) || null;
      } catch (e) {
        return null;
      }
    },
    jobName(id) {
      const j = G.jobDef(id);
      return j && j.name ? oneLine(j.name) : 'job ' + id;
    },
    jobIds() {
      try {
        const list = typeof JobList.getSortedJobs === 'function' ? JobList.getSortedJobs('name') : [];
        return (list || []).map((j) => Number(j && (j.id != null ? j.id : j))).filter(Boolean);
      } catch (e) {
        return [];
      }
    },
    message(text, type) {
      if (TEST) return;
      try {
        new UserMessage(text, type || 'hint').show();
      } catch (e) {
        /* no game UI */
      }
    },
  };

  // ---------------------------------------------------------------- state (per character and world) and prices (per world)
  let storeKey = 'TWAH';
  let ecoKey = 'TWAH:eco';
  let lockKey = 'TWAH:lock';
  const TAB_ID = Math.random().toString(36).slice(2, 10);
  let state = null;
  let eco = null;
  const C = { offers: {}, found: {}, results: [], tgAt: 0, huntAt: 0, refreshAt: 0, said: {} };
  const S = () => state.settings;
  function fresh() {
    return { v: 1, settings: Object.assign({}, DEFAULTS), picks: {}, hunt: [], bought: {}, news: [], log: [], tgSeen: {}, tgReady: false, day: { date: '', n: 0 }, keep: {}, sell: {}, listings: [], learn: { on: false, seen: null }, stage: 0, fetchAt: 0, ui: { open: false, tab: 'sell', x: null, y: null, q: 'chest', type: '', pq: '' } };
  }
  function load() {
    try {
      storeKey = 'TWAH:' + location.host + ':' + Character.playerId;
      ecoKey = 'TWAH:eco:' + location.host;
      lockKey = 'TWAH:lock:' + location.host + ':' + Character.playerId;
    } catch (e) {
      /* test or no character yet */
    }
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(storeKey) || 'null');
    } catch (e) {
      saved = null;
    }
    state = fresh();
    if (saved && typeof saved === 'object') {
      Object.assign(state, saved);
      state.settings = Object.assign({}, DEFAULTS, saved.settings || {});
      for (const k of ['picks', 'bought', 'tgSeen', 'day', 'ui', 'keep', 'sell', 'learn']) if (!state[k] || typeof state[k] !== 'object' || Array.isArray(state[k])) state[k] = fresh()[k];
      for (const k of ['hunt', 'news', 'log', 'listings']) if (!Array.isArray(state[k])) state[k] = [];
    }
    try {
      eco = JSON.parse(localStorage.getItem(ecoKey) || 'null');
    } catch (e) {
      eco = null;
    }
    if (!eco || typeof eco !== 'object' || !eco.items) eco = { v: 1, items: {} };
    if (window.TWAH) {
      window.TWAH.state = state;
      window.TWAH.eco = eco;
    }
  }
  let saveTimer = null;
  function save(now_) {
    const write = () => {
      saveTimer = null;
      try {
        localStorage.setItem(storeKey, JSON.stringify(state));
        localStorage.setItem(ecoKey, JSON.stringify(eco));
      } catch (e) {
        /* full or blocked */
      }
    };
    if (now_ || TEST) return write();
    if (!saveTimer) saveTimer = setTimeout(write, 1000);
  }
  function log(m, l) {
    const d = new Date();
    state.log.push({ t: pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()), m, l: l || 'info', at: now() });
    if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
    if (TEST && !window.__TWAH_QUIET__) console.log('[TWAH] ' + m);
    save();
    if (UI.ready && state.ui.open && state.ui.tab === 'log') UI.renderBody(true);
  }
  // Said once per key until the key's text changes (a poll every second would repeat it otherwise).
  function logOnce(key, m, l) {
    if (C.said[key] === m) return;
    C.said[key] = m;
    log(m, l);
  }
  // Something you want to hear about: the News tab, the log, and a message in the game.
  function news(m, l) {
    state.news.unshift({ at: now(), m, l: l || 'info' });
    if (state.news.length > 150) state.news.length = 150;
    log(m, l);
    if (S().notify) G.message(m, l === 'warn' ? 'error' : l === 'good' ? 'success' : 'hint');
    if (S().sound) beep(l === 'warn' ? 330 : 660);
  }
  function beep(freq) {
    if (TEST) return;
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      const ctx = new A();
      const o = ctx.createOscillator();
      o.frequency.value = freq;
      o.connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.25);
    } catch (e) {
      /* no sound */
    }
  }
  function today() {
    const d = localDate(new Date());
    if (state.day.date !== d) state.day = { date: d, n: 0 };
    return state.day;
  }

  // ---------------------------------------------------------------- one game tab only
  function haveLock() {
    if (TEST) return true;
    let l = null;
    try {
      l = JSON.parse(localStorage.getItem(lockKey) || 'null');
    } catch (e) {
      l = null;
    }
    if (l && l.tab !== TAB_ID && now() - l.at < 15000) {
      logOnce('lock', 'Another game tab runs the Market Helper for this character: this tab waits (bids from two tabs would go in twice).', 'warn');
      return false;
    }
    try {
      localStorage.setItem(lockKey, JSON.stringify({ tab: TAB_ID, at: now() }));
    } catch (e) {
      /* blocked */
    }
    C.said.lock = '';
    return true;
  }

  // ---------------------------------------------------------------- your characters
  const charList = () =>
    String(S().chars || '')
      .split(/[,;\n]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  const isMe = (name) => !!name && lc(name) === lc(G.name());
  const isOwn = (name) => !!name && (isMe(name) || charList().some((c) => lc(c) === lc(name)));
  const isPartner = (name) => isOwn(name) && !isMe(name);
  // 0 when this character is first in the list (or the list is empty): it snipes from snipeSec. The others wait to
  // laterSnipeSec, so a bid of the first one shows up before they look.
  const myRank = () => {
    const i = charList().findIndex((c) => isMe(c));
    return i < 0 ? 0 : i;
  };
  const snipeWindow = () => (myRank() > 0 ? Math.min(Number(S().laterSnipeSec) || 6, Number(S().snipeSec) || 10) : Number(S().snipeSec) || 10);

  // ---------------------------------------------------------------- market offers
  function parseOffer(o, at) {
    const t = at || now();
    const known = o.auction_ends_in != null && o.auction_ends_in !== '' && isFinite(Number(o.auction_ends_in));
    const ends = known ? Number(o.auction_ends_in) : null;
    const start = Number(o.auction_price) || 0;
    const cur = Number(o.current_bid) || 0;
    const bn = o.max_price === null || o.max_price === undefined || o.max_price === '' ? 0 : Number(o.max_price) || 0;
    const itemId = Number(o.item_id) || 0;
    return {
      id: Number(o.market_offer_id) || 0,
      itemId,
      base: baseId(itemId),
      name: G.itemName(itemId),
      count: Math.max(1, Number(o.item_count) || 1),
      start,
      current: cur,
      buyNow: bn,
      endsIn: ends, // null when the market didn't say
      endAt: known ? t + ends * 1000 : null,
      seller: o.seller_name ? oneLine(o.seller_name) : '',
      sellerId: Number(o.seller_player_id) || 0,
      bidder: o.bidder_name ? oneLine(o.bidder_name) : '',
      mine: !!o.is_highest_bidder && o.is_highest_bidder !== '0',
      town: { id: Number(o.market_town_id) || 0, name: o.market_town_name ? oneLine(o.market_town_name) : '', x: Number(o.market_town_x) || 0, y: Number(o.market_town_y) || 0 },
      direction: o.direction === 'BUY' ? 'BUY' : 'SELL',
      at: t,
    };
  }
  const leftMs = (o) => (!o ? 0 : o.endAt == null ? Infinity : o.endAt - now());
  const ended = (o) => o.endsIn != null && o.endsIn <= 0;
  // The lowest bid the market takes: one dollar over the current offer, else the starting price.
  const minBid = (o) => (o.current ? o.current + 1 : Math.max(1, o.start || 0));
  const hasAuction = (o) => !!(o.start || o.current);

  // ---------------------------------------------------------------- prices: shop values from the game, market prices you saw
  const ECO_KEEP = 40;
  function ecoItem(base, name) {
    const k = String(base);
    if (!eco.items[k]) eco.items[k] = { n: name || G.itemName(base), bn: [], bid: [], sold: [] };
    const e = eco.items[k];
    if (name) e.n = name;
    return e;
  }
  const pushObs = (arr, v, key) => {
    if (!(v > 0)) return;
    if (key && arr.some((x) => x[2] === key)) return;
    arr.push([Math.round(v), now(), key || '']);
    if (arr.length > ECO_KEEP) arr.splice(0, arr.length - ECO_KEEP);
  };
  // A listing seen: its buy-now price and current offer per item (each offer once).
  function ecoSee(o) {
    if (!o.base || o.direction !== 'SELL') return;
    const e = ecoItem(o.base, o.name);
    if (o.buyNow) pushObs(e.bn, o.buyNow / o.count, 'o' + o.id);
    if (o.current) {
      const i = e.bid.findIndex((x) => x[2] === 'o' + o.id);
      if (i >= 0) e.bid.splice(i, 1);
      pushObs(e.bid, o.current / o.count, 'o' + o.id);
    }
  }
  // A price something really went for: an auction that ended, a buy-now sale.
  function ecoSold(base, name, unit, key) {
    const e = ecoItem(base, name);
    pushObs(e.sold, unit, key);
  }
  function shopValue(base) {
    const it = G.item(base) || {};
    return { price: Math.round(Number(it.price) || 0), sell: Math.round(Number(it.sell_price) || 0) };
  }
  // What the prices say about one item: shop price, what the shop pays, the buy-now prices and offers you saw,
  // what it went for.
  function priceInfo(base) {
    const e = eco.items[String(base)] || { bn: [], bid: [], sold: [] };
    const bn = e.bn.map((x) => x[0]);
    const sold = e.sold.map((x) => x[0]);
    const bids = e.bid.map((x) => x[0]);
    const sv = shopValue(base);
    return { shop: sv.price, shopPays: sv.sell, bnLow: bn.length ? Math.min.apply(null, bn) : 0, bnTypical: median(bn), bnN: bn.length, soldTypical: median(sold), soldN: sold.length, soldLast: sold.length ? sold[sold.length - 1] : 0, bidTypical: median(bids) };
  }
  // A rough "what it's worth" per item: what it went for, else typical buy-now prices, else the shop's sale value.
  function worth(base) {
    const p = priceInfo(base);
    return p.soldN ? p.soldTypical : p.bnN >= 3 ? p.bnTypical : p.shopPays || p.shop || 0;
  }
  function ecoExport() {
    return JSON.stringify({ twah: 1, items: eco.items });
  }
  function ecoImport(text) {
    const d = JSON.parse(text);
    if (!d || !d.items) throw new Error('not a price list from the Market Helper');
    let n = 0;
    for (const k of Object.keys(d.items)) {
      const src = d.items[k];
      const e = ecoItem(Number(k), src.n);
      for (const f of ['bn', 'bid', 'sold']) {
        for (const x of src[f] || []) {
          if (!Array.isArray(x)) continue;
          const key = x[2] || 'i' + x[1];
          if (e[f].some((y) => (y[2] || 'i' + y[1]) === key)) continue;
          e[f].push([Number(x[0]) || 0, Number(x[1]) || 0, key]);
          n++;
        }
        e[f].sort((a, b) => a[1] - b[1]);
        if (e[f].length > ECO_KEEP) e[f].splice(0, e[f].length - ECO_KEEP);
      }
    }
    save();
    return n;
  }

  // ---------------------------------------------------------------- reading the market
  async function search(pattern, pages, type) {
    const out = [];
    const max = Math.max(1, Math.min(10, Number(pages) || 1));
    for (let page = 1; page <= max; page++) {
      const r = await ajax('call', 'building_market', 'search', { pattern: pattern || '', nav: page > 1 ? 'next' : 'first', page, sort: 'bid', order: 'asc', type: type || '', level_range_min: '0', level_range_max: '', usable: false, has_effect: false, visibility: 2, direction_sell: true, direction_buy: false });
      if (!r || r.error) throw new Error('market search: ' + errText(r));
      const at = now();
      const list = listOf(r).map((o) => parseOffer(o, at)).filter((o) => o.id && !ended(o));
      for (const o of list) {
        if (out.some((x) => x.id === o.id)) continue;
        out.push(o);
        ecoSee(o);
        C.offers[o.id] = o;
      }
      if (!list.length || !(r.msg && r.msg.next)) break;
    }
    save();
    return out;
  }
  // Your bids (fetch_bids) and the game's watch list (get_watchlist), where an outbid item stays until the end.
  async function readMine(which) {
    const got = {};
    const at = now();
    const one = async (action, src) => {
      const r = await ajax('call', 'building_market', action, {});
      if (!r || r.error) throw new Error((src === 'bids' ? 'your bids' : 'the watch list') + ': ' + errText(r));
      for (const raw of listOf(r)) {
        const o = parseOffer(raw, at);
        if (!o.id) continue;
        o.src = src;
        if (!got[o.id] || src === 'bids') got[o.id] = o;
      }
    };
    if (which !== 'watch') await one('fetch_bids', 'bids');
    if (which !== 'bids') await one('get_watchlist', 'watch');
    for (const id of Object.keys(got)) {
      const o = got[id];
      C.offers[id] = o;
      C.found[id] = at;
      ecoSee(o);
      // a bid of yours that isn't picked yet shows up in Watching, without a cap (nothing is bid until you set one)
      if (o.src === 'bids' && !ended(o) && !state.picks[id] && o.direction === 'SELL') addPick(o, 0, 'snipe', true);
    }
    C.readAt = at;
    C.readWhich = which || 'all';
    updatePicks(at, which || 'all');
    save();
    return got;
  }
  function addPick(o, cap, mode, quiet) {
    const p = {
      id: o.id,
      itemId: o.itemId,
      base: o.base,
      name: o.name,
      count: o.count,
      cap: Math.max(0, Math.round(Number(cap) || 0)),
      mode: MODES[mode] ? mode : 'snipe',
      seller: o.seller,
      town: o.town,
      endAt: o.endAt == null ? now() + 7 * 86400000 : o.endAt,
      added: now(),
      status: '',
      myBid: o.mine ? o.current : 0,
      partnerSeen: o.bidder && isPartner(o.bidder) ? o.bidder : '',
      done: '',
    };
    state.picks[o.id] = p;
    if (!quiet) log('Watching ' + o.count + '× ' + o.name + ' (offer ' + o.id + ' by ' + (o.seller || '?') + ', ends ' + fmtWhen(o.endAt) + ')' + (p.cap ? ', cap ' + money(p.cap) + ', ' + MODES[p.mode] : ', no cap yet') + '.');
    else log('Your bid on ' + o.count + '× ' + o.name + ' (' + money(o.current) + (o.mine ? ', you lead' : '') + ') is on the Auctions tab. Set a cap there to have it defended.');
    save();
    return p;
  }
  async function watchOffer(o, cap, mode) {
    const p = addPick(o, cap, mode);
    // on the game's watch list too: the helper reads it to follow the offer to its end
    try {
      const r = await ajax('call', 'building_market', 'to_watchlist', { offer_id: o.id });
      if (r && r.error) log('The game did not put it on its watch list (' + errText(r) + '). It is followed through your bids and the market search instead.', 'warn');
    } catch (e) {
      log('Watch list: ' + e.message, 'warn');
    }
    return p;
  }
  // Brings the picks up to date with what was just read, and settles the ones that ended.
  function updatePicks(at, which) {
    for (const id of Object.keys(state.picks)) {
      const p = state.picks[id];
      if (p.done) continue;
      const o = C.offers[id];
      const fresh_ = o && o.at >= at - 50;
      if (fresh_) {
        if (o.endAt == null) o.endAt = p.endAt;
        else p.endAt = o.endAt;
        p.current = o.current;
        p.buyNow = o.buyNow;
        p.start = o.start;
        p.bidder = o.bidder;
        p.mine = o.mine;
        p.seller = o.seller || p.seller;
        p.town = o.town && o.town.x ? o.town : p.town;
        if (o.mine) p.myBid = o.current;
        if (o.bidder && isPartner(o.bidder) && !p.partnerSeen) {
          p.partnerSeen = o.bidder;
          log(o.bidder + ' (yours) leads on ' + p.name + ': this character leaves it alone from now on.', 'warn');
        }
        if (ended(o)) settle(p, o.mine ? 'won' : 'lost');
      } else if (which === 'all' && p.endAt < at - 20000) {
        // gone from both lists after its end: decide by what was seen last
        settle(p, p.mine ? 'won' : 'lost');
      }
    }
  }
  function settle(p, how) {
    if (p.done) return;
    p.done = how;
    p.status = how;
    const price = p.current || p.myBid || 0;
    if (price) ecoSold(p.base, p.name, price / Math.max(1, p.count), 'o' + p.id);
    if (how === 'won') {
      const walk = G.wayTime(p.town);
      news('Won ' + p.count + '× ' + p.name + ' for ' + money(price) + (p.seller ? ' from ' + p.seller : '') + '. Pick it up at the market in ' + (p.town && p.town.name ? p.town.name : 'the seller\'s town') + (isFinite(walk) ? ' (' + fmtWalk(walk) + ' away)' : '') + '.', 'good');
    } else if (p.myBid || p.cap) {
      news('Lost ' + p.count + '× ' + p.name + ': it went for ' + (price ? money(price) : 'an unknown price') + (p.bidder ? ' to ' + p.bidder : '') + (p.cap && price >= p.cap ? ' (your cap was ' + money(p.cap) + ')' : '') + '.', 'warn');
    }
    save();
  }

  // A pick on neither of your lists (the game didn't take it on its watch list) is looked up with the market search:
  // every second near its end, else every 5 minutes.
  async function findMissing(final) {
    const miss = activePicks().filter((p) => C.found[p.id] !== C.readAt && p.endAt > now() - 5000);
    if (!miss.length) return 0;
    const t0 = now();
    let n = 0;
    for (const p of miss) {
      const near = p.endAt - now() <= finalMs();
      if (!(final && near) && now() - (p.searchAt || 0) < 300000) continue;
      p.searchAt = now();
      try {
        const list = await search(p.name, near ? 1 : 3, '');
        if (list.some((x) => x.id === p.id)) n++;
        else logOnce('miss' + p.id, p.name + ' (offer ' + p.id + ') is on neither of your lists and the market search didn\'t find it.', 'warn');
      } catch (e) {
        logOnce('miss' + p.id, p.name + ': ' + e.message, 'warn');
      }
    }
    updatePicks(t0, 'search');
    return n;
  }

  // ---------------------------------------------------------------- deciding a bid
  // What your leading bids hold right now (the money is taken when you bid and paid back when you're outbid).
  function heldNow(exceptId) {
    let n = 0;
    const seen = {};
    for (const id of Object.keys(C.offers)) {
      const o = C.offers[id];
      if (Number(id) === Number(exceptId) || !o.mine || ended(o) || leftMs(o) <= 0 || o.direction !== 'SELL') continue;
      if (o.buyNow && o.current >= o.buyNow) continue; // bought: spent, not held
      n += o.current;
      seen[id] = 1;
    }
    for (const id of Object.keys(state.picks)) {
      const p = state.picks[id];
      if (seen[id] || Number(id) === Number(exceptId) || p.done || !p.mine || !(p.endAt > now())) continue;
      n += p.myBid || 0;
    }
    return n;
  }
  // Which purse pays: 1 = bank account, 0 = cash (the game's bidtype). null = not enough where you allowed it.
  function payType(amount) {
    const s = S();
    if (s.payFrom === 'cash') return G.cash() >= amount ? 0 : null;
    if (G.bank() >= amount) return 1;
    if (s.payFrom === 'bankcash' && G.cash() >= amount) return 0;
    return null;
  }
  const purse = (t) => (t === 1 ? 'bank account' : 'cash');
  // The decision for one picked offer: {act:'bid', amount, bidtype, instant} or {act:'wait'|'no', why}.
  function decide(p, o) {
    const s = S();
    const no = (why) => ({ act: 'no', why });
    if (!o) return no('not read yet');
    if (p.done) return no(p.done);
    if (o.seller && isOwn(o.seller)) return no('offered by ' + o.seller + ' (yours): bid on it by hand');
    if (p.mode === 'off') return no('watch only');
    if (!(p.cap > 0)) return no('no cap set');
    if (ended(o) || leftMs(o) <= 0) return no('ended');
    if (o.direction !== 'SELL') return no('a buy order, not an auction');
    if (o.mine) return no('you lead with ' + money(o.current));
    if (o.bidder && isPartner(o.bidder)) return no(o.bidder + ' (yours) leads: never bid against your own character');
    if (p.partnerSeen) return no(p.partnerSeen + ' (yours) bid on this too: pick it on one character only');
    let amount;
    if (p.mode === 'buynow' || !hasAuction(o)) {
      if (!o.buyNow) return no('no buy-now price');
      if (o.buyNow > p.cap) return no('buy-now ' + money(o.buyNow) + ' is over your cap ' + money(p.cap));
      amount = o.buyNow;
    } else {
      const win = snipeWindow();
      if (p.mode === 'snipe' && leftMs(o) > win * 1000) return { act: 'wait', why: 'bids in the last ' + win + ' s' };
      const min = minBid(o);
      const cur = o.current || 0;
      const raise = cur ? Math.max(cur + (Number(s.raiseBy) || 1), Math.ceil(cur * (1 + (Number(s.raisePct) || 0) / 100))) : min;
      amount = Math.min(p.cap, Math.max(min, raise));
      if (amount < min) return no('cap reached: the next bid would be ' + money(min) + ', your cap is ' + money(p.cap));
      if (o.buyNow && amount >= o.buyNow) amount = o.buyNow;
    }
    if (!(Number(s.totalCap) > 0)) return no('no total cap set (Settings)');
    const held = heldNow(o.id);
    if (held + amount > Number(s.totalCap)) return no('total cap: ' + money(held) + ' held in your leading bids + ' + money(amount) + ' is over ' + money(s.totalCap));
    const bidtype = payType(amount);
    if (bidtype == null) return no('not enough money: ' + money(amount) + ' needed, ' + money(G.bank()) + ' in the bank' + (s.payFrom !== 'bank' ? ', ' + money(G.cash()) + ' cash' : ' (bank only)'));
    return { act: 'bid', amount, bidtype, instant: !!(o.buyNow && amount >= o.buyNow) };
  }

  // ---------------------------------------------------------------- bidding
  async function placeBid(p, o, d, why) {
    const s = S();
    const what = p.count + '× ' + p.name;
    if (!s.live) {
      p.status = 'practice: would bid ' + money(d.amount);
      logOnce('prac' + p.id, 'Practice: would bid ' + money(d.amount) + ' on ' + what + ' from your ' + purse(d.bidtype) + (d.instant ? ' (the buy-now price: it would be yours at once)' : '') + ' (' + why + '). Turn on live bidding in Settings to bid for real.');
      return false;
    }
    if (now() - (p.lastBidAt || 0) < 1500) return false; // the reply of the last one isn't in yet
    p.lastBidAt = now();
    const nug0 = G.nuggets();
    let r;
    try {
      r = await ajax('call', 'building_market', 'bid', { bidtype: d.bidtype, bid: d.amount, market_offer_id: p.id, direction: 'SELL' }, 8000);
    } catch (e) {
      p.status = 'bid: ' + e.message;
      log('Bid on ' + what + ': ' + e.message, 'warn');
      return false;
    }
    if (!r || r.error) {
      p.status = 'refused: ' + errText(r);
      log('Bid of ' + money(d.amount) + ' on ' + what + ' refused: ' + errText(r), 'warn');
      C.refreshAt = 0; // read it again at once
      return false;
    }
    const m = r.msg && typeof r.msg === 'object' ? r.msg : r;
    try {
      if (m.money != null && isFinite(Number(m.money))) Character.money = Number(m.money);
      if (m.deposit != null && isFinite(Number(m.deposit))) Character.deposit = Number(m.deposit);
    } catch (e) {
      /* the game updates them itself */
    }
    const instant = !!(m.instantBuy || r.instantBuy || d.instant);
    Object.assign(o, { current: d.amount, mine: true, bidder: G.name() });
    Object.assign(p, { current: d.amount, mine: true, bidder: G.name(), myBid: d.amount, status: (instant ? 'bought for ' : 'bid ') + money(d.amount) + ' (' + purse(d.bidtype) + ')' });
    if (instant) {
      today().n += d.amount;
      settle(p, 'won');
    } else log('Bid ' + money(d.amount) + ' on ' + what + ' from your ' + purse(d.bidtype) + ' (' + why + ', ' + fmtLeft(leftMs(o)) + ' left).', 'good');
    const n1 = G.nuggets();
    if (nug0 != null && n1 != null && n1 < nug0) {
      s.live = false;
      news('Nuggets went from ' + nug0 + ' to ' + n1 + ' right after a bid. Live bidding is OFF until you turn it on again.', 'warn');
    }
    save();
    return true;
  }
  async function actOnPicks(reason) {
    let n = 0;
    for (const id of Object.keys(state.picks)) {
      const p = state.picks[id];
      if (p.done) continue;
      const o = C.offers[id];
      const d = decide(p, o);
      if (d.act === 'bid') {
        if (await placeBid(p, o, d, reason || (p.mode === 'snipe' ? 'outbid near the end' : p.mode === 'top' ? 'outbid' : 'buy-now within your cap'))) n++;
      } else {
        p.status = d.why;
        if (/^cap reached|^total cap|^not enough money/.test(d.why) && leftMs(o) > 0 && leftMs(o) < 120000) logOnce('why' + id, p.name + ': ' + d.why + '.', 'warn');
      }
    }
    return n;
  }

  // ---------------------------------------------------------------- buy-now hunter
  // Rules: {pattern, max (per item), on}. A listing whose buy-now price per item is within the max is bought at once,
  // within the daily buy-now cap.
  async function hunt() {
    const s = S();
    let n = 0;
    for (const rule of state.hunt) {
      if (!rule.on || !rule.pattern || !(rule.max > 0)) continue;
      let list;
      try {
        list = await search(rule.pattern, 2, '');
      } catch (e) {
        log('Buy-now "' + rule.pattern + '": ' + e.message, 'warn');
        continue;
      }
      const words = lc(rule.pattern);
      const deals = list
        .filter((o) => o.buyNow > 0 && o.buyNow / o.count <= rule.max && lc(o.name).includes(words) && !isOwn(o.seller) && !state.bought[o.id] && leftMs(o) > 0)
        .sort((a, b) => a.buyNow / a.count - b.buyNow / b.count);
      for (const o of deals) {
        const day = today();
        const left = Math.max(0, (Number(s.dayBuyCap) || 0) - day.n);
        if (o.buyNow > left) {
          logOnce('hcap' + o.id, 'Buy-now: ' + o.count + '× ' + o.name + ' for ' + money(o.buyNow) + ' fits your limit, but the daily buy-now cap has ' + money(left) + ' left.', 'warn');
          continue;
        }
        const bidtype = payType(o.buyNow);
        if (bidtype == null) {
          logOnce('hcash' + o.id, 'Buy-now: ' + o.count + '× ' + o.name + ' for ' + money(o.buyNow) + ': not enough money in your ' + (s.payFrom === 'cash' ? 'cash' : 'bank account') + '.', 'warn');
          continue;
        }
        if (!s.live) {
          logOnce('hprac' + o.id, 'Practice: would buy ' + o.count + '× ' + o.name + ' at buy-now ' + money(o.buyNow) + ' (' + money(o.buyNow / o.count) + ' each, your limit ' + money(rule.max) + ') from ' + (o.seller || '?') + '.');
          continue;
        }
        const r = await ajax('call', 'building_market', 'bid', { bidtype, bid: o.buyNow, market_offer_id: o.id, direction: 'SELL' }, 8000).catch((e) => ({ error: true, msg: e.message }));
        if (!r || r.error) {
          log('Buy-now ' + o.name + ' for ' + money(o.buyNow) + ' refused: ' + errText(r), 'warn');
          state.bought[o.id] = { at: now(), failed: true };
          continue;
        }
        const m = r.msg && typeof r.msg === 'object' ? r.msg : r;
        try {
          if (m.money != null) Character.money = Number(m.money);
          if (m.deposit != null) Character.deposit = Number(m.deposit);
        } catch (e) {
          /* the game updates them */
        }
        day.n += o.buyNow;
        state.bought[o.id] = { at: now(), price: o.buyNow };
        ecoSold(o.base, o.name, o.buyNow / o.count, 'o' + o.id);
        const walk = G.wayTime(o.town);
        news('Bought ' + o.count + '× ' + o.name + ' at buy-now for ' + money(o.buyNow) + ' from your ' + purse(bidtype) + ' (seller ' + (o.seller || '?') + '). Pick it up at the market in ' + (o.town.name || 'the seller\'s town') + (isFinite(walk) ? ' (' + fmtWalk(walk) + ' away)' : '') + '.', 'good');
        n++;
      }
      rule.lastAt = now();
    }
    // forget offers bought or refused long ago
    for (const id of Object.keys(state.bought)) if (now() - state.bought[id].at > 14 * 86400000) delete state.bought[id];
    save();
    return n;
  }

  // ---------------------------------------------------------------- the game's outbid telegrams
  // "You were outbid on your offer of $300 for the item (1) Highlander's chest. The current offer is $302. ...
  //  You were paid back $ 0 in cash. $ 300 were credited to your account."  or "... The item was sold for $50000."
  function parseOutbid(text) {
    const t = oneLine(text);
    const m = t.match(/offer of \$\s*([\d,.]+) for the item \((\d+)\)\s*(.+?)\.\s*(?:The current offer|The item was sold|The item|$)/i);
    if (!m) return null;
    const cur = t.match(/current offer is \$\s*([\d,.]+)/i);
    const sold = t.match(/(?:was )?sold for \$\s*([\d,.]+)/i);
    const cash = t.match(/paid back \$\s*([\d,.]+) in cash/i);
    const bank = t.match(/\$\s*([\d,.]+) (?:were|was) credited to your account/i);
    return { yours: toNum(m[1]), count: Number(m[2]) || 1, item: m[3].trim(), current: cur ? toNum(cur[1]) : 0, soldFor: sold ? toNum(sold[1]) : 0, cashBack: cash ? toNum(cash[1]) : 0, bankBack: bank ? toNum(bank[1]) : 0 };
  }
  async function tgList() {
    const r = await ajax('call', 'messages', 'get_messages', { folder_id: 'all', page: 1, visibles: [], include_blocked: 0 });
    if (!r || r.error) throw new Error('telegram list: ' + errText(r));
    const raw = Array.isArray(r.messages) ? r.messages : Object.values(r.messages || {});
    return raw.map((m) => ({ id: Number(m.message_id), subject: oneLine(m.subject), date: String(m.last_post_date || m.date || '') })).filter((m) => m.id);
  }
  async function tgText(id) {
    const r = await ajax('call', 'messages', 'get_message', { tid: id, page: 0 });
    if (!r || r.error) throw new Error('telegram ' + id + ': ' + errText(r));
    const posts = Array.isArray(r.posts) ? r.posts : Object.values(r.posts || {});
    return posts.map((x) => strip(String(x.text || '').replace(/\[\/?[a-z]+(=[^\]]*)?\]/gi, ''))).join('\n');
  }
  async function readTelegrams() {
    const list = await tgList();
    const first = !state.tgReady;
    let n = 0;
    // the first time: the 8 newest market telegrams are shown, older ones are only marked as seen
    const market = list.filter((m) => MARKET_SUBJECT.test(m.subject) && !state.tgSeen[m.id]);
    const take = first ? market.slice(0, 8) : market;
    for (const m of list) if (!take.includes(m) && first) state.tgSeen[m.id] = 1;
    for (const m of take.slice().reverse()) {
      state.tgSeen[m.id] = 1;
      let text = '';
      try {
        text = await tgText(m.id);
      } catch (e) {
        log(e.message, 'warn');
        continue;
      }
      const ob = OUTBID_SUBJECT.test(m.subject) ? parseOutbid(text) : null;
      n++;
      if (ob) {
        const back = (ob.bankBack ? money(ob.bankBack) + ' back to your bank account' : '') + (ob.bankBack && ob.cashBack ? ', ' : '') + (ob.cashBack ? money(ob.cashBack) + ' back in cash' : '') || 'nothing paid back';
        const pick = findPick(ob.item, ob.count);
        if (ob.soldFor) {
          news('Outbid on ' + ob.count + '× ' + ob.item + ': someone paid the buy-now price, ' + money(ob.soldFor) + '. Your ' + money(ob.yours) + ' came back: ' + back + '.', 'warn');
          const base = pick ? pick.base : 0;
          if (base) ecoSold(base, ob.item, ob.soldFor / ob.count, 't' + m.id);
          if (pick && !pick.done) {
            pick.current = ob.soldFor;
            pick.mine = false;
            settle(pick, 'lost');
          }
        } else {
          news('Outbid on ' + ob.count + '× ' + ob.item + ': your ' + money(ob.yours) + ', the offer now ' + money(ob.current) + '. Paid back: ' + back + '.' + (pick && !pick.done ? (pick.cap ? ' Cap ' + money(pick.cap) + ', ' + MODES[pick.mode] + '.' : ' No cap set on it.') : ''), 'warn');
          if (pick && !pick.done) {
            pick.mine = false;
            pick.current = ob.current;
            const o = C.offers[pick.id];
            if (o) Object.assign(o, { mine: false, current: Math.max(o.current, ob.current), bidder: o.bidder && isMe(o.bidder) ? '' : o.bidder });
            C.refreshAt = 0; // read the offer again at once ("Keep on top" bids then)
          }
        }
      } else {
        news('Telegram: ' + m.subject + (text ? ': ' + oneLine(text).slice(0, 240) : ''));
      }
    }
    state.tgReady = true;
    // forget very old telegram ids
    const ids = Object.keys(state.tgSeen);
    if (ids.length > 600) for (const k of ids.slice(0, ids.length - 600)) delete state.tgSeen[k];
    save();
    return n;
  }
  function findPick(item, count) {
    const want = lc(item);
    const open = Object.values(state.picks).filter((p) => lc(p.name) === want && (!count || p.count === count));
    return open.find((p) => !p.done && p.mine) || open.find((p) => !p.done) || open[0] || null;
  }

  // ---------------------------------------------------------------- selling what you don't need
  // TW AutoFarm and TW Item Manager, when they run in this page: what they keep counts, and what they sell by themselves
  // is shown (two scripts selling from one bag get in each other's way).
  const AF = () => {
    try {
      return window.TWAF && window.TWAF.state && window.TWAF.state.settings ? window.TWAF : null;
    } catch (e) {
      return null;
    }
  };
  const IM = () => {
    try {
      return window.TWIM && window.TWIM.state && window.TWIM.state.settings ? window.TWIM : null;
    } catch (e) {
      return null;
    }
  };
  function otherSellers() {
    const out = [];
    const af = AF();
    if (af) {
      const s = af.state.settings;
      if (s.sellSpareGear === 'market' || s.sellSpareGear === 'shop') out.push('TW AutoFarm sells spare clothes and weapons (' + (s.sellSpareGear === 'market' ? 'market, for everyone' : 'shop') + ')');
      if (s.marketSell) out.push('TW AutoFarm sells spare products on the market');
      if (s.autoSell) out.push('TW AutoFarm sells products nothing needs');
      if (s.sellRecipes) out.push('TW AutoFarm sells recipes');
    }
    const im = IM();
    if (im && im.state.settings.autoList) out.push('TW Item Manager lists spare items by itself');
    return out;
  }
  // Their selling off, so only this panel sells (switch it back in their own panels).
  function handSelling() {
    const af = AF();
    if (af) {
      Object.assign(af.state.settings, { sellSpareGear: 'off', marketSell: false, autoSell: false, sellRecipes: false });
      try {
        if (af._ && typeof af._.save === 'function') af._.save(true);
      } catch (e) {
        /* AutoFarm saves on its next check */
      }
    }
    const im = IM();
    if (im) {
      im.state.settings.autoList = false;
      try {
        if (im._ && typeof im._.save === 'function') im._.save(true);
      } catch (e) {
        /* it saves on its next check */
      }
    }
    log('Selling by itself is off in ' + [af ? 'TW AutoFarm' : '', im ? 'TW Item Manager' : ''].filter(Boolean).join(' and ') + ': this panel does it.', 'good');
  }
  // "aim:1, dodge:1" -> {aim: 1, dodge: 1}
  function parseSkills(text) {
    const out = {};
    String(text || '')
      .split(/[,;\n]+/)
      .forEach((part) => {
        const m = part.trim().match(/^([a-z_]+)\s*[:=]\s*([\d.]+)$/i);
        if (m && Number(m[2]) > 0) out[m[1].toLowerCase()] = Number(m[2]);
      });
    return out;
  }
  // Open quests: base id -> how many the quest steps ask for (items to hand in and clothes to wear).
  async function loadQuests(force) {
    if (!force && C.quests && now() - C.quests.at < 15 * 60000) return C.quests;
    const r = await ajax('mode', 'building_quest', 'get_open_quests', {});
    if (!r || r.error) throw new Error('quest log: ' + errText(r));
    const need = {};
    const wear = new Set();
    for (const q of r.quests || []) {
      for (const req of q.requirements || []) {
        const js = req.jsInfo || {};
        if (js.id == null || (js.type !== 'inventory_changed' && js.type !== 'wear_changed')) continue;
        const b = baseId(js.id);
        need[b] = (need[b] || 0) + (Number(js.count) || 1);
        if (js.type === 'wear_changed') wear.add(b);
      }
    }
    C.quests = { at: now(), need, wear, n: (r.quests || []).length };
    return C.quests;
  }
  // Ingredients of every recipe of your profession (learned or not): base id -> a recipe that uses it. Also the
  // recipes you already know (a copy of one is no use to you).
  async function loadRecipes(force) {
    if (!force && C.recipes && now() - C.recipes.at < 3600000) return C.recipes;
    const prof = G.professionId();
    const ids = new Set((RECIPES[prof] || []).map(fullId));
    const learned = new Set();
    if (prof) {
      const r = await ajax('call', 'crafting', '', {});
      if (!r || r.error) throw new Error('crafting: ' + errText(r));
      for (const x of r.recipes_content || []) {
        ids.add(fullId(x.item_id));
        learned.add(baseId(x.item_id));
      }
    }
    for (const x of G.bagItems()) if (x.item && x.item.type === 'recipe' && Number(x.item.profession_id) === prof) ids.add(fullId(x.itemId));
    const resources = {};
    for (const id of ids) {
      const it = G.item(id);
      if (!it) continue;
      const name = oneLine(it.name).split(':').pop().trim();
      for (const res of it.resources || []) {
        const iid = res && typeof res.item === 'object' && res.item ? res.item.item_id : res && res.item;
        if (iid && !resources[baseId(iid)]) resources[baseId(iid)] = name;
      }
    }
    C.recipes = { at: now(), prof, resources, learned, n: ids.size };
    return C.recipes;
  }
  // ---- best sets (the game's own calculator, the one the job window uses)
  const calcOk = () => typeof west !== 'undefined' && !!(west.item && west.item.Calculator && typeof west.item.Calculator.getBestSet === 'function');
  function bestSetFor(skills, jobId) {
    if (!skills || !Object.keys(skills).length || !calcOk()) return null;
    try {
      const set = jobId ? west.item.Calculator.getBestSet(skills, Number(jobId)) : west.item.Calculator.getBestSet(skills);
      const ids = (set && (typeof set.getItems === 'function' ? set.getItems() : set.items)) || [];
      return ids.map(Number).filter(Boolean);
    } catch (e) {
      return null;
    }
  }
  function bestGear(jobId) {
    const j = G.jobDef(jobId);
    let skills = j && j.skills;
    try {
      if (!skills && j && typeof j.getSkills === 'function') skills = j.getSkills();
    } catch (e) {
      skills = null;
    }
    return skills ? bestSetFor(skills, jobId) : null;
  }
  // Your fastest horse (the lowest speed factor), from the bag or under you.
  function fastestAnimal() {
    let best = null;
    const consider = (id, it) => {
      const sp = Number(it && it.speed);
      if (it && it.type === 'animal' && sp > 0 && (!best || sp < best.sp)) best = { id: Number(id), sp };
    };
    for (const x of G.bagItems()) consider(x.itemId, x.item);
    const worn = G.wornId('animal');
    if (worn) consider(worn, G.item(worn));
    return best;
  }
  function duelStyle() {
    const st = S().duelStyle;
    if (st === 'melee' || st === 'shooter') return st;
    const w = G.item(G.wornId('right_arm'));
    return w && w.sub_type === 'shot' ? 'shooter' : 'melee';
  }
  // The hardest-hitting weapon you can use for a style ('hand' = melee, 'shot' = firearm).
  function duelWeapon(style) {
    const want = style === 'shooter' ? 'shot' : 'hand';
    let best = null;
    const consider = (id, it) => {
      if (!it || it.type !== 'right_arm' || it.sub_type !== want) return;
      if (Number(it.level) > G.level()) return;
      const dm = it.damage || {};
      const v = (Number(dm.damage_min) || 0) + (Number(dm.damage_max) || 0) || Number(it.level) || 1;
      if (!best || v > best.v) best = { id: Number(id), v };
    };
    for (const x of G.bagItems()) consider(x.itemId, x.item);
    const worn = G.wornId('right_arm');
    if (worn) consider(worn, G.item(worn));
    return best ? best.id : 0;
  }
  // Every piece some set of yours uses: what you wear, AutoFarm's saved clothes and presets, the best duel (melee and
  // shooter), construction and adventure sets, your fastest horse and best weapons, and the best set for every job in
  // the game. base id -> the first set that uses it. Worked out at most once an hour.
  async function protectedGear(force) {
    if (!force && C.prot && now() - C.prot.at < 3600000) return C.prot;
    const used = new Map();
    const add = (ids, label) =>
      (ids || []).forEach((id) => {
        const b = baseId(id);
        if (b && !used.has(b)) used.set(b, label);
      });
    add(Object.values(G.wearNow()), 'what you wear');
    const af = AF();
    if (af) {
      add(Object.values(af.state.defaultWear || {}), "AutoFarm's normal clothes");
      for (const n of Object.keys(af.state.presets || {})) add(Object.values(af.state.presets[n] || {}), 'AutoFarm preset "' + n + '"');
    }
    const calc = calcOk();
    let jobs = 0;
    if (calc) {
      add(bestSetFor(parseSkills(DUEL_W.melee)), 'the melee duel set');
      add(bestSetFor(parseSkills(DUEL_W.shooter)), 'the shooter duel set');
      add([duelWeapon('melee'), duelWeapon('shooter')].filter(Boolean), 'your best duel weapons');
      add(bestSetFor(parseSkills(BUILD_W)), 'the construction set');
      add(bestSetFor(parseSkills(ADV_W)), 'the adventure set');
      const fa = fastestAnimal();
      if (fa) add([fa.id], 'travel (your fastest horse)');
      for (const id of G.jobIds()) {
        add(bestGear(id), G.jobName(id));
        if (++jobs % 15 === 0) await delay(0); // the calculator is slow: let the game breathe
      }
    }
    C.prot = { at: now(), used, calc, jobs };
    return C.prot;
  }
  const keepItem = (it) => !!it && (KEEP_ITEM.test(oneLine(it.name || '')) || KEEP_ITEM.test(oneLine(it.description || '')));
  const setName = (it) => oneLine(it.set_name || (it.set && it.set.name) || it.set || it.set_id || 'a set');
  // The same test TW AutoFarm uses: clothes, weapons and horses for level 20 and up (and the donkey and grey rags).
  function upgradeable(it) {
    if (!it || !it.type || GEAR.indexOf(it.type) < 0 || keepItem(it)) return false;
    if (it.upgradeable === false || it.upgradeable === 0) return false;
    if (it.upgradeable === true || it.upgradeable === 1) return true;
    return Number(it.level) >= 20 || /donkey|grey rags/i.test(oneLine(it.name || ''));
  }
  // {offload: [{base, itemId, name, count, have, why, kind, sp, store, type, unit, basis}], kept: [{…, why}]}
  function classify() {
    const s = S();
    const out = { offload: [], kept: [] };
    const qn = C.quests ? C.quests.need : null;
    const res = C.recipes ? C.recipes.resources : null;
    const learned = C.recipes ? C.recipes.learned : null;
    const prot = C.prot;
    const worn = G.wearNow();
    const wornBases = new Set(Object.values(worn).map(baseId));
    const af = AF();
    const afKeep = (af && af.state.keepItems) || {};
    const afQ = (af && af.state.questItems) || {};
    const afStock = {};
    ((af && af.state.materials) || []).forEach((m) => (afStock[baseId(m.id)] = Number(m.count) || 0));
    const lvl = G.level();
    const prof = G.professionId();
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it) continue;
      const b = baseId(x.itemId);
      const e = { base: b, itemId: Number(x.itemId), name: oneLine(it.name || 'item ' + b), have: x.count, type: it.type, level: Number(it.level) || 0, sp: Math.round(Number(it.sell_price) || 0), store: Math.round(Number(it.price) || 0), isSet: !!(it.set || it.set_id), shot: it.sub_type === 'shot' };
      const keep = (why) => out.kept.push(Object.assign(e, { why }));
      const offer = (n, why, kind) => out.offload.push(Object.assign(e, { count: n, why, kind }));
      // copies an upgrade needs stay: TW AutoFarm says how many are spare; without it, keepUpgrade copies of an
      // upgradeable piece you wear or a set of yours uses
      const upHold = () => {
        try {
          if (af && af._ && typeof af._.upSpare === 'function') {
            const v = af._.upSpare({ itemId: x.itemId });
            return v === null || v === undefined ? null : { spare: Math.max(0, Number(v) || 0), why: 'AutoFarm keeps copies to upgrade it' };
          }
        } catch (err) {
          /* the rule below */
        }
        if (!upgradeable(it)) return null;
        if (!wornBases.has(b) && !(prot && prot.used && prot.used.has(b))) return null;
        const keepN = Math.max(1, Number(s.keepUpgrade) || 1);
        return { spare: Math.max(0, x.count + (wornBases.has(b) ? 1 : 0) - keepN), why: keepN + ' copies kept to upgrade it' };
      };
      const gearOffer = (n, why) => {
        const h = upHold();
        if (h && h.spare < n) {
          if (h.spare <= 0) return keep(h.why);
          n = h.spare;
          why += '; ' + h.why;
        }
        offer(n, why, 'gear');
      };
      if (state.keep[b] || afKeep[b]) {
        keep(state.keep[b] ? 'you keep it' : 'kept in AutoFarm');
        continue;
      }
      if (keepItem(it)) {
        keep('special item (premium, bonds, tickets…)');
        continue;
      }
      if (!(e.sp > 0)) {
        keep("can't be sold");
        continue;
      }
      const quest = qn ? qn[b] || 0 : 0;
      if (it.type === 'yield') {
        if (it.usetype && it.usetype !== 'none') {
          // potions, food, buffs and boxes: kept, unless you let the extra ones go (keepUsable of each stay)
          if (!s.offerUsable || !qn || !res) {
            keep('usable (food, buff, box…)');
            continue;
          }
          if (res[b]) {
            keep('usable, and crafting (' + res[b] + ')');
            continue;
          }
          const uhold = Math.max(Number(s.keepUsable) || 0, quest, (afQ[b] && Number(afQ[b].n)) || 0, afStock[b] || 0);
          if (x.count <= uhold) {
            keep('usable (food, buff, box…): ' + (quest ? 'a quest needs it' : uhold + ' kept'));
            continue;
          }
          offer(x.count - uhold, 'potion, food, buff or box: ' + uhold + ' kept' + (quest ? ' (a quest needs ' + quest + ')' : ''), 'usable');
          continue;
        }
        if (!qn) {
          keep('quest log not read yet');
          continue;
        }
        if (!res) {
          keep('recipes not read yet');
          continue;
        }
        if (res[b]) {
          keep('crafting (' + res[b] + ')');
          continue;
        }
        const hold = Math.max(Number(s.keepProducts) || 0, quest, (afQ[b] && Number(afQ[b].n)) || 0, afStock[b] || 0);
        if (x.count <= hold) {
          keep(quest ? 'a quest needs it' : afStock[b] ? "on AutoFarm's stock list" : hold + ' kept');
          continue;
        }
        offer(x.count - hold, quest ? 'more than your quests need (' + quest + ' kept)' : 'no quest or recipe of yours needs it (' + hold + ' kept)', 'product');
        continue;
      }
      if (it.type === 'recipe') {
        if (!qn || !learned) {
          keep(!qn ? 'quest log not read yet' : 'recipes not read yet');
          continue;
        }
        const rp = Number(it.profession_id) || 0;
        if (s.otherRecipes && prof && rp && rp !== prof) offer(x.count, 'recipe for another profession', 'recipe');
        else if (s.knownRecipes && learned.has(b)) offer(x.count, 'you know this recipe already', 'recipe');
        else keep('recipe');
        continue;
      }
      if (GEAR.indexOf(it.type) < 0) {
        keep('kept');
        continue;
      }
      if (!qn) {
        keep('quest log not read yet');
        continue;
      }
      if (quest) {
        keep('a quest needs it');
        continue;
      }
      if (e.level > lvl) {
        keep('for later (level ' + e.level + ')');
        continue;
      }
      if (wornBases.has(b)) {
        gearOffer(x.count, 'extra copy (you wear one)');
        continue;
      }
      if (!prot || !prot.calc) {
        keep(prot ? "best sets unknown (the game's calculator isn't there)" : 'best sets not worked out yet');
        continue;
      }
      const use = prot.used.get(b);
      if (use) {
        if (x.count > 1) gearOffer(x.count - 1, 'extra copy (one kept: ' + use + ')');
        else keep('best for ' + use);
        continue;
      }
      if (it.set || it.set_id) {
        if (x.count > 1) gearOffer(x.count - 1, 'extra copy of a set piece (' + setName(it) + ', one kept)');
        else if (s.sellLoneSetPieces) gearOffer(1, 'set piece (' + setName(it) + ') no set of yours uses');
        else keep('set piece (' + setName(it) + '): kept for the set bonus');
        continue;
      }
      const cur = G.item(worn[it.type]);
      const curLvl = cur ? Number(cur.level) || 0 : -1;
      if (cur && e.level <= curLvl) {
        gearOffer(x.count, 'levelled out: level ' + e.level + ', you wear ' + oneLine(cur.name) + ' (level ' + curLvl + ') and no set of yours uses it');
        continue;
      }
      if (s.sellNewerUnused) gearOffer(x.count, 'no set of yours uses it');
      else keep('no set of yours uses it, but it is as new as what you wear: your call');
    }
    for (const e of out.offload) Object.assign(e, suggestPrice(e));
    out.offload.sort((a, b) => b.unit * b.count - a.unit * a.count);
    return out;
  }
  // Reads the quest log, recipes and best sets (each cached), then sorts the bag.
  async function scan(force) {
    const errs = [];
    try {
      await loadQuests(force);
    } catch (e) {
      errs.push(e.message);
    }
    try {
      await loadRecipes(force);
    } catch (e) {
      errs.push(e.message);
    }
    await protectedGear(force);
    C.scanErr = errs.join('; ');
    C.sorted = classify();
    C.scanAt = now();
    return C.sorted;
  }
  // ---- prices for what you sell
  // What it went for on the market, else $1 under the cheapest buy-now seen, else pricePct % of the way from what the
  // shop pays to what the shop charges. Never under what the shop pays + $1.
  function suggestPrice(e) {
    const pi = priceInfo(e.base);
    const floor = e.sp + 1;
    let unit;
    let basis;
    let tag;
    if (pi.soldN) {
      unit = pi.soldTypical;
      basis = 'what it went for' + (pi.soldN > 1 ? ' (' + pi.soldN + ' sales)' : '');
      tag = 'went for';
    } else if (pi.bnN) {
      unit = pi.bnLow - 1;
      basis = '$1 under the cheapest buy-now seen (' + money(pi.bnLow) + ')';
      tag = 'under buy-now';
    } else {
      const pct = Math.max(0, Math.min(100, Number(S().pricePct)));
      const store = e.store > e.sp ? e.store : Math.ceil(e.sp * 1.5);
      unit = Math.round(e.sp + ((store - e.sp) * (isFinite(pct) ? pct : 50)) / 100);
      basis = (isFinite(pct) ? pct : 50) + '% from what the shop pays to its price';
      tag = 'no market price yet';
    }
    if (!(unit >= floor)) {
      unit = floor;
      basis = 'the shop pays ' + money(e.sp) + ': + $1';
      tag = 'shop + $1';
    }
    return { unit: Math.round(unit), basis, tag };
  }
  // The market fee (the market window's own formula): 2 % of the price × 10, + 3 a day, divided by the market's level,
  // doubled outside your home town. The level is learned from your first listing; 5 until then.
  function feeFor(startTotal, bnTotal, days) {
    const price = startTotal && bnTotal ? Math.min(startTotal, bnTotal) : Math.max(startTotal || 0, bnTotal || 0);
    if (!price) return 0;
    const base = Math.trunc(price * 0.02 * 10 + days * 3);
    return Math.ceil(base / Math.max(1, Number(state.stage) || 5));
  }
  const sellDays = () => Math.max(1, Math.min(7, Math.round(Number(S().sellDays) || 5)));
  // The listing for count × unit: an auction from the shop value + $10 with your price as buy-now, or buy-now only.
  function listTerms(e, count, unit) {
    const total = Math.round(unit * count);
    if (!S().sellAuction) return { start: 0, total, fee: feeFor(0, total, sellDays()) };
    const start = e.sp * count + 10;
    const bn = Math.max(total, start + 1);
    return { start, total: bn, fee: feeFor(start, bn, sellDays()) };
  }
  // The "who may buy" value: everyone, or town members (known once learned).
  function rightsValue() {
    if (S().sellTo !== 'town') return EVERYONE;
    const v = S().townRights;
    return v === '' || v == null || !isFinite(Number(v)) ? null : Number(v);
  }
  // What the Sell tab shows: each spare item with your changes (count, price, market or shop, ticked).
  function sellRows() {
    const sorted = C.sorted || { offload: [] };
    return sorted.offload.map((e) => {
      const o = state.sell[e.base] || {};
      const want = o.count != null ? Number(o.count) : S().sellQty === 'one' ? Math.min(1, e.count) : e.count;
      const count = Math.max(0, Math.min(e.have, want));
      const unit = o.unit > 0 ? Math.round(o.unit) : e.unit;
      const t = listTerms(e, count, unit);
      // the shop when your price, less the fee, is no more than what the shop pays
      const auto = Math.round(unit * count) - t.fee > e.sp * count ? 'market' : 'shop';
      return Object.assign({}, e, { count, unit, on: o.on === true, where: o.where || auto, terms: t, custom: o.unit > 0, cat: catOf(e) });
    });
  }
  // The rows the Sell tab shows: its filter, search and sort.
  function shownRows(rows) {
    const u = state.ui;
    const q = lc(u.sellQ || '');
    const out = (rows || sellRows()).filter((r) => inCat(r, u.sellCat) && (!q || lc(r.name).includes(q) || lc(r.why).includes(q)));
    const by = u.sellSort || 'value';
    out.sort((a, b) => (by === 'name' ? lc(a.name).localeCompare(lc(b.name)) : by === 'count' ? b.have - a.have : by === 'cat' ? a.cat.localeCompare(b.cat) || b.unit * b.count - a.unit * a.count : b.unit * b.count - a.unit * a.count));
    return out;
  }
  let OWN = false;
  async function listOne(row, h) {
    const days = sellDays();
    const rights = rightsValue();
    if (rights == null) throw new Error('"town members only" is not known yet (Sell tab: Teach it)');
    const t = listTerms(row, row.count, row.unit);
    const params = { town_id: h.id, item_id: row.itemId, itemcount: row.count, auctioncount: 1, sellrights: rights, auctionlength: days, description: '', direction: 'SELL', bidtype: 0, maxprice: t.total };
    if (t.start) params.auctionprice = t.start;
    let r;
    OWN = true;
    try {
      r = await ajax('call', 'building_market', 'putup', params);
    } catch (err) {
      r = { error: true, msg: err.message };
    } finally {
      OWN = false;
    }
    if (!r || r.error) {
      const msg = errText(r);
      log('Could not list ' + row.count + '× ' + row.name + ': ' + msg, 'warn');
      if (/can.?t be sold|cannot be sold|not be sold|not tradeable|not tradable/i.test(msg)) {
        state.keep[row.base] = true;
        log(row.name + " is kept from now on (the game won't let it on the market).");
      }
      save();
      return false;
    }
    const m = r.msg && typeof r.msg === 'object' ? r.msg : {};
    try {
      if (m.money != null && isFinite(Number(m.money))) Character.money = Number(m.money);
      if (m.deposit != null && isFinite(Number(m.deposit))) Character.deposit = Number(m.deposit);
    } catch (e) {
      /* the game updates them */
    }
    const cost = Number(m.costs);
    if (cost > 0) {
      const price = t.start ? Math.min(t.start, t.total) : t.total;
      const stage = Math.round(Math.trunc(price * 0.02 * 10 + days * 3) / cost);
      if (stage >= 1 && stage <= 20) state.stage = stage;
    }
    state.listings.unshift({ at: now(), days, base: row.base, itemId: row.itemId, name: row.name, count: row.count, unit: row.unit, start: t.start, total: t.total, to: rights === EVERYONE ? 'everyone' : 'town members', fee: cost > 0 ? cost : t.fee });
    if (state.listings.length > 100) state.listings.length = 100;
    log('Listed ' + row.count + '× ' + row.name + ' at the ' + h.name + ' market for ' + (rights === EVERYONE ? 'everyone' : 'town members') + ', ' + days + ' days: ' + (t.start ? 'auction from ' + money(t.start) + ', buy-now ' : '') + money(t.total) + ' (' + money(row.unit) + ' each; the shop pays ' + money(row.sp) + ')' + (cost > 0 ? ', fee ' + money(cost) : '') + '. Why: ' + row.why + '.', 'good');
    delete state.sell[row.base];
    save();
    return true;
  }
  const shopOf = (type) => (/^(right_arm|left_arm)$/.test(type) ? 'building_gunsmith' : /^(head|neck|body|belt|pants|foot)$/.test(type) ? 'building_tailor' : 'building_general');
  async function sellToShop(row, h) {
    const bi = G.bagItem(row.itemId);
    let r;
    try {
      r = await ajax('call', shopOf(row.type), 'sell', { inv_id: G.invId(bi), town_id: h.id, item_id: row.itemId, count: row.count, last_inv_id: G.lastInvId() });
    } catch (err) {
      r = { error: true, msg: err.message };
    }
    if (!r || r.error) {
      log('Could not sell ' + row.count + '× ' + row.name + ' to the shop: ' + errText(r), 'warn');
      return false;
    }
    log('Sold ' + row.count + '× ' + row.name + ' to the shop for about ' + money(row.count * row.sp) + '. Why: ' + row.why + '.', 'good');
    delete state.sell[row.base];
    save();
    return true;
  }
  // The ticked rows, all in one go: listed at the home-town market or sold to its shops. Only in your home town.
  async function sellNow(rows) {
    const h = G.homeTown();
    if (!h) throw new Error('no home town');
    if (!G.inHomeTown()) throw new Error('go to ' + h.name + ' first (you sell at its market and shops)');
    const todo = (rows || sellRows()).filter((r) => r.on && r.count > 0);
    if (todo.some((r) => r.where === 'market') && rightsValue() == null) throw new Error('"town members only" is not known yet (Sell tab: Teach it), or pick Everyone');
    let listed = 0;
    let sold = 0;
    C.selling = { done: 0, of: todo.length };
    for (const row of todo) {
      if (row.where === 'shop') {
        if (await sellToShop(row, h)) sold++;
      } else if (await listOne(row, h)) listed++;
      C.selling.done++;
      if (UI.ready && state.ui.open) UI.renderBody(true);
      await delay(TEST ? 0 : 700);
    }
    C.selling = null;
    news('Sold off at ' + h.name + ': ' + listed + ' listed on the market, ' + sold + ' sold to the shop' + (todo.length - listed - sold ? ', ' + (todo.length - listed - sold) + ' failed (Log)' : '') + '.', listed + sold ? 'good' : 'warn');
    await scan(false);
    return { listed, sold };
  }
  // Money from sales and items that didn't sell, at your home-town market, while you stand in it (free there).
  async function pickUp() {
    const h = G.homeTown();
    if (!h || !G.inHomeTown()) throw new Error('only in your home town (picking up elsewhere costs nuggets)');
    const nug0 = G.nuggets();
    const r = await ajax('call', 'building_market', 'fetch_all', { townId: h.id });
    state.fetchAt = now();
    if (!r || r.error) throw new Error('pick up: ' + errText(r));
    const got = Number(r.msg && r.msg.money) || 0;
    const n1 = G.nuggets();
    if (nug0 != null && n1 != null && n1 < nug0) news('Nuggets went from ' + nug0 + ' to ' + n1 + ' when picking up at the market. It should be free in your home town: send the Log.', 'warn');
    log('Picked up at the ' + h.name + ' market' + (got ? ': ' + money(got) : '') + '.', 'good');
    save();
    return got;
  }
  // Market prices for the items on the Sell list: one search each (at most 40), so the prices come from today's market.
  async function checkPrices(max) {
    const rows = sellRows().slice(0, Math.max(1, max || 40));
    let n = 0;
    C.checking = { done: 0, of: rows.length };
    for (const row of rows) {
      try {
        await search(row.name, 1, '');
        n++;
      } catch (e) {
        log('Prices for ' + row.name + ': ' + e.message, 'warn');
      }
      C.checking.done++;
      if (UI.ready && state.ui.open) UI.renderBody(true);
      await delay(TEST ? 0 : 400);
    }
    C.checking = null;
    if (C.sorted) for (const e of C.sorted.offload) Object.assign(e, suggestPrice(e));
    log('Market prices checked for ' + n + ' items.', 'good');
    return n;
  }
  // ---- learning "town members only": the sell window offers everyone / alliance / town members, and the number it
  // sends for "town members" isn't published. When you list something yourself, the helper reads it off that request.
  function watchAjax() {
    try {
      if (typeof Ajax === 'undefined' || Ajax.__twah || typeof Ajax.remoteCall !== 'function') return;
      const orig = Ajax.remoteCall;
      Ajax.remoteCall = function (win, action, params) {
        try {
          if (!OWN && win === 'building_market' && action === 'putup' && params && String(params.direction || 'SELL').toUpperCase() !== 'BUY' && params.sellrights != null) noteListing(params);
        } catch (e) {
          /* never in the game's way */
        }
        return orig.apply(this, arguments);
      };
      Ajax.__twah = true;
    } catch (e) {
      /* the game's Ajax isn't writable: set the value by hand */
    }
  }
  function noteListing(params) {
    const v = Number(params.sellrights);
    if (!isFinite(v)) return;
    state.learn.seen = { value: v, at: now(), item: G.itemName(params.item_id) };
    log('Saw your market listing of ' + state.learn.seen.item + ' with who-may-buy value ' + v + (state.learn.on ? '. Was it set to town members only? Answer on the Sell tab.' : '.'));
    save();
    if (UI.ready && state.ui.open) UI.renderBody();
  }
  function answerLearn(yes) {
    const seen = state.learn.seen;
    if (yes && seen) {
      S().townRights = String(seen.value);
      log('"Town members only" is ' + seen.value + ' (from your listing of ' + seen.item + ').', 'good');
    }
    state.learn = { on: !yes, seen: null };
    save();
  }
  function keepIt(base, yes) {
    if (yes) {
      state.keep[base] = true;
      delete state.sell[base];
      log('Keeping ' + G.itemName(base) + ' (never offered again; Sell tab → Kept to undo).');
    } else {
      delete state.keep[base];
      log('No longer keeping ' + G.itemName(base) + '.');
    }
    save();
    if (C.sorted) C.sorted = classify();
  }

  // ---------------------------------------------------------------- the loop
  function activePicks() {
    return Object.values(state.picks).filter((p) => !p.done && p.cap > 0 && p.mode !== 'off');
  }
  function soonestMs() {
    let soon = Infinity;
    for (const p of activePicks()) soon = Math.min(soon, p.endAt - now());
    return soon;
  }
  // Every second in the last seconds of an auction you defend, every 5 s in its last 90 s, every 20 s in its last
  // 10 minutes, else every refreshSec.
  const finalMs = () => (Math.max(Number(S().snipeSec) || 10, 3) + 3) * 1000;
  function nextDelay() {
    const s = S();
    const soon = soonestMs();
    if (soon <= 0 && soon > -30000) return 5000; // just ended: read until it shows as won or lost
    if (soon > 0 && soon <= finalMs()) return 1000;
    if (soon > 0 && soon <= 90000) return 5000;
    if (soon > 0 && soon <= 600000) return 20000;
    return Math.max(15, Number(s.refreshSec) || 60) * 1000;
  }
  let busy = false;
  async function cycle() {
    if (busy || !G.ready()) return;
    busy = true;
    try {
      const s = S();
      const soon = soonestMs();
      const final = soon > 0 && soon <= finalMs();
      if (final || now() - (C.refreshAt || 0) >= nextDelay() - 300) {
        // your bids and the watch list (an outbid offer moves from one to the other), every second near the end
        try {
          await readMine('all');
          C.readErr = '';
        } catch (e) {
          C.readErr = e.message;
          logOnce('readerr', 'Reading the market: ' + e.message, 'warn');
        }
        C.refreshAt = now();
        await findMissing(final);
        await actOnPicks();
      }
      if (!final && s.tgOn && now() - (C.tgAt || 0) >= Math.max(30, Number(s.tgSec) || 60) * 1000) {
        C.tgAt = now();
        try {
          await readTelegrams();
          C.tgErr = '';
        } catch (e) {
          C.tgErr = e.message;
          logOnce('tgerr', 'Telegrams: ' + e.message, 'warn');
        }
        if (C.refreshAt === 0) {
          await readMine('all').catch(() => null);
          C.refreshAt = now();
          await actOnPicks('outbid (telegram)');
        }
      }
      if (!final && s.huntOn && now() - (C.huntAt || 0) >= Math.max(60, Number(s.huntSec) || 120) * 1000) {
        C.huntAt = now();
        await hunt();
      }
    } catch (e) {
      log('Error: ' + e.message, 'warn');
    } finally {
      busy = false;
    }
    if (UI.ready && state.ui.open) UI.renderBody(true);
  }
  let loopTimer = null;
  async function loop() {
    clearTimeout(loopTimer);
    const t0 = now();
    if (G.ready() && haveLock()) await cycle();
    // one read a second near the end means one START a second: the time the reads took comes off the wait
    const wait = Math.max(150, Math.min(nextDelay(), 5000) - (now() - t0));
    loopTimer = setTimeout(loop, TEST ? 3600000 : wait);
  }

  // ---------------------------------------------------------------- panel
  const CSS =
    '#twah-btn{position:fixed;z-index:100000;left:10px;top:146px;padding:4px 10px;background:#6b2a2a;color:#f4e6c6;border:2px solid #3f1616;border-radius:6px;font:bold 12px Arial;cursor:pointer;box-shadow:0 2px 6px #0008;user-select:none}' +
    '#twah-btn.live{background:#a33}' +
    '#twah{position:fixed;z-index:100002;left:120px;top:60px;width:980px;max-width:96vw;min-width:520px;max-height:86vh;display:none;flex-direction:column;overflow:hidden;resize:horizontal;background:#f4e6c6;color:#2a1a0c;border:2px solid #6b2a2a;border-radius:8px;box-shadow:0 4px 18px #000b;font:12px Arial,sans-serif}' +
    '#twah .hd{display:flex;align-items:center;gap:6px;padding:6px 8px;background:#6b2a2a;color:#f4e6c6;border-radius:6px 6px 0 0;cursor:move}#twah .hd b{flex:1}' +
    '#twah .hd button{background:#f4e6c6;border:1px solid #3f1616;border-radius:4px;cursor:pointer}#twah .hd .mode{padding:1px 6px;border-radius:4px;background:#f4e6c6;color:#2a1a0c;font-weight:bold}#twah .hd .mode.live{background:#ffd34d}' +
    '#twah .tabs{display:flex;flex-wrap:wrap;gap:2px;padding:4px 6px 0;background:#e2cf9f}#twah .tabs span{padding:3px 8px;border-radius:4px 4px 0 0;cursor:pointer;background:#d4bd85}#twah .tabs span.on{background:#f4e6c6;font-weight:bold}' +
    '#twah .bd{overflow:auto;padding:6px 8px}#twah fieldset{border:1px solid #b89a5a;border-radius:6px;margin:0 0 6px;padding:4px 8px}#twah legend{font-weight:bold}' +
    '#twah .row{display:flex;align-items:center;gap:6px;margin:3px 0;flex-wrap:wrap}#twah .row label{flex:1}#twah .muted{color:#6b5536}#twah .ok{color:#2e6b1f}#twah .warn{color:#a33}#twah .good{color:#2e6b1f}' +
    '#twah button{font:12px Arial;padding:2px 7px;cursor:pointer}#twah input[type=number]{width:74px}#twah table{width:100%;border-collapse:collapse}#twah td,#twah th{padding:2px 3px;border-bottom:1px solid #e2cf9f;vertical-align:top;text-align:left}#twah th{font-size:11px;color:#6b5536;font-weight:normal}' +
    '#twah .log div{font:11px monospace;white-space:pre-wrap}#twah .log .good{color:#2e6b1f}#twah .log .warn{color:#a33}#twah tr.lead td{background:#e6f2d8}#twah tr.out td{background:#f6dede}#twah tr.end td{color:#8a7a60}#twah .deal{color:#2e6b1f;font-weight:bold}#twah tr.tick td{background:#e3f0d3}' +
    '#twah .chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}#twah .chip{padding:2px 8px;border:1px solid #b89a5a;border-radius:10px;background:#efe2c2;cursor:pointer;user-select:none}#twah .chip.on{background:#6b2a2a;color:#f4e6c6;border-color:#3f1616}#twah .chip i{color:#2e6b1f;font-style:normal}#twah .chip.on i{color:#cfe8b0}' +
    '#twah button.big{font-weight:bold;padding:3px 10px}#twah .bulk button{padding:1px 6px}#twah .one{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:430px}#twah table.sell{table-layout:auto}#twah table.sell select{max-width:90px}#twah table.sell td{padding:3px 4px}#twah .nw{white-space:nowrap}';
  const UI = {
    ready: false,
    init() {
      if (TEST || typeof document === 'undefined' || document.getElementById('twah')) return;
      const st = document.createElement('style');
      st.textContent = CSS;
      document.head.appendChild(st);
      UI.btn = document.createElement('div');
      UI.btn.id = 'twah-btn';
      UI.btn.title = 'TW Market Helper';
      document.body.appendChild(UI.btn);
      UI.el = document.createElement('div');
      UI.el.id = 'twah';
      document.body.appendChild(UI.el);
      UI.btn.addEventListener('click', () => {
        state.ui.open = !state.ui.open;
        save();
        UI.render();
        if (state.ui.open && state.ui.tab === 'sell') UI.autoScan();
      });
      UI.el.addEventListener('click', UI.onClick);
      UI.el.addEventListener('change', UI.onChange);
      UI.el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target.dataset && ev.target.dataset.enter) {
          ev.preventDefault();
          UI.onClick({ target: UI.el.querySelector('[data-a="' + ev.target.dataset.enter + '"]') || ev.target });
        }
      });
      // drag the bottom-right corner to make it wider or narrower: the width is kept
      try {
        let rt = null;
        new ResizeObserver(() => {
          clearTimeout(rt);
          rt = setTimeout(() => {
            const w = Math.round(UI.el.getBoundingClientRect().width);
            if (state.ui.open && w > 300 && w !== state.ui.w) {
              state.ui.w = w;
              save();
            }
          }, 400);
        }).observe(UI.el);
      } catch (e) {
        /* an old browser: the default width */
      }
      UI.ready = true;
      UI.render();
      setInterval(() => {
        UI.btnText();
        if (state.ui.open && (state.ui.tab === 'watch' || state.ui.tab === 'market')) UI.tickClocks();
      }, 1000);
    },
    btnText() {
      if (!UI.btn) return;
      const live = !!S().live;
      const n = activePicks().length;
      UI.btn.textContent = 'Market' + (n ? ' (' + n + ')' : '') + (live ? ' ●' : '');
      UI.btn.className = live ? 'live' : '';
    },
    render() {
      if (!UI.ready) return;
      UI.btnText();
      UI.el.style.display = state.ui.open ? 'flex' : 'none';
      if (state.ui.x != null) {
        UI.el.style.left = state.ui.x + 'px';
        UI.el.style.top = state.ui.y + 'px';
      }
      if (state.ui.w) UI.el.style.width = state.ui.w + 'px';
      if (!state.ui.open) return;
      const tabs = [
        ['sell', 'Sell'],
        ['watch', 'Auctions'],
        ['market', 'Browse'],
        ['hunt', 'Buy-now'],
        ['prices', 'Prices'],
        ['news', 'News'],
        ['settings', 'Settings'],
        ['log', 'Log'],
      ];
      UI.el.innerHTML =
        '<div class="hd"><b>TW Market Helper ' + VERSION + ' · ' + esc(G.name()) + '</b><span class="mode' + (S().live ? ' live' : '') + '">' + (S().live ? 'LIVE' : 'practice') + '</span><button data-a="close" title="Close (the Market button opens it again)">✕</button></div>' +
        '<div class="tabs">' + tabs.map((t) => '<span data-tab="' + t[0] + '" class="' + (state.ui.tab === t[0] ? 'on' : '') + '">' + t[1] + '</span>').join('') + '</div>' +
        '<div class="bd" id="twah-body"></div>';
      UI.drag(UI.el.querySelector('.hd'));
      UI.renderBody();
    },
    drag(handle) {
      handle.addEventListener('mousedown', (ev) => {
        if (ev.target.tagName === 'BUTTON') return;
        const r = UI.el.getBoundingClientRect();
        const dx = ev.clientX - r.left;
        const dy = ev.clientY - r.top;
        const move = (m) => {
          state.ui.x = Math.max(0, m.clientX - dx);
          state.ui.y = Math.max(0, m.clientY - dy);
          UI.el.style.left = state.ui.x + 'px';
          UI.el.style.top = state.ui.y + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          save();
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });
    },
    body() {
      return UI.el && UI.el.querySelector('#twah-body');
    },
    renderBody(soft) {
      const b = UI.body();
      if (!b) return;
      // a refresh never swallows a click or a half-typed number
      if (soft && b.contains(document.activeElement) && /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
      const tab = state.ui.tab;
      const top = b.scrollTop;
      b.innerHTML = tab === 'sell' ? UI.sellHtml() : tab === 'market' ? UI.marketHtml() : tab === 'hunt' ? UI.huntHtml() : tab === 'prices' ? UI.pricesHtml() : tab === 'news' ? UI.newsHtml() : tab === 'settings' ? UI.settingsHtml() : tab === 'log' ? UI.logHtml() : UI.watchHtml();
      b.scrollTop = top;
    },
    tickClocks() {
      const b = UI.body();
      if (!b) return;
      b.querySelectorAll('[data-end]').forEach((el) => (el.textContent = fmtLeft(Number(el.dataset.end) - now())));
    },
    priceCell(base, count) {
      const p = priceInfo(base);
      const parts = [];
      if (p.shop) parts.push('shop ' + money(p.shop));
      if (p.shopPays) parts.push('shop pays ' + money(p.shopPays));
      if (p.soldN) parts.push('went for ' + money(p.soldTypical) + (p.soldN > 1 ? ' (' + p.soldN + ')' : ''));
      if (p.bnN) parts.push('buy-now seen ' + (p.bnN > 1 && p.bnTypical !== p.bnLow ? 'from ' + money(p.bnLow) + ', typically ' + money(p.bnTypical) : money(p.bnLow)));
      return '<span class="muted">' + (parts.length ? parts.join(' · ') : 'no prices yet') + (count > 1 ? ' (each)' : '') + '</span>';
    },
    sellHtml() {
      const s = S();
      const h = G.homeTown();
      const here = G.inHomeTown();
      let html = '';
      const others = otherSellers();
      if (others.length)
        html += '<fieldset><legend>Others sell by themselves too</legend><div>' + others.map(esc).join('; ') + '. Two scripts selling from one bag get in each other\'s way.</div><div class="row"><button data-a="handsell">Let this panel do the selling</button><span class="muted">switches their own selling off (their panels switch it back)</span></div></fieldset>';
      const walk = h ? G.wayTime(h) : NaN;
      html += '<div class="muted">' + (h ? (here ? '<b class="ok">You are in ' + esc(h.name) + ': you can sell now.</b>' : '<b>Go to ' + esc(h.name) + '</b> to sell' + (isFinite(walk) ? ' (' + fmtWalk(walk) + ' away)' : '') + '. Pick and price everything here first.') : 'No home town: you sell at your home town\'s market and shops.') + '<br>' +
        (C.scanAt ? 'Sorted ' + fmtWhen(C.scanAt).slice(0, -3) + (C.quests ? ' · ' + C.quests.n + ' quests' : '') + (C.recipes ? ' · ' + C.recipes.n + ' recipes of your profession' : '') + (C.prot && C.prot.calc ? ' · best sets for ' + C.prot.jobs + ' jobs, duels, construction and travel' : '') : C.scanning ? 'Sorting your bag…' : 'Not sorted yet.') +
        (C.scanErr ? ' <span class="warn">' + esc(C.scanErr) + '</span>' : '') + '</div>';
      html += '<div class="row"><button data-a="scan">Sort my bag again</button><button data-a="checkprices"' + (C.checking ? ' disabled' : '') + '>' + (C.checking ? 'Checking ' + C.checking.done + '/' + C.checking.of + '…' : 'Check market prices') + '</button><button data-a="pickup"' + (here ? '' : ' disabled title="Only in your home town (elsewhere it costs nuggets)"') + '>Pick up at the market</button></div>';
      // how to list
      const learnOn = state.learn.on;
      const seen = state.learn.seen;
      html += '<fieldset><legend>How to list</legend><div class="row"><label style="flex:0;white-space:nowrap">Who may buy</label><select data-s="sellTo"><option value="all"' + (s.sellTo !== 'town' ? ' selected' : '') + '>Everyone</option><option value="town"' + (s.sellTo === 'town' ? ' selected' : '') + '>Town members only</option></select>' +
        '<label style="flex:0;white-space:nowrap">Days</label><select data-s="sellDays">' + [1, 2, 3, 4, 5, 6, 7].map((d) => '<option' + (sellDays() === d ? ' selected' : '') + '>' + d + '</option>').join('') + '</select></div>' +
        '<div class="row"><label><input type="checkbox" data-s="sellAuction"' + (s.sellAuction ? ' checked' : '') + '> An auction from the shop value + $10, with my price as the buy-now price (off: buy-now price only)</label></div>';
      if (seen && learnOn) html += '<div>You listed <b>' + esc(seen.item) + '</b> (who-may-buy value <b>' + seen.value + '</b>). Was it set to <b>town members</b>?</div><div class="row"><button data-a="learnyes">Yes, town members only</button><button data-a="learnno">No</button></div>';
      else if (s.sellTo === 'town' && rightsValue() == null)
        html += '<div class="warn">"Town members only" isn\'t known yet, so the market rows can\'t go up for your town.</div>' +
          (learnOn
            ? '<div>Waiting: open the market in ' + esc(h ? h.name : 'your town') + ', sell any one cheap item by hand and set who may buy it to <b>town members</b>. The helper reads the number off that listing.</div>'
            : '<div class="row"><span class="muted" style="flex:1">The game doesn\'t publish the number it sends for "town members". It is read once from a listing of yours.</span><button data-a="learn">Teach it</button></div>');
      else if (s.sellTo === 'town') html += '<div class="ok">Town members only: value ' + esc(s.townRights) + '.</div>';
      html += '</fieldset>';
      // the list
      if (!C.sorted) return html + '<div class="muted">' + (C.scanning ? 'Sorting your bag (quests, recipes, the best sets for every job)…' : 'Press "Sort my bag again".') + '</div>';
      const rows = sellRows();
      const on = rows.filter((r) => r.on && r.count > 0);
      const mk = on.filter((r) => r.where === 'market');
      const sh = on.filter((r) => r.where === 'shop');
      const mkTotal = mk.reduce((a, r) => a + r.terms.total, 0);
      const mkFee = mk.reduce((a, r) => a + r.terms.fee, 0);
      const shTotal = sh.reduce((a, r) => a + r.sp * r.count, 0);
      const u = state.ui;
      const shown = shownRows(rows);
      html += '<fieldset><legend>Can go (' + rows.length + ')</legend>';
      if (!rows.length) html += '<div class="muted">Nothing: everything in the bag is needed or kept.</div>';
      else {
        // the sell button: everything ticked, whatever the filter
        html += '<div class="row"><button data-a="sellall" class="big"' + (here && on.length && !C.selling ? '' : ' disabled') + '>' + (C.selling ? 'Selling ' + C.selling.done + '/' + C.selling.of + '…' : 'Sell the ' + on.length + ' ticked now: ' + mk.length + ' on the market, ' + sh.length + ' to the shop') + '</button>' +
          '<span class="muted">market: up to ' + money(mkTotal) + ' (fees about ' + money(mkFee) + ') · shop: ' + money(shTotal) + (on.length ? '' : ' · tick what you want to sell') + (on.length && !here ? ' · in ' + esc(h ? h.name : 'your home town') + ' only' : '') + '</span>' + (on.length ? '<button data-a="selclear">Untick everything</button>' : '') + '</div>';
        // filters, with how many there are and how many are ticked
        html += '<div class="chips">' + CATS.map((c) => {
          const n = rows.filter((r) => inCat(r, c[0])).length;
          const t = on.filter((r) => inCat(r, c[0])).length;
          if (!n && c[0] !== 'all') return '';
          return '<span data-cat="' + c[0] + '" class="chip' + ((u.sellCat || 'all') === c[0] ? ' on' : '') + '">' + c[1] + ' <b>' + n + '</b>' + (t ? ' <i>' + t + ' ticked</i>' : '') + '</span>';
        }).join('') + '</div>';
        html += '<div class="row"><input type="text" data-ui="sellQ" value="' + esc(u.sellQ || '') + '" placeholder="search a name or a reason (pistol, set, recipe…)" style="flex:1">' +
          '<label style="flex:0;white-space:nowrap">Sort</label><select data-ui="sellSort">' + [['value', 'value'], ['name', 'name'], ['count', 'how many you have'], ['cat', 'kind']].map((x) => '<option value="' + x[0] + '"' + ((u.sellSort || 'value') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select>' +
          '<label style="flex:0;white-space:nowrap">Start with</label><select data-s="sellQty"><option value="all"' + (S().sellQty !== 'one' ? ' selected' : '') + '>all spare</option><option value="one"' + (S().sellQty === 'one' ? ' selected' : '') + '>1 of each</option></select></div>';
        // what the buttons do: only the rows shown
        const label = shown.length === rows.length ? 'all ' + rows.length : 'the ' + shown.length + ' shown';
        html += '<div class="row bulk"><span class="muted">For ' + label + ':</span><button data-a="selall">Tick</button><button data-a="selnone">Untick</button><button data-a="qty1">Qty 1</button><button data-a="qtyall">Qty all spare</button><button data-a="allmarket">Market</button><button data-a="allshop">Shop</button><button data-a="resetprices">Suggested prices</button></div>';
        html += '<table class="sell"><tr><th></th><th>Item · why it can go · prices seen</th><th>Kind</th><th>Sell</th><th>Price each</th><th>Where</th><th>You get</th><th></th></tr>';
        for (const r of shown) {
          const get = r.where === 'shop' ? '<b>' + money(r.sp * r.count) + '</b><div class="muted">from the shop</div>' : '<b>' + money(r.terms.total) + '</b><div class="muted">' + (r.terms.start ? 'bids from ' + money(r.terms.start) + ' · ' : '') + 'fee ~' + money(r.terms.fee) + '</div>';
          const pi = priceInfo(r.base);
          const seen = [r.store ? 'shop ' + money(r.store) : '', 'pays ' + money(r.sp), pi.soldN ? 'went for ' + money(pi.soldTypical) : '', pi.bnN ? 'buy-now seen ' + money(pi.bnLow) + (pi.bnN > 1 && pi.bnTypical !== pi.bnLow ? '–' + money(pi.bnTypical) : '') : ''].filter(Boolean).join(' · ');
          html +=
            '<tr class="' + (r.on ? 'tick' : 'off') + '"><td><input type="checkbox" data-son="' + r.base + '"' + (r.on ? ' checked' : '') + '></td>' +
            '<td><b>' + esc(r.name) + '</b> <span class="muted">×' + r.have + ' in the bag</span><div class="muted one" title="' + esc(r.why) + '">' + esc(r.why) + '</div><div class="muted one">' + esc(seen) + '</div></td>' +
            '<td class="muted">' + (r.cat === 'weapons' ? (r.shot ? 'gun' : 'weapon') : CAT_NAME[r.cat] || '') + (r.isSet ? '<br>set' : '') + '</td>' +
            '<td><input type="number" min="0" max="' + r.have + '" data-scount="' + r.base + '" value="' + r.count + '" style="width:52px"></td>' +
            '<td><input type="number" min="1" data-sunit="' + r.base + '" value="' + r.unit + '" style="width:80px"><div class="muted one" title="' + esc(r.custom ? 'your price' : r.basis) + '">' + esc(r.custom ? 'your price' : r.tag) + '</div></td>' +
            '<td><select data-swhere="' + r.base + '"><option value="market"' + (r.where === 'market' ? ' selected' : '') + '>Market</option><option value="shop"' + (r.where === 'shop' ? ' selected' : '') + '>Shop</option></select></td>' +
            '<td style="min-width:110px">' + get + '</td><td><button data-a="keep" data-b="' + r.base + '" title="Never offer it again (Kept list to undo)">Keep</button></td></tr>';
        }
        html += '</table>';
        if (!shown.length) html += '<div class="muted">Nothing here with this filter.</div>';
      }
      html += '<div class="muted">Never offered: what a quest asks for, ingredients of your profession\'s recipes (learned or not), what you wear, a piece of your best set for any job, duels, construction or travel, the copies kept to upgrade a piece, AutoFarm\'s stock list and kept items, food, buffs and boxes up to ' + S().keepUsable + ' of each, premium items, and anything above your level. Nothing is ticked until you tick it. Where says Shop when your price, less the fee, is no more than the shop pays.</div></fieldset>';
      // listed by this panel
      if (state.listings.length)
        html += '<details><summary><b>Listed by this panel</b> (' + state.listings.length + ')</summary><table>' + state.listings.slice(0, 30).map((L) => '<tr><td>' + fmtWhen(L.at).slice(0, -3) + '</td><td>' + L.count + '× ' + esc(L.name) + '</td><td>' + (L.start ? 'from ' + money(L.start) + ', ' : '') + 'buy-now ' + money(L.total) + '</td><td>' + esc(L.to) + ', ' + L.days + ' d</td><td>ends ' + fmtWhen(L.at + L.days * 86400000).slice(0, -3) + '</td></tr>').join('') + '</table></details>';
      // kept
      const kept = (C.sorted.kept || []).filter((e) => !/^usable|^can't be sold|^special/.test(e.why));
      html += '<details><summary><b>Kept (' + kept.length + ')</b> and why</summary><table>' + kept.map((e) => '<tr><td>' + e.have + '× ' + esc(e.name) + '</td><td class="muted">' + esc(e.why) + '</td><td>' + (state.keep[e.base] ? '<button data-a="unkeep" data-b="' + e.base + '">Unkeep</button>' : '') + '</td></tr>').join('') + '</table><div class="muted">Food, buffs, boxes, special items and what can\'t be sold aren\'t listed here.</div></details>';
      return html;
    },
    statusOf(p, o) {
      if (p.done) return p.status || p.done;
      const d = o ? decide(p, o) : null;
      if (d && d.act !== 'bid') return d.why;
      return p.status || (d ? 'bids ' + money(d.amount) + ' at the next read' : 'not read yet');
    },
    watchHtml() {
      const s = S();
      let html = '';
      if (!s.live) html += '<div class="warn"><b>Practice:</b> nothing is bid. It says in the log what it would bid. Settings → Turn on live bidding.</div>';
      if (!(Number(s.totalCap) > 0)) html += '<div class="warn">No total cap yet (Settings): nothing is bid until you set one.</div>';
      html += '<div class="muted">' + money(G.bank()) + ' in the bank · ' + money(G.cash()) + ' cash · ' + money(heldNow()) + ' held in leading bids' + (Number(s.totalCap) > 0 ? ' (total cap ' + money(s.totalCap) + ')' : '') + ' · read ' + (C.readAt ? fmtWhen(C.readAt).slice(-8) : 'not yet') + (C.readErr ? ' <span class="warn">' + esc(C.readErr) + '</span>' : '') + '</div>';
      html += '<div class="row"><button data-a="refresh">Read my bids now</button><span class="muted">Add auctions from the Browse tab. Your own bids show up here by themselves.</span></div>';
      const picks = Object.values(state.picks).sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || a.endAt - b.endAt);
      if (!picks.length) return html + '<div class="muted">Nothing watched yet.</div>';
      html += '<table><tr><th>Item</th><th>Offer now</th><th>Leads</th><th>Ends</th><th>Your cap</th><th>How</th><th></th></tr>';
      for (const p of picks) {
        const o = C.offers[p.id];
        const cls = p.done ? 'end' : p.mine ? 'lead' : p.myBid || p.current ? 'out' : '';
        const leader = p.mine ? '<b class="ok">you</b>' : p.bidder ? (isPartner(p.bidder) ? '<b>' + esc(p.bidder) + '</b> (yours)' : esc(p.bidder)) : p.current ? 'someone' : '<span class="muted">no bids</span>';
        html +=
          '<tr class="' + cls + '"><td><b>' + p.count + '× ' + esc(p.name) + '</b><br><span class="muted">' + esc(p.seller || '?') + (p.town && p.town.name ? ' · ' + esc(p.town.name) : '') + '</span><br>' + UI.priceCell(p.base, p.count) + '</td>' +
          '<td class="nw">' + (p.current ? money(p.current) : p.start ? 'start ' + money(p.start) : '—') + (p.buyNow ? '<br><span class="muted">buy-now ' + money(p.buyNow) + '</span>' : '') + '</td>' +
          '<td>' + leader + '</td>' +
          '<td class="nw">' + (p.done ? '<b>' + esc(p.done) + '</b>' : '<span data-end="' + p.endAt + '">' + fmtLeft(p.endAt - now()) + '</span><br><span class="muted">' + fmtWhen(p.endAt).slice(0, -3) + '</span>') + '</td>' +
          '<td>' + (p.done ? (p.cap ? money(p.cap) : '') : p.seller && isOwn(p.seller) ? '<span class="muted">yours: by hand</span>' : '<input type="number" min="0" step="1" data-cap="' + p.id + '" value="' + (p.cap || '') + '" placeholder="none">') + '</td>' +
          '<td>' + (p.done ? '' : '<select data-mode="' + p.id + '">' + Object.keys(MODES).map((k) => '<option value="' + k + '"' + (p.mode === k ? ' selected' : '') + '>' + MODES[k] + '</option>').join('') + '</select>') + '<br><span class="muted">' + esc(UI.statusOf(p, o)) + '</span></td>' +
          '<td><button data-a="unpick" data-b="' + p.id + '" title="Stop watching (the game\'s own watch list keeps it)">✕</button></td></tr>';
      }
      html += '</table>';
      html += '<div class="muted">Snipe: when someone else leads, it bids in the last ' + snipeWindow() + ' seconds (checking every second): the offer + ' + money(s.raiseBy) + ' or + ' + s.raisePct + '%, never above your cap. Keep on top: bids again as soon as you\'re outbid. Your characters never bid against each other.</div>';
      if (picks.some((p) => p.done)) html += '<div class="row"><button data-a="cleardone">Clear ended ones</button></div>';
      return html;
    },
    marketHtml() {
      const u = state.ui;
      let html = '<div class="row"><input type="text" data-u="q" data-enter="search" value="' + esc(u.q || '') + '" placeholder="item name, e.g. chest" style="flex:1"><button data-a="search">Search</button><span class="muted">' + S().searchPages + ' pages</span></div>';
      const list = (C.results || []).slice().sort((a, b) => a.endAt - b.endAt);
      if (C.searchErr) html += '<div class="warn">' + esc(C.searchErr) + '</div>';
      if (!C.searchedAt) return html + '<div class="muted">Search for an item to see who sells it, the offers, buy-now prices, the shop values and what it went for before. Watch one to defend it.</div>';
      html += '<div class="muted">' + list.length + ' offers for "' + esc(C.searchedFor) + '" · ' + fmtWhen(C.searchedAt) + '</div>';
      html += '<table><tr><th>Item</th><th>Offer now</th><th>Buy-now</th><th>Ends</th><th>Seller · distance</th><th></th></tr>';
      for (const o of list) {
        const pi = priceInfo(o.base);
        const unitBn = o.buyNow / o.count;
        const deal = o.buyNow && pi.shopPays && unitBn < pi.shopPays ? '<br><span class="deal">under the shop\'s ' + money(pi.shopPays) + '</span>' : o.buyNow && pi.soldN && unitBn < pi.soldTypical * 0.7 ? '<br><span class="deal">under what it went for</span>' : '';
        const walk = G.wayTime(o.town);
        const picked = state.picks[o.id];
        html +=
          '<tr class="' + (o.mine ? 'lead' : '') + '"><td><b>' + o.count + '× ' + esc(o.name) + '</b><br>' + UI.priceCell(o.base, o.count) + '</td>' +
          '<td class="nw">' + (o.current ? money(o.current) + (o.mine ? ' <b class="ok">you</b>' : o.bidder ? '<br><span class="muted">' + esc(o.bidder) + '</span>' : '') : o.start ? '<span class="muted">start</span> ' + money(o.start) : '—') + '</td>' +
          '<td class="nw">' + (o.buyNow ? money(o.buyNow) + (o.count > 1 ? '<br><span class="muted">' + money(unitBn) + ' each</span>' : '') + deal : '—') + '</td>' +
          '<td class="nw"><span data-end="' + o.endAt + '">' + fmtLeft(o.endAt - now()) + '</span></td>' +
          '<td>' + esc(o.seller || '?') + (isOwn(o.seller) ? ' <b>(yours)</b>' : '') + '<br><span class="muted">' + esc(o.town.name) + (isFinite(walk) ? ' · ' + fmtWalk(walk) : '') + '</span></td>' +
          '<td class="nw">' + (picked ? '<span class="ok">watching</span>' : isOwn(o.seller) ? '<span class="muted">yours</span>' : '<input type="number" min="0" data-wcap="' + o.id + '" placeholder="cap $" title="The most you\'d pay for this offer"><br><button data-a="watch" data-b="' + o.id + '">Watch</button>') + (o.buyNow && !isOwn(o.seller) ? ' <button data-a="buynow" data-b="' + o.id + '" title="Buy it now for ' + money(o.buyNow) + '">Buy ' + money(o.buyNow) + '</button>' : '') + '</td></tr>';
      }
      html += '</table><div class="muted">Cap = the most you\'d pay for that offer (all its items). Watch puts it on the game\'s watch list too. Buy asks before it buys.</div>';
      return html;
    },
    huntHtml() {
      const s = S();
      let html = '<fieldset><legend>Buy at the buy-now price</legend><div>Every ' + Math.round(s.huntSec / 60) + ' min it searches the market for each line below. A listing whose buy-now price per item is at most your limit is bought at once, from your ' + (s.payFrom === 'cash' ? 'cash' : 'bank account') + ', within the daily buy-now cap (' + money(s.dayBuyCap) + ', ' + money(today().n) + ' used today).</div>';
      html += '<div class="row"><label><input type="checkbox" data-s="huntOn"' + (s.huntOn ? ' checked' : '') + '> On</label>' + (s.huntOn && !(s.dayBuyCap > 0) ? '<span class="warn">Set a daily buy-now cap in Settings.</span>' : '') + '<button data-a="huntnow">Look now</button></div>';
      html += '<table><tr><th>Item name has</th><th>At most, each</th><th>On</th><th>Worth (seen)</th><th></th></tr>';
      state.hunt.forEach((r, i) => {
        const base = Object.keys(eco.items).find((k) => lc(eco.items[k].n) === lc(r.pattern));
        html += '<tr><td>' + esc(r.pattern) + '</td><td><input type="number" min="0" data-hmax="' + i + '" value="' + (r.max || '') + '"></td><td><input type="checkbox" data-hon="' + i + '"' + (r.on ? ' checked' : '') + '></td><td>' + (base ? UI.priceCell(Number(base), 1) : '<span class="muted">—</span>') + '</td><td><button data-a="hdel" data-b="' + i + '">✕</button></td></tr>';
      });
      html += '</table><div class="row"><input type="text" data-u="hq" data-enter="hadd" placeholder="item name (or part of it)" style="flex:1"><input type="number" min="0" data-u="hm" placeholder="$ each at most"><button data-a="hadd">Add</button></div></fieldset>';
      return html;
    },
    pricesHtml() {
      const q = lc(state.ui.pq || '');
      const keys = Object.keys(eco.items).filter((k) => !q || lc(eco.items[k].n).includes(q));
      keys.sort((a, b) => lc(eco.items[a].n).localeCompare(lc(eco.items[b].n)));
      let html = '<div class="row"><input type="text" data-u="pq" value="' + esc(state.ui.pq || '') + '" placeholder="filter by name" style="flex:1"><button data-a="pfilter">Filter</button></div>';
      html += '<div class="muted">Shop price and what the shop pays come from the game\'s own item list (the numbers the wiki shows). Buy-now prices, offers and "went for" are what this browser saw on the market: they grow with every search and every auction you watch. ' + Object.keys(eco.items).length + ' items so far.</div>';
      html += '<table><tr><th>Item</th><th>Shop</th><th>Shop pays</th><th>Buy-now seen</th><th>Offers seen</th><th>Went for</th></tr>';
      for (const k of keys.slice(0, 300)) {
        const p = priceInfo(Number(k));
        html += '<tr><td>' + esc(eco.items[k].n) + '</td><td>' + (p.shop ? money(p.shop) : '—') + '</td><td>' + (p.shopPays ? money(p.shopPays) : '—') + '</td><td>' + (p.bnN ? money(p.bnLow) + '–' + money(p.bnTypical) + ' (' + p.bnN + ')' : '—') + '</td><td>' + (p.bidTypical ? money(p.bidTypical) : '—') + '</td><td>' + (p.soldN ? money(p.soldTypical) + ' (' + p.soldN + ')' : '—') + '</td></tr>';
      }
      html += '</table>';
      html += '<fieldset><legend>Share prices between your characters</legend><div class="muted">Each browser keeps its own list. Copy it here, paste it into the other character\'s Market Helper, press Add.</div><div class="row"><button data-a="pexport">Copy my price list</button><button data-a="pimport">Add a pasted list</button></div><textarea data-u="ptext" style="width:100%;height:50px" placeholder="paste here"></textarea></fieldset>';
      return html;
    },
    newsHtml() {
      if (!state.news.length) return '<div class="muted">Nothing yet. Outbid telegrams from the game, wins, losses and buy-now purchases show up here.</div>' + (C.tgErr ? '<div class="warn">' + esc(C.tgErr) + '</div>' : '');
      return (C.tgErr ? '<div class="warn">' + esc(C.tgErr) + '</div>' : '') + '<div class="row"><button data-a="tgnow">Read telegrams now</button><button data-a="clearnews">Clear</button></div><div class="log">' + state.news.map((n) => '<div class="' + n.l + '">' + fmtWhen(n.at).slice(0, -3) + '  ' + esc(n.m) + '</div>').join('') + '</div>';
    },
    settingsHtml() {
      const s = S();
      const chk = (k, l) => '<div class="row"><label><input type="checkbox" data-s="' + k + '"' + (s[k] ? ' checked' : '') + '> ' + l + '</label></div>';
      const numIn = (k, l) => '<div class="row"><label>' + l + '</label><input type="number" min="0" data-s="' + k + '" value="' + esc(s[k]) + '"></div>';
      return (
        '<fieldset><legend>Live bidding</legend>' +
        (s.live
          ? '<div class="ok"><b>LIVE:</b> it bids for real, within your caps.</div><div class="row"><button data-a="practice">Back to practice</button></div>'
          : '<div><b>Practice</b> now: it only says what it would bid.</div><div class="row"><button data-a="golive">Turn on live bidding…</button><span class="muted">asks you first, with your caps</span></div>') +
        '</fieldset>' +
        '<fieldset><legend>Money</legend>' +
        '<div class="row"><label>Pay bids from</label><select data-s="payFrom">' + [['bank', 'Bank account only'], ['bankcash', 'Bank account, else cash'], ['cash', 'Cash only']].map((x) => '<option value="' + x[0] + '"' + (s.payFrom === x[0] ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div>' +
        numIn('totalCap', 'Total cap: all my leading bids together hold at most ($)') +
        numIn('dayBuyCap', 'Buy-now purchases a day at most ($, Buy-now tab)') +
        '<div class="muted">A bid takes the money at once; when you\'re outbid the game pays it back where it came from. Dollars only: the market never takes nuggets, and this script never picks anything up (picking up from another town costs nuggets).</div></fieldset>' +
        '<fieldset><legend>Bidding</legend>' +
        numIn('snipeSec', 'Snipe: bid in the last this many seconds') +
        numIn('laterSnipeSec', 'A character that isn\'t first in my list: from this many seconds') +
        numIn('raiseBy', 'Raise the offer by at least ($)') +
        numIn('raisePct', '... or by this many % if that\'s more') +
        numIn('refreshSec', 'Read my bids every (seconds) when nothing ends soon') +
        '</fieldset>' +
        '<fieldset><legend>Your characters</legend><div class="row"><label>On this world (comma separated, the main one first)</label><input type="text" data-s="chars" value="' + esc(s.chars) + '" style="width:220px"></div>' +
        '<div class="muted">Never bids against them, never on what they sell. The first one snipes from ' + s.snipeSec + ' s, the others from ' + s.laterSnipeSec + ' s. Pick each auction on one character only. This character: ' + esc(G.name()) + (charList().length ? ' (number ' + (myRank() + 1) + ')' : '') + '.</div></fieldset>' +
        '<fieldset><legend>Selling (Sell tab)</legend>' +
        numIn('keepProducts', 'Of each product nothing needs, keep') +
        numIn('keepUpgrade', 'Copies kept of an upgradeable piece I wear or a set uses (TW AutoFarm\'s count wins when it runs)') +
        numIn('pricePct', 'With no market prices seen: 0 = what the shop pays, 100 = the shop\'s price') +
        chk('otherRecipes', 'Offer recipes for another profession') +
        chk('knownRecipes', 'Offer recipes I already know') +
        chk('sellNewerUnused', 'Offer clothes no set of mine uses, even when as new as what I wear') +
        chk('sellLoneSetPieces', 'Offer set pieces no set of mine uses (kept by default for the set bonus)') +
        chk('offerUsable', 'Offer potions, food, buffs and boxes above the number below') +
        numIn('keepUsable', 'Of each potion, food, buff or box, keep') +
        '<div class="row"><label>Duel style (for the duel sets it keeps)</label><select data-s="duelStyle">' + ['auto', 'melee', 'shooter'].map((v) => '<option' + (s.duelStyle === v ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></div>' +
        '</fieldset>' +
        '<fieldset><legend>Telegrams and messages</legend>' +
        chk('tgOn', 'Read the game\'s "You were outbid" telegrams (it opens them, so they show as read)') +
        numIn('tgSec', 'Every (seconds)') +
        chk('notify', 'A message in the game when something happens') +
        chk('sound', 'A beep too') +
        numIn('searchPages', 'Pages a market search reads (1-10)') +
        numIn('huntSec', 'Buy-now tab: look every (seconds)') +
        '</fieldset>'
      );
    },
    logHtml() {
      return '<div class="log">' + state.log.slice(-200).reverse().map((l) => '<div class="' + l.l + '">' + l.t + ' ' + esc(l.m) + '</div>').join('') + '</div>';
    },
    val(name) {
      const el = UI.el.querySelector('[data-u="' + name + '"]');
      return el ? el.value : '';
    },
    onClick(ev) {
      const t = ev.target;
      if (!t || !t.dataset) return;
      if (t.dataset.tab) {
        state.ui.tab = t.dataset.tab;
        save();
        UI.render();
        if (state.ui.tab === 'sell') UI.autoScan();
        return;
      }
      const chip = t.closest ? t.closest('[data-cat]') : null;
      if (chip) {
        state.ui.sellCat = chip.dataset.cat;
        save();
        return UI.renderBody();
      }
      const a = t.dataset.a;
      if (!a) return;
      const b = Number(t.dataset.b);
      const done = () => UI.renderBody();
      const fail = (e) => {
        log(e.message, 'warn');
        done();
      };
      if (a === 'close') {
        state.ui.open = false;
        save();
        return UI.render();
      }
      if (a === 'search') {
        state.ui.q = UI.val('q').trim();
        save();
        t.disabled = true;
        C.searchErr = '';
        return search(state.ui.q, S().searchPages, state.ui.type)
          .then((list) => {
            C.results = list;
            C.searchedAt = now();
            C.searchedFor = state.ui.q;
          })
          .catch((e) => (C.searchErr = e.message))
          .then(done);
      }
      if (a === 'watch') {
        const o = (C.results || []).find((x) => x.id === b);
        const inp = UI.el.querySelector('[data-wcap="' + b + '"]');
        if (o) watchOffer(o, inp ? Number(inp.value) : 0, 'snipe').then(done, fail);
        return;
      }
      if (a === 'buynow') {
        const o = (C.results || []).find((x) => x.id === b);
        if (!o) return;
        const bidtype = payType(o.buyNow);
        if (bidtype == null) return alert('Not enough money for ' + money(o.buyNow) + ' (' + money(G.bank()) + ' in the bank, ' + money(G.cash()) + ' cash).');
        if (!confirm('Buy ' + o.count + '× ' + o.name + ' now for ' + money(o.buyNow) + ' from your ' + purse(bidtype) + '?\nSeller ' + (o.seller || '?') + ', pick it up at the market in ' + (o.town.name || 'the seller\'s town') + '.')) return;
        t.disabled = true;
        const p = state.picks[o.id] || addPick(o, o.buyNow, 'buynow', false);
        p.cap = Math.max(p.cap || 0, o.buyNow);
        const wasLive = S().live;
        const back = () => {
          if (!wasLive) S().live = false; // you said yes to this one purchase only
          save();
        };
        S().live = true;
        placeBid(p, o, { act: 'bid', amount: o.buyNow, bidtype, instant: true }, 'bought by you')
          .then(back, (e) => {
            back();
            throw e;
          })
          .then(done, fail);
        return;
      }
      if (a === 'unpick') {
        delete state.picks[b];
        save();
        return done();
      }
      if (a === 'cleardone') {
        for (const id of Object.keys(state.picks)) if (state.picks[id].done) delete state.picks[id];
        save();
        return done();
      }
      if (a === 'refresh') {
        t.disabled = true;
        return readMine('all')
          .then(() => actOnPicks())
          .then(done, fail);
      }
      if (a === 'tgnow') {
        t.disabled = true;
        return readTelegrams().then(done, fail);
      }
      if (a === 'clearnews') {
        state.news = [];
        save();
        return done();
      }
      if (a === 'huntnow') {
        t.disabled = true;
        return hunt().then(done, fail);
      }
      if (a === 'hadd') {
        const pat = UI.val('hq').trim();
        const max = Number(UI.val('hm'));
        if (!pat || !(max > 0)) return alert('Type a name and the most you\'d pay for one.');
        state.hunt.push({ pattern: pat, max: Math.round(max), on: true });
        save();
        return done();
      }
      if (a === 'hdel') {
        state.hunt.splice(b, 1);
        save();
        return done();
      }
      if (a === 'pfilter') {
        state.ui.pq = UI.val('pq');
        save();
        return done();
      }
      if (a === 'pexport') {
        const text = ecoExport();
        const ta = UI.el.querySelector('[data-u="ptext"]');
        if (ta) {
          ta.value = text;
          ta.select();
        }
        try {
          navigator.clipboard.writeText(text);
        } catch (e) {
          /* selected in the box instead */
        }
        return log('Price list copied (' + Object.keys(eco.items).length + ' items).', 'good');
      }
      if (a === 'pimport') {
        try {
          const n = ecoImport(UI.val('ptext'));
          log('Added ' + n + ' prices from the pasted list.', 'good');
        } catch (e) {
          log('Pasted list: ' + e.message, 'warn');
        }
        return done();
      }
      if (a === 'scan') {
        t.disabled = true;
        return UI.runScan(true);
      }
      if (a === 'checkprices') {
        t.disabled = true;
        checkPrices(40).then(done, fail);
        return;
      }
      if (a === 'pickup') {
        t.disabled = true;
        pickUp()
          .then(() => scan(false))
          .then(done, fail);
        return;
      }
      if (a === 'handsell') return handSelling(), done();
      if (a === 'learn') {
        state.learn = { on: true, seen: null };
        save();
        return done();
      }
      if (a === 'learnyes' || a === 'learnno') return answerLearn(a === 'learnyes'), done();
      if (a === 'keep') return keepIt(b, true), done();
      if (a === 'unkeep') return keepIt(b, false), done();
      if (a === 'selall' || a === 'selnone' || a === 'allmarket' || a === 'allshop' || a === 'resetprices' || a === 'qty1' || a === 'qtyall') {
        for (const r of shownRows()) {
          const o = state.sell[r.base] || (state.sell[r.base] = {});
          if (a === 'selall') o.on = true;
          if (a === 'selnone') o.on = false;
          if (a === 'allmarket') o.where = 'market';
          if (a === 'allshop') o.where = 'shop';
          if (a === 'resetprices') delete o.unit;
          if (a === 'qty1') o.count = Math.min(1, r.have);
          if (a === 'qtyall') delete o.count;
        }
        save();
        return done();
      }
      if (a === 'selclear') {
        for (const k of Object.keys(state.sell)) state.sell[k].on = false;
        save();
        return done();
      }
      if (a === 'sellall') {
        const h = G.homeTown();
        const rows = sellRows().filter((r) => r.on && r.count > 0);
        const mk = rows.filter((r) => r.where === 'market');
        const sh = rows.filter((r) => r.where === 'shop');
        const to = S().sellTo === 'town' ? 'town members only' : 'everyone';
        const msg =
          'At ' + (h ? h.name : 'your home town') + ':\n\n' +
          (mk.length ? 'List ' + mk.length + ' on the market for ' + to + ', ' + sellDays() + ' days' + (S().sellAuction ? ' (auctions from the shop value + $10)' : '') + ': up to ' + money(mk.reduce((x, r) => x + r.terms.total, 0)) + ', fees about ' + money(mk.reduce((x, r) => x + r.terms.fee, 0)) + '\n' : '') +
          (sh.length ? 'Sell ' + sh.length + ' to the shop for about ' + money(sh.reduce((x, r) => x + r.sp * r.count, 0)) + '\n' : '') +
          '\n' + rows.slice(0, 25).map((r) => '  ' + r.count + '× ' + r.name + ': ' + (r.where === 'shop' ? 'shop ' + money(r.sp * r.count) : 'market ' + money(r.terms.total))).join('\n') + (rows.length > 25 ? '\n  … and ' + (rows.length - 25) + ' more' : '');
        if (!confirm(msg)) return;
        t.disabled = true;
        sellNow(rows).then(done, fail);
        return;
      }
      if (a === 'golive') return goLive(), UI.render();
      if (a === 'practice') {
        S().live = false;
        log('Back to practice: nothing is bid.', 'good');
        save();
        return UI.render();
      }
    },
    onChange(ev) {
      const t = ev.target;
      if (t.dataset.ui) {
        state.ui[t.dataset.ui] = t.value;
        save();
        setTimeout(() => UI.renderBody(), 0);
        return;
      }
      const sb = t.dataset.son || t.dataset.scount || t.dataset.sunit || t.dataset.swhere;
      if (sb) {
        const o = state.sell[sb] || (state.sell[sb] = {});
        if (t.dataset.son) o.on = t.checked;
        if (t.dataset.scount) o.count = Math.max(0, Math.round(Number(t.value) || 0));
        if (t.dataset.sunit) {
          const v = Math.round(Number(t.value) || 0);
          if (v > 0) o.unit = v;
          else delete o.unit;
        }
        if (t.dataset.swhere) o.where = t.value === 'shop' ? 'shop' : 'market';
        save();
        setTimeout(() => UI.renderBody(), 0);
        return;
      }
      if (t.dataset.cap) {
        const p = state.picks[t.dataset.cap];
        if (p) {
          p.cap = Math.max(0, Math.round(Number(t.value) || 0));
          log(p.name + ': cap ' + (p.cap ? money(p.cap) : 'none') + '.');
          save();
          setTimeout(() => UI.renderBody(), 0);
        }
        return;
      }
      if (t.dataset.mode) {
        const p = state.picks[t.dataset.mode];
        if (p && MODES[t.value]) {
          p.mode = t.value;
          log(p.name + ': ' + MODES[p.mode] + '.');
          save();
          setTimeout(() => UI.renderBody(), 0);
        }
        return;
      }
      if (t.dataset.hmax != null) {
        const r = state.hunt[Number(t.dataset.hmax)];
        if (r) r.max = Math.round(Number(t.value) || 0);
        return save();
      }
      if (t.dataset.hon != null) {
        const r = state.hunt[Number(t.dataset.hon)];
        if (r) r.on = t.checked;
        return save();
      }
      const k = t.dataset.s;
      if (!k) return;
      const s = S();
      if (t.type === 'checkbox') s[k] = t.checked;
      else if (t.type === 'number') s[k] = Math.max(0, Number(t.value) || 0);
      else s[k] = t.value;
      save();
      UI.btnText();
      if (/^(keepProducts|keepUpgrade|pricePct|otherRecipes|knownRecipes|sellNewerUnused|sellLoneSetPieces|duelStyle|offerUsable|keepUsable)$/.test(k) && C.sorted) C.sorted = classify();
      if (/^(sellTo|sellDays|sellAuction|sellQty)$/.test(k)) setTimeout(() => UI.renderBody(), 0);
      if (k === 'duelStyle') C.prot = null; // the duel sets change
    },
    autoScan() {
      if (C.scanning || (C.scanAt && now() - C.scanAt < 10 * 60000)) return;
      UI.runScan(false);
    },
    runScan(force) {
      C.scanning = true;
      UI.renderBody();
      return scan(force)
        .catch((e) => log('Sorting: ' + e.message, 'warn'))
        .then(() => {
          C.scanning = false;
          UI.renderBody();
        });
    },
  };
  // Live bidding needs your yes, with the caps in front of you.
  function goLive() {
    const s = S();
    const picks = activePicks();
    if (!(Number(s.totalCap) > 0)) return alert('Set a total cap first (Settings → Money).');
    const lines = picks.map((p) => '  ' + p.count + '× ' + p.name + ': up to ' + money(p.cap) + ' (' + MODES[p.mode] + ')');
    const msg =
      'Turn on live bidding for ' + G.name() + '?\n\n' +
      'It will spend in-game dollars from your ' + (s.payFrom === 'cash' ? 'cash' : s.payFrom === 'bankcash' ? 'bank account (else cash)' : 'bank account') + ', never nuggets:\n' +
      (lines.length ? lines.join('\n') : '  (no auctions with a cap yet)') + '\n' +
      '  All leading bids together: at most ' + money(s.totalCap) + '\n' +
      '  Buy-now purchases: at most ' + money(s.dayBuyCap) + ' a day' + (s.huntOn ? '' : ' (Buy-now tab is off)') + '\n\n' +
      'A bid holds the money until you are outbid (then it comes back) or win.';
    if (!confirm(msg)) return;
    s.live = true;
    log('Live bidding ON (you said yes): total cap ' + money(s.totalCap) + ', ' + picks.length + ' auctions with a cap, buy-now ' + money(s.dayBuyCap) + ' a day.', 'good');
    save(true);
  }

  // ---------------------------------------------------------------- start-up
  const api = { version: VERSION, state: null, eco: null, _: { shownRows, catOf, classify, scan, loadQuests, loadRecipes, protectedGear, suggestPrice, feeFor, listTerms, rightsValue, sellRows, sellNow, listOne, sellToShop, pickUp, checkPrices, watchAjax, noteListing, answerLearn, keepIt, handSelling, otherSellers, upgradeable, findMissing, finalMs, load, save, parseOffer, decide, placeBid, actOnPicks, readMine, search, watchOffer, addPick, updatePicks, settle, heldNow, payType, hunt, parseOutbid, readTelegrams, nextDelay, cycle, priceInfo, worth, ecoSee, ecoSold, ecoExport, ecoImport, snipeWindow, myRank, isOwn, isPartner, minBid, caches: C, G, UI } };
  window.TWAH = api;
  function start() {
    load();
    api.state = state;
    api.eco = eco;
    watchAjax();
    UI.init();
    log('TW Market Helper ' + VERSION + ' started for ' + G.name() + (S().live ? ' (LIVE bidding)' : ' (practice)') + '.');
    if (!TEST && state.ui.open && state.ui.tab === 'sell') setTimeout(() => UI.autoScan(), 3000);
    if (!TEST) setTimeout(loop, 4000);
  }
  if (TEST) return start();
  let tries = 0;
  const wait = setInterval(() => {
    if (G.ready()) {
      clearInterval(wait);
      start();
    } else if (++tries > 240) clearInterval(wait); // two minutes: not a game page
  }, 500);
});
