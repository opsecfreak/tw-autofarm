// ==UserScript==
// @name         TW Item Manager - spare items to your town, best gear
// @namespace    twim.local
// @version      1.0.0
// @homepage     https://github.com/opsecfreak/tw-autofarm/tree/item-manager
// @supportURL   https://github.com/opsecfreak/tw-autofarm/issues
// @updateURL    https://raw.githubusercontent.com/opsecfreak/tw-autofarm/item-manager/tw-item-manager.user.js
// @downloadURL  https://raw.githubusercontent.com/opsecfreak/tw-autofarm/item-manager/tw-item-manager.user.js
// @description  Sorts your bag into what quests, recipes and your best sets still need, and what you can let go: extra copies, pieces you levelled out of, products nothing needs. After a day to look the list over, it lists the spare ones at your home-town market for town members only. Finds the best gear you own for duels, construction, travel or a job and puts it on. Works next to TW AutoFarm.
// @include      https://*.the-west.*/game.php*
// @include      http://*.the-west.*/game.php*
// @match        https://*.the-west.net/game.php*
// @exclude      https://classic.the-west.net*
// @grant        none
// @run-at       document-end
// ==/UserScript==

// Runs inside the game page (like TW AutoFarm) so it can use the game's own objects: Character, Bag, Wear,
// ItemManager, JobList, Ajax and the game's best-items calculator (west.item.Calculator).
(function (main) {
  if (typeof window !== 'undefined' && window.__TWIM_TEST__) {
    window.__TWIM_MAIN__ = main; // the test harness calls it directly
    return;
  }
  var s = document.createElement('script');
  s.type = 'text/javascript';
  s.textContent = '(' + main.toString() + ')();';
  (document.body || document.head || document.documentElement).appendChild(s);
  s.parentNode.removeChild(s);
})(function twimMain() {
  'use strict';
  const TEST = !!window.__TWIM_TEST__;
  if (window.TWIM && window.TWIM.version && !TEST) return; // already running in this page
  const VERSION = '1.0.0';

  // ---------------------------------------------------------------- constants & defaults
  const GEAR = ['head', 'neck', 'body', 'right_arm', 'left_arm', 'belt', 'pants', 'foot', 'animal'];
  const SLOTS = GEAR.concat(['yield']);
  const SLOT_NAME = { head: 'Head', neck: 'Neck', body: 'Body', right_arm: 'Weapon', left_arm: 'Off hand', belt: 'Belt', pants: 'Pants', foot: 'Shoes', animal: 'Horse', yield: 'Product' };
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
  // Items never offered, whatever they are: premium, nuggets, bonds, tickets, resets (as in TW AutoFarm).
  const KEEP_ITEM = /automat|premium|\bvip\b|nugget|\bbonds?\b|\bupb\b|lottery|ticket|reskill|reset|character/i;

  const DEFAULTS = {
    autoList: true, // list spare items at the home-town market by itself, once they have waited the review time
    reviewHours: 24, // an item waits this long on the list before it goes up: time to press Keep
    townRights: '', // the market's "town members only" value: learned from a listing of yours, or set by you ('' = not known: nothing is listed)
    pricePct: 50, // town price: 0 = what the store pays you, 100 = what the store charges
    listDays: 3, // how long a listing stays up
    listPerDay: 8, // listings a day at most
    keepProducts: 3, // of each product nothing needs, keep this many
    storeAfter: 2, // not sold after this many listings: sell it to the store (0 = keep listing it)
    sellNewerUnused: false, // also offer clothes no set of yours uses that are as new as what you wear
    sellLoneSetPieces: false, // also offer set pieces no set of yours uses (kept by default: set bonuses)
    otherRecipes: true, // offer recipes for another profession
    duelStyle: 'auto', // 'auto' (from the weapon in your hand), 'melee', 'shooter'
    idleWear: 'off', // put this set on while nothing is queued: 'off', 'duel', 'build', 'travel', 'job:<id>' (never while TW AutoFarm runs)
    gearPick: 'duel', // what the Gear tab shows
  };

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
  // The same item, whichever way the game reports it (worn items sometimes come as the short id).
  const sameItem = (a, b) => {
    a = Number(a) || 0;
    b = Number(b) || 0;
    if (!a || !b) return false;
    if (a === b || baseId(a) === baseId(b)) return true;
    const lo = Math.min(a, b);
    return Math.max(a, b) === lo * 1000;
  };
  const pad2 = (n) => String(n).padStart(2, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtWhen = (t) => {
    const d = new Date(t);
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  };
  const fmtSpan = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + pad2(m % 60) + ' min';
  };
  const localDate = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const strip = (html) =>
    String(html == null ? '' : html)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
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
  async function waitFor(cond, ms) {
    const end = now() + ms;
    for (;;) {
      try {
        if (cond()) return true;
      } catch (e) {
        /* keep waiting */
      }
      if (now() >= end) return false;
      await delay(250);
    }
  }

  // Promise wrapper around the game's own Ajax helpers. OWN marks the item manager's own market listings, so the
  // "town members only" value is learned only from yours.
  let OWN = false;
  function ajax(kind, win, action, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          reject(new Error(win + '/' + action + ': no reply'));
        }
      }, timeoutMs || 30000);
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
  const errText = (r) => strip((r && (r.msg || r.error)) || 'error');

  // ---------------------------------------------------------------- game access
  const G = {
    ready() {
      try {
        return typeof Character !== 'undefined' && !!Character.playerId && typeof Bag !== 'undefined' && typeof ItemManager !== 'undefined' && typeof Ajax !== 'undefined';
      } catch (e) {
        return false;
      }
    },
    level: () => Number(Character.level) || 0,
    professionId: () => Number(Character.professionId) || 0,
    queue() {
      try {
        return Array.isArray(TaskQueue.queue) ? TaskQueue.queue.slice() : [];
      } catch (e) {
        return [];
      }
    },
    item(id) {
      try {
        const exact = ItemManager.get(Number(id));
        if (exact && exact.item_id != null && Number(exact.item_id) === Number(id)) return exact;
      } catch (e) {
        /* try the base id below */
      }
      try {
        return ItemManager.get(fullId(id)) || null;
      } catch (e) {
        return null;
      }
    },
    itemName(id) {
      const it = G.item(id);
      return it && it.name ? strip(it.name) : 'item ' + baseId(id);
    },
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
      const x = G.bagItems().find((y) => sameItem(y.itemId, id));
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
      for (const slot of SLOTS) {
        const id = G.wornId(slot);
        if (id) out[slot] = id;
      }
      return out;
    },
    homeTown() {
      try {
        const h = Character.homeTown;
        if (h && Number(h.town_id)) return { id: Number(h.town_id), x: Number(h.x), y: Number(h.y), name: h.name ? strip(h.name) : 'home town' };
      } catch (e) {
        /* none */
      }
      return null;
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
      return j && j.name ? strip(j.name) : 'job ' + id;
    },
    jobIds() {
      try {
        const list = typeof JobList.getSortedJobs === 'function' ? JobList.getSortedJobs('name') : [];
        return (list || []).map((j) => Number(j && (j.id != null ? j.id : j))).filter(Boolean);
      } catch (e) {
        return [];
      }
    },
  };
  const shopOf = (type) => (/^(right_arm|left_arm)$/.test(type) ? 'building_gunsmith' : /^(head|neck|body|belt|pants|foot)$/.test(type) ? 'building_tailor' : 'building_general');

  // ---------------------------------------------------------------- TW AutoFarm, if it runs in this page
  const AF = () => {
    try {
      return window.TWAF && window.TWAF.state && window.TWAF.state.settings ? window.TWAF : null;
    } catch (e) {
      return null;
    }
  };
  const afRunning = () => !!(AF() && AF().state.running);
  // What AutoFarm sells by itself that the item manager would offer too.
  function afSelling() {
    const af = AF();
    if (!af) return [];
    const s = af.state.settings;
    const out = [];
    if (s.sellSpareGear === 'market' || s.sellSpareGear === 'shop') out.push('spare clothes and weapons (' + (s.sellSpareGear === 'market' ? 'on the market for everyone, else the shop' : 'to the shop') + ')');
    if (s.marketSell) out.push('products on the market (for everyone)');
    if (s.autoSell) out.push('products nothing needs (to the store)');
    return out;
  }

  // ---------------------------------------------------------------- state (per character and world)
  let storeKey = 'TWIM';
  let state = null;
  const C = {}; // caches: quests, recipes, protected sets
  const S = () => state.settings;
  function fresh() {
    return { v: 1, settings: Object.assign({}, DEFAULTS), keep: {}, seen: {}, listings: {}, sold: [], day: { date: '', n: 0 }, learn: { on: false, seen: null }, fetchAt: 0, lastListAt: 0, log: [], ui: { open: false, tab: 'offload', x: null, y: null } };
  }
  function load() {
    try {
      storeKey = 'TWIM:' + location.host + ':' + Character.playerId;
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
      for (const k of ['keep', 'seen', 'listings', 'learn', 'day', 'ui']) if (!state[k] || typeof state[k] !== 'object') state[k] = fresh()[k];
      if (!Array.isArray(state.sold)) state.sold = [];
      if (!Array.isArray(state.log)) state.log = [];
    }
    if (window.TWIM) window.TWIM.state = state;
  }
  let saveTimer = null;
  function save(now_) {
    const write = () => {
      saveTimer = null;
      try {
        localStorage.setItem(storeKey, JSON.stringify(state));
      } catch (e) {
        /* full or blocked */
      }
    };
    if (now_ || TEST) return write();
    if (!saveTimer) saveTimer = setTimeout(write, 1000);
  }
  function log(m, l) {
    const d = new Date();
    state.log.push({ t: pad2(d.getHours()) + ':' + pad2(d.getMinutes()), m, l: l || 'info', at: now() });
    if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
    if (TEST && !window.__TWIM_QUIET__) console.log('[TWIM] ' + m);
    save();
    if (UI.ready && state.ui.open && state.ui.tab === 'log') UI.renderBody();
  }

  // ---------------------------------------------------------------- what the game says is needed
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
  // Ingredients of every recipe of your profession (learned or not): base id -> a recipe that uses it.
  async function loadRecipes(force) {
    if (!force && C.recipes && now() - C.recipes.at < 3600000) return C.recipes;
    const prof = G.professionId();
    const ids = new Set((RECIPES[prof] || []).map(fullId));
    if (prof) {
      const r = await ajax('call', 'crafting', '', {});
      if (!r || r.error) throw new Error('crafting: ' + errText(r));
      for (const x of r.recipes_content || []) ids.add(fullId(x.item_id));
    }
    for (const x of G.bagItems()) if (x.item && x.item.type === 'recipe' && Number(x.item.profession_id) === prof) ids.add(fullId(x.itemId));
    const resources = {};
    for (const id of ids) {
      const it = G.item(id);
      if (!it) continue;
      const name = strip(it.name).split(':').pop().trim();
      for (const res of it.resources || []) {
        const iid = res && typeof res.item === 'object' && res.item ? res.item.item_id : res && res.item;
        if (iid && !resources[baseId(iid)]) resources[baseId(iid)] = name;
      }
    }
    C.recipes = { at: now(), prof, resources, n: ids.size };
    return C.recipes;
  }

  // ---------------------------------------------------------------- best sets (the game's own calculator)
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
  // Every piece some set of yours uses: what you wear, AutoFarm's saved clothes and presets, the best duel
  // (melee and shooter), construction and adventure sets, your fastest horse and best weapons, and the best set for
  // every job in the game. base id -> the first set that uses it. Worked out at most once an hour.
  async function protectedGear(force) {
    if (!force && C.prot && now() - C.prot.at < 3600000) return C.prot;
    const used = new Map();
    const add = (ids, label) => (ids || []).forEach((id) => {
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
  function questWearSlots() {
    const out = new Set();
    if (!C.quests) return out;
    for (const slot of GEAR) {
      const w = G.wornId(slot);
      if (w && C.quests.wear.has(baseId(w))) out.add(slot);
    }
    return out;
  }

  // ---------------------------------------------------------------- sorting the bag
  function keepItem(it) {
    if (!it) return false;
    return KEEP_ITEM.test(strip(it.name || '')) || KEEP_ITEM.test(strip(it.description || ''));
  }
  const setName = (it) => strip(it.set_name || (it.set && it.set.name) || it.set || it.set_id || 'a set');
  // The town price for one: between what the store pays you (sell price) and what the store charges.
  function unitPrice(e) {
    const sp = e.sp;
    const store = e.store > sp ? e.store : Math.ceil(sp * 1.5);
    const pct = Math.max(0, Math.min(100, Number(S().pricePct)));
    return Math.max(sp + 1, Math.round(sp + ((store - sp) * (isFinite(pct) ? pct : 50)) / 100));
  }
  const listingUp = (L) => !!L && L.active && now() < L.at + (L.days || 1) * 86400000 + 3600000;
  // {offload: [{base, itemId, name, count, why, kind, unit, ready, readyAt, listing, tries}], kept: [{…, why}]}
  function classify() {
    const s = S();
    const out = { offload: [], kept: [] };
    const qn = C.quests ? C.quests.need : null;
    const res = C.recipes ? C.recipes.resources : null;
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
      const e = { base: b, itemId: Number(x.itemId), name: strip(it.name || 'item ' + b), have: x.count, type: it.type, level: Number(it.level) || 0, sp: Number(it.sell_price) || 0, store: Number(it.price) || 0, inv: x.inv };
      const keep = (why) => out.kept.push(Object.assign(e, { why }));
      const offer = (n, why, kind) => out.offload.push(Object.assign(e, { count: n, why, kind }));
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
          keep('usable (food, buff, box…)');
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
          keep(quest ? 'a quest needs it' : afStock[b] ? 'on AutoFarm\'s stock list' : hold + ' kept');
          continue;
        }
        offer(x.count - hold, quest ? 'more than your quests need (' + quest + ' kept)' : 'nothing needs it (' + hold + ' kept)', 'product');
        continue;
      }
      if (it.type === 'recipe') {
        if (!qn) {
          keep('quest log not read yet');
          continue;
        }
        const rp = Number(it.profession_id) || 0;
        if (s.otherRecipes && prof && rp && rp !== prof) offer(x.count, 'recipe for another profession', 'recipe');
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
        offer(x.count, 'extra copy (you wear one)', 'gear');
        continue;
      }
      if (!prot || !prot.calc) {
        keep(prot ? "best sets unknown (the game's calculator isn't there)" : 'best sets not worked out yet');
        continue;
      }
      const use = prot.used.get(b);
      if (use) {
        if (x.count > 1) offer(x.count - 1, 'extra copy (one kept: ' + use + ')', 'gear');
        else keep('best for ' + use);
        continue;
      }
      if (it.set || it.set_id) {
        if (x.count > 1) offer(x.count - 1, 'extra copy of a set piece (' + setName(it) + ')', 'gear');
        else if (s.sellLoneSetPieces) offer(1, 'set piece (' + setName(it) + ') no set of yours uses', 'gear');
        else keep('set piece (' + setName(it) + '): kept for the set bonus');
        continue;
      }
      const cur = G.item(worn[it.type]);
      const curLvl = cur ? Number(cur.level) || 0 : -1;
      if (cur && e.level <= curLvl) {
        offer(x.count, 'levelled out: level ' + e.level + ', you wear ' + strip(cur.name) + ' (level ' + curLvl + ') and no set of yours uses it', 'gear');
        continue;
      }
      if (s.sellNewerUnused) offer(x.count, 'no set of yours uses it', 'gear');
      else keep('no set of yours uses it, but it is as new as what you wear: your call');
    }
    // review time, price, listing state
    const seenNow = {};
    for (const e of out.offload) {
      const L = state.listings[e.base];
      seenNow[e.base] = state.seen[e.base] || now();
      e.readyAt = seenNow[e.base] + Math.max(0, Number(s.reviewHours) || 0) * 3600000;
      e.ready = now() >= e.readyAt || !!L; // listed before: already looked over
      e.unit = unitPrice(e);
      e.listing = listingUp(L) ? L : null;
      e.tries = L ? Number(L.unsold) || 0 : 0;
    }
    for (const b of Object.keys(state.listings)) if (state.seen[b]) seenNow[b] = seenNow[b] || state.seen[b]; // on the market now: keep its time
    state.seen = seenNow;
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
    if (errs.length) C.scanErr = errs.join('; ');
    else C.scanErr = '';
    C.sorted = classify();
    C.scanAt = now();
    return C.sorted;
  }

  // ---------------------------------------------------------------- the market (home town, town members only)
  // Picks up money from sales and items whose listing ran out, at most every 30 minutes (or when one just ran out).
  async function maybeFetch(h, force) {
    const due = Object.values(state.listings).some((L) => L.active && now() >= L.at + (L.days || 1) * 86400000 && state.fetchAt < L.at + (L.days || 1) * 86400000);
    if (!force && !due && now() - (state.fetchAt || 0) < 30 * 60000) return false;
    if (!Object.keys(state.listings).length && !force) return false;
    let r;
    try {
      r = await ajax('call', 'building_market', 'fetch_all', { townId: h.id });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    state.fetchAt = now();
    if (!r || r.error) {
      log('Could not pick things up at the market: ' + errText(r), 'warn');
      return false;
    }
    const money = Number(r.msg && r.msg.money);
    if (money > 0) log('Picked up $' + num(money) + ' from the market.', 'good');
    save();
    return true;
  }
  // Listings that ran out (and were picked up): back in the bag = not sold, else sold.
  function settleListings() {
    for (const b of Object.keys(state.listings)) {
      const L = state.listings[b];
      if (!L.active) continue;
      const end = L.at + (L.days || 1) * 86400000;
      if (now() < end + 3600000 || (state.fetchAt || 0) < end) continue;
      L.active = false;
      if (G.bagCount(b) >= (Number(L.bagAfter) || 0) + L.count) {
        L.unsold = (Number(L.unsold) || 0) + 1;
        log('Not sold: ' + L.count + '× ' + L.name + ' came back from the market (' + L.unsold + ' time' + (L.unsold > 1 ? 's' : '') + ').', 'warn');
      } else {
        state.sold.unshift({ at: now(), name: L.name, count: L.count, total: L.count * L.unit });
        if (state.sold.length > 50) state.sold.length = 50;
        log('Sold to a town member: ' + L.count + '× ' + L.name + ' ($' + num(L.count * L.unit) + ').', 'good');
        delete state.listings[b];
      }
    }
  }
  function dayCount() {
    const d = localDate(new Date());
    if (state.day.date !== d) state.day = { date: d, n: 0 };
    return state.day.n;
  }
  async function listOne(e, h) {
    const s = S();
    const days = Math.max(1, Math.min(7, Number(s.listDays) || 3));
    const total = e.unit * e.count;
    let r;
    OWN = true;
    try {
      r = await ajax('call', 'building_market', 'putup', { town_id: h.id, item_id: e.itemId, itemcount: e.count, auctioncount: 1, sellrights: Number(s.townRights), auctionlength: days, description: '', direction: 'SELL', bidtype: 0, maxprice: total });
    } catch (err) {
      r = { error: true, msg: err.message };
    } finally {
      OWN = false;
    }
    state.lastListAt = now();
    if (!r || r.error) {
      const msg = errText(r);
      log('Could not list ' + e.count + '× ' + e.name + ': ' + msg, 'warn');
      if (/can.?t be sold|cannot be sold|not be sold|not tradeable|not tradable/i.test(msg)) {
        state.keep[e.base] = true;
        log(e.name + ' is kept from now on (the game won\'t let it on the market).');
      }
      save();
      return false;
    }
    const prev = state.listings[e.base];
    state.listings[e.base] = { at: now(), days, count: e.count, unit: e.unit, itemId: e.itemId, name: e.name, bagAfter: Math.max(0, e.have - e.count), unsold: prev ? Number(prev.unsold) || 0 : 0, active: true };
    state.day.n = dayCount() + 1;
    const fee = Math.ceil(Math.trunc(total * 0.02 * 10 + days * 3) / 10);
    log('Listed ' + e.count + '× ' + e.name + ' at the ' + h.name + ' market for town members: $' + num(total) + ' ($' + num(e.unit) + ' each; the store pays $' + num(e.sp) + '; fee ~$' + fee + '). Why: ' + e.why + '.', 'good');
    save();
    return true;
  }
  async function sellToStore(e, h) {
    const bi = G.bagItem(e.itemId);
    let r;
    try {
      r = await ajax('call', shopOf(e.type), 'sell', { inv_id: G.invId(bi), town_id: h.id, item_id: e.itemId, count: e.count, last_inv_id: G.lastInvId() });
    } catch (err) {
      r = { error: true, msg: err.message };
    }
    if (!r || r.error) {
      log('Could not sell ' + e.count + '× ' + e.name + ' to the store: ' + errText(r) + '. It is kept.', 'warn');
      state.keep[e.base] = true;
      save();
      return false;
    }
    delete state.listings[e.base];
    log('Sold ' + e.count + '× ' + e.name + ' to the store for ~$' + num(e.count * e.sp) + ' (no town member bought it in ' + e.tries + ' listings).', 'good');
    save();
    return true;
  }
  // The listing step: in the home town, picked-up first, then one ready item per call (all with force).
  async function maybeList(force) {
    const s = S();
    const h = G.homeTown();
    if (!h) return (C.listNote = 'no home town'), false;
    if (!G.inHomeTown()) return (C.listNote = 'lists when you are in ' + h.name), false;
    await maybeFetch(h, force);
    settleListings();
    if (!s.autoList && !force) return (C.listNote = 'automatic listing is off'), false;
    if (s.townRights === '' || s.townRights == null || !isFinite(Number(s.townRights))) return (C.listNote = '"town members only" is not known yet (Offload tab)'), false;
    if (dayCount() >= (Number(s.listPerDay) || 0)) return (C.listNote = 'today\'s ' + s.listPerDay + ' listings are done'), false;
    if (!force && now() - (state.lastListAt || 0) < 60000) return false;
    const sorted = classify();
    C.sorted = sorted;
    const list = sorted.offload.filter((e) => e.ready && !e.listing); // the review time holds even when you press the button
    if (!list.length) return (C.listNote = 'nothing ready'), false;
    let did = 0;
    for (const e of list) {
      if (dayCount() >= (Number(s.listPerDay) || 0)) break;
      if (Number(s.storeAfter) > 0 && e.tries >= Number(s.storeAfter)) {
        if (await sellToStore(e, h)) did++;
      } else if (await listOne(e, h)) did++;
      if (!force) break; // one at a time
    }
    C.listNote = '';
    if (did) C.sorted = classify(); // the panel shows what is listed now
    return did > 0;
  }

  // ---------------------------------------------------------------- learning "town members only"
  // The game's sell window offers everyone / alliance / town members; the number it sends for "town members" isn't
  // published. When you list something yourself, the item manager reads the number off that request.
  function watchAjax() {
    try {
      if (typeof Ajax === 'undefined' || Ajax.__twim || typeof Ajax.remoteCall !== 'function') return;
      const orig = Ajax.remoteCall;
      Ajax.remoteCall = function (win, action, params) {
        try {
          if (!OWN && win === 'building_market' && action === 'putup' && params && String(params.direction || 'SELL').toUpperCase() !== 'BUY' && params.sellrights != null) noteListing(params);
        } catch (e) {
          /* never in the game's way */
        }
        return orig.apply(this, arguments);
      };
      Ajax.__twim = true;
    } catch (e) {
      /* the game's Ajax isn't writable: set the value by hand */
    }
  }
  function noteListing(params) {
    const v = Number(params.sellrights);
    if (!isFinite(v)) return;
    state.learn.seen = { value: v, at: now(), item: G.itemName(params.item_id) };
    log('Saw a market listing of ' + state.learn.seen.item + ' with who-may-buy value ' + v + (state.learn.on ? '. Was it set to town members only? Answer on the Offload tab.' : '.'));
    save();
    if (UI.ready && state.ui.open) UI.renderBody();
  }
  function answerLearn(yes) {
    const seen = state.learn.seen;
    if (yes && seen) {
      S().townRights = String(seen.value);
      log('"Town members only" is ' + seen.value + ' (from your listing of ' + seen.item + '). Listings go up for town members only from now on.', 'good');
    }
    state.learn = { on: !yes, seen: null };
    save();
  }

  // ---------------------------------------------------------------- gear: the best you own, and putting it on
  // slot -> item id for a pick: 'duel', 'build', 'travel' or 'job:<id>'. null when the calculator isn't there.
  function bestFor(pick) {
    if (pick === 'travel') {
      const fa = fastestAnimal();
      return fa ? { animal: fa.id } : {};
    }
    let ids = null;
    if (pick === 'duel') ids = bestSetFor(parseSkills(DUEL_W[duelStyle()]));
    else if (pick === 'build') ids = bestSetFor(parseSkills(BUILD_W));
    else if (/^job:\d+$/.test(String(pick))) ids = bestGear(Number(String(pick).slice(4)));
    if (!ids) return null;
    const out = {};
    for (const id of ids) {
      const it = G.item(id);
      if (it && it.type && GEAR.indexOf(it.type) >= 0) out[it.type] = Number(id);
    }
    if (pick === 'duel') {
      // a melee duelist fights with a melee weapon, a shooter with a gun
      const cur = G.item(out.right_arm || G.wornId('right_arm'));
      const want = duelStyle() === 'shooter' ? 'shot' : 'hand';
      if (!cur || (cur.sub_type && cur.sub_type !== want)) {
        const w = duelWeapon(duelStyle());
        if (w) out.right_arm = w;
      }
    }
    return out;
  }
  const pickLabel = (pick) => (pick === 'duel' ? 'duel (' + duelStyle() + ')' : pick === 'build' ? 'construction' : pick === 'travel' ? 'travel' : /^job:/.test(String(pick)) ? G.jobName(Number(String(pick).slice(4))) : String(pick));
  async function wearItem(itemId) {
    const it = G.item(itemId);
    const slot = it && it.type;
    if (!slot) return false;
    if (sameItem(G.wornId(slot), itemId)) return true;
    const bi = G.bagItem(itemId);
    if (!bi || typeof Wear === 'undefined' || typeof Wear.carry !== 'function') return false;
    try {
      Wear.carry(bi);
    } catch (e) {
      return false;
    }
    return waitFor(() => sameItem(G.wornId(slot), itemId), 6000);
  }
  // Puts a set on; slots holding clothes a quest wants worn are left alone. Returns how many pieces changed.
  async function wearSet(map) {
    if (!map) return 0;
    const qs = questWearSlots();
    let n = 0;
    for (const slot of Object.keys(map)) {
      const id = map[slot];
      if (!id || sameItem(G.wornId(slot), id) || qs.has(slot)) continue;
      if (await wearItem(id)) n++;
    }
    return n;
  }
  // While nothing is queued, the set you picked goes on (every 5 minutes at most). Never while TW AutoFarm runs:
  // it dresses for every job and duel itself.
  async function idleWear() {
    const s = S();
    if (!s.idleWear || s.idleWear === 'off' || afRunning() || G.queue().length) return false;
    if (now() - (C.wearAt || 0) < 5 * 60000) return false;
    C.wearAt = now();
    const map = bestFor(s.idleWear);
    const n = await wearSet(map);
    if (n) log('Put on the ' + pickLabel(s.idleWear) + ' set (' + n + ' piece' + (n > 1 ? 's' : '') + ') while nothing is queued.', 'good');
    return n > 0;
  }

  // ---------------------------------------------------------------- the loop
  let busy = false;
  async function tick() {
    if (busy || !G.ready()) return;
    busy = true;
    try {
      if (!C.scanAt || now() - C.scanAt > 10 * 60000) await scan(false);
      await maybeList(false);
      await idleWear();
    } catch (e) {
      log('Error: ' + e.message, 'warn');
    } finally {
      busy = false;
    }
    if (UI.ready && state.ui.open && state.ui.tab !== 'settings') UI.renderBody(true);
  }

  // ---------------------------------------------------------------- panel
  const CSS =
    '#twim-btn{position:fixed;z-index:100001;left:10px;top:118px;padding:4px 10px;background:#3d5a2a;color:#f4e6c6;border:2px solid #24361a;border-radius:6px;font:bold 12px Arial;cursor:pointer;box-shadow:0 2px 6px #0008;user-select:none}' +
    '#twim{position:fixed;z-index:100000;left:20px;top:150px;width:470px;max-height:78vh;display:none;flex-direction:column;background:#f4e6c6;color:#2a1a0c;border:2px solid #3d5a2a;border-radius:8px;box-shadow:0 4px 18px #000b;font:12px Arial,sans-serif}' +
    '#twim .hd{display:flex;align-items:center;gap:6px;padding:6px 8px;background:#3d5a2a;color:#f4e6c6;border-radius:6px 6px 0 0;cursor:move}#twim .hd b{flex:1}' +
    '#twim .hd button{background:#f4e6c6;border:1px solid #24361a;border-radius:4px;cursor:pointer}' +
    '#twim .tabs{display:flex;flex-wrap:wrap;gap:2px;padding:4px 6px 0;background:#e2cf9f}#twim .tabs span{padding:3px 8px;border-radius:4px 4px 0 0;cursor:pointer;background:#d4bd85}#twim .tabs span.on{background:#f4e6c6;font-weight:bold}' +
    '#twim .bd{overflow:auto;padding:6px 8px}#twim fieldset{border:1px solid #b89a5a;border-radius:6px;margin:0 0 6px;padding:4px 8px}#twim legend{font-weight:bold}' +
    '#twim .row{display:flex;align-items:center;gap:6px;margin:3px 0}#twim .row label{flex:1}#twim .muted{color:#6b5536}#twim .ok{color:#2e6b1f}#twim .warn{color:#a33}' +
    '#twim button{font:12px Arial;padding:2px 7px;cursor:pointer}#twim input[type=number]{width:60px}#twim table{width:100%;border-collapse:collapse}#twim td{padding:2px 3px;border-bottom:1px solid #e2cf9f;vertical-align:top}' +
    '#twim .log div{font:11px monospace;white-space:pre-wrap}#twim .log .good{color:#2e6b1f}#twim .log .warn{color:#a33}#twim .chg{background:#e6f2d8}';
  const UI = {
    ready: false,
    init() {
      if (TEST || typeof document === 'undefined' || document.getElementById('twim')) return;
      const st = document.createElement('style');
      st.textContent = CSS;
      document.head.appendChild(st);
      UI.btn = document.createElement('div');
      UI.btn.id = 'twim-btn';
      UI.btn.textContent = 'Items';
      UI.btn.title = 'TW Item Manager';
      document.body.appendChild(UI.btn);
      UI.el = document.createElement('div');
      UI.el.id = 'twim';
      document.body.appendChild(UI.el);
      UI.btn.addEventListener('click', () => {
        state.ui.open = !state.ui.open;
        save();
        UI.render();
      });
      UI.el.addEventListener('click', UI.onClick);
      UI.el.addEventListener('change', UI.onChange);
      UI.ready = true;
      UI.render();
    },
    render() {
      if (!UI.ready) return;
      UI.el.style.display = state.ui.open ? 'flex' : 'none';
      if (state.ui.x != null) {
        UI.el.style.left = state.ui.x + 'px';
        UI.el.style.top = state.ui.y + 'px';
      }
      if (!state.ui.open) return;
      const tabs = [
        ['offload', 'Offload'],
        ['gear', 'Gear'],
        ['settings', 'Settings'],
        ['log', 'Log'],
      ];
      UI.el.innerHTML =
        '<div class="hd"><b>TW Item Manager ' + VERSION + '</b><button data-a="close" title="Close (the Items button opens it again)">✕</button></div>' +
        '<div class="tabs">' + tabs.map((t) => '<span data-tab="' + t[0] + '" class="' + (state.ui.tab === t[0] ? 'on' : '') + '">' + t[1] + '</span>').join('') + '</div>' +
        '<div class="bd" id="twim-body"></div>';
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
      return UI.el && UI.el.querySelector('#twim-body');
    },
    renderBody(soft) {
      const b = UI.body();
      if (!b) return;
      // a refresh never swallows a click or a half-typed number
      if (soft && b.contains(document.activeElement) && /^(BUTTON|INPUT|SELECT)$/.test(document.activeElement.tagName)) return;
      const tab = state.ui.tab;
      b.innerHTML = tab === 'gear' ? UI.gearHtml() : tab === 'settings' ? UI.settingsHtml() : tab === 'log' ? UI.logHtml() : UI.offloadHtml();
    },
    offloadHtml() {
      const s = S();
      const h = G.homeTown();
      const sorted = C.sorted || { offload: [], kept: [] };
      let html = '';
      // who may buy
      const tr = s.townRights;
      const seen = state.learn.seen;
      html += '<fieldset><legend>Town members only</legend>';
      if (seen && state.learn.on) {
        html += '<div>You listed <b>' + esc(seen.item) + '</b> (who-may-buy value <b>' + seen.value + '</b>). Was it set to <b>town members</b>?</div><div class="row"><button data-a="learnyes">Yes, that was town members only</button><button data-a="learnno">No</button></div>';
      } else if (tr !== '' && tr != null) {
        html += '<div class="ok">Known: value ' + esc(tr) + '. Listings go up for your town only.' + (String(tr) === '2' ? ' <span class="warn">(2 is what TW AutoFarm uses for everyone: check your first listing.)</span>' : '') + '</div>';
      } else {
        html += '<div class="warn">Not known yet, so nothing is listed.</div>' +
          (state.learn.on
            ? '<div>Waiting: in the game, open the market in ' + esc(h ? h.name : 'your town') + ', sell any one cheap item and set who may buy it to <b>town members</b>. The item manager reads the number off that listing.</div>'
            : '<div class="row"><span class="muted" style="flex:1">The game doesn\'t publish the number it sends for "town members". It is read once from a listing of yours.</span><button data-a="learn">Teach it</button></div>');
      }
      html += '</fieldset>';
      // AutoFarm selling too
      const afs = afSelling();
      if (afs.length) {
        html += '<fieldset><legend>TW AutoFarm sells too</legend><div>AutoFarm also sells ' + afs.map(esc).join('; ') + '. Two scripts selling from one bag get in each other\'s way, and AutoFarm lists for everyone.</div>' +
          '<div class="row"><button data-a="afhand">Let the Item Manager do the selling</button><span class="muted">switches those off in AutoFarm (Items tab there, to switch back)</span></div></fieldset>';
      }
      // status
      const ready = sorted.offload.filter((e) => e.ready && !e.listing).length;
      html += '<div class="muted">' + (C.scanAt ? 'Sorted ' + fmtWhen(C.scanAt) + (C.prot && C.prot.calc ? ' · best sets checked for ' + C.prot.jobs + ' jobs, duels, construction and travel' : '') : 'Not sorted yet.') +
        (C.scanErr ? ' <span class="warn">' + esc(C.scanErr) + '</span>' : '') + '<br>' +
        (s.autoList ? 'Automatic listing on: ' : 'Automatic listing off. ') + ready + ' ready, ' + dayCount() + '/' + s.listPerDay + ' listed today' + (C.listNote ? ' (' + esc(C.listNote) + ')' : '') + '.</div>';
      html += '<div class="row"><button data-a="scan">Sort again</button><button data-a="listnow"' + (G.inHomeTown() ? '' : ' disabled title="Only in your home town"') + '>List the ready ones now</button><button data-a="fetch"' + (G.inHomeTown() ? '' : ' disabled') + '>Pick up at the market</button></div>';
      // the offload list
      html += '<fieldset><legend>Can go (' + sorted.offload.length + ')</legend>';
      if (!sorted.offload.length) html += '<div class="muted">Nothing: everything in the bag is used or kept.</div>';
      else
        html +=
          '<table>' +
          sorted.offload
            .map((e) => {
              const st = e.listing
                ? '<span class="ok">listed until ' + fmtWhen(e.listing.at + e.listing.days * 86400000) + '</span>'
                : Number(s.storeAfter) > 0 && e.tries >= Number(s.storeAfter)
                  ? 'to the store next (not sold ' + e.tries + '×)'
                  : e.ready
                    ? 'ready' + (e.tries ? ' (again: not sold ' + e.tries + '×)' : '')
                    : 'up in ' + fmtSpan(e.readyAt - now());
              return '<tr><td><b>' + e.count + '× ' + esc(e.name) + '</b><br><span class="muted">' + esc(e.why) + '</span></td><td style="white-space:nowrap">$' + num(e.unit) + ' each<br><span class="muted">store $' + num(e.sp) + '</span></td><td style="width:92px">' + st + '</td><td><button data-a="keep" data-b="' + e.base + '">Keep</button></td></tr>';
            })
            .join('') +
          '</table>';
      html += '</fieldset>';
      // kept
      const kept = sorted.kept.filter((e) => !/^usable|^can't be sold|^special/.test(e.why));
      const yours = Object.keys(state.keep);
      html += '<details><summary><b>Kept (' + kept.length + ')</b> and why</summary><table>' + kept.map((e) => '<tr><td>' + e.have + '× ' + esc(e.name) + '</td><td class="muted">' + esc(e.why) + '</td><td>' + (state.keep[e.base] ? '<button data-a="unkeep" data-b="' + e.base + '">Unkeep</button>' : '') + '</td></tr>').join('') + '</table>' +
        (yours.length ? '<div class="muted">You keep ' + yours.length + ' item' + (yours.length > 1 ? 's' : '') + '.</div>' : '') + '<div class="muted">Food, buffs, boxes, special items and what can\'t be sold aren\'t listed here.</div></details>';
      if (state.sold.length) html += '<details><summary><b>Sold</b> (' + state.sold.length + ')</summary>' + state.sold.slice(0, 20).map((x) => '<div>' + fmtWhen(x.at) + ' · ' + x.count + '× ' + esc(x.name) + ' · $' + num(x.total) + '</div>').join('') + '</details>';
      return html;
    },
    gearHtml() {
      const s = S();
      const pick = s.gearPick || 'duel';
      const jobs = G.jobIds().map((id) => [id, G.jobName(id)]).sort((a, b) => a[1].localeCompare(b[1]));
      const opt = (v, l, cur) => '<option value="' + esc(v) + '"' + (cur === v ? ' selected' : '') + '>' + esc(l) + '</option>';
      const picks = (cur, withOff) => (withOff ? opt('off', 'off', cur) : '') + opt('duel', 'Duel (' + duelStyle() + ')', cur) + opt('build', 'Construction', cur) + opt('travel', 'Travel (fastest horse)', cur) + jobs.map((j) => opt('job:' + j[0], 'Job: ' + j[1], cur)).join('');
      let html = '<fieldset><legend>Best gear you own</legend><div class="row"><label>For</label><select data-s="gearPick">' + picks(pick, false) + '</select></div>';
      const map = bestFor(pick);
      if (!map) html += '<div class="warn">The game\'s best-items calculator isn\'t available here.</div>';
      else {
        const qs = questWearSlots();
        const rows = GEAR.filter((slot) => map[slot] || G.wornId(slot)).map((slot) => {
          const w = G.wornId(slot);
          const want = map[slot];
          const chg = want && !sameItem(w, want);
          return '<tr class="' + (chg ? 'chg' : '') + '"><td>' + SLOT_NAME[slot] + '</td><td>' + (w ? esc(G.itemName(w)) : '<span class="muted">—</span>') + '</td><td>' + (chg ? '→ <b>' + esc(G.itemName(want)) + '</b>' + (qs.has(slot) ? ' <span class="muted">(a quest wants yours on)</span>' : '') : '<span class="muted">best already</span>') + '</td></tr>';
        });
        const changes = Object.keys(map).filter((slot) => map[slot] && !sameItem(G.wornId(slot), map[slot]) && !qs.has(slot)).length;
        html += '<table><tr><td class="muted">Slot</td><td class="muted">Wearing</td><td class="muted">Best</td></tr>' + rows.join('') + '</table>' +
          '<div class="row"><button data-a="wear"' + (changes ? '' : ' disabled') + '>Wear it (' + changes + ' change' + (changes === 1 ? '' : 's') + ')</button>' +
          (afRunning() ? '<span class="muted">TW AutoFarm is running: it changes clothes for its next job or duel.</span>' : '') + '</div>';
      }
      html += '<div class="muted">From the game\'s own best-items calculator (the one the job window uses). Set bonuses count as the game counts them.</div></fieldset>';
      html += '<fieldset><legend>While nothing is queued</legend><div class="row"><label>Wear</label><select data-s="idleWear">' + picks(s.idleWear || 'off', true) + '</select></div>' +
        '<div class="muted">Checked every 5 minutes while your queue is empty. Never while TW AutoFarm runs' + (afRunning() ? ' (it runs now, so this waits)' : '') + ': it dresses for each job and duel itself.</div></fieldset>';
      return html;
    },
    settingsHtml() {
      const s = S();
      const chk = (k, l) => '<div class="row"><label><input type="checkbox" data-s="' + k + '"' + (s[k] ? ' checked' : '') + '> ' + l + '</label></div>';
      const numIn = (k, l) => '<div class="row"><label>' + l + '</label><input type="number" data-s="' + k + '" value="' + esc(s[k]) + '"></div>';
      const tr = s.townRights === '' || s.townRights == null ? '' : String(s.townRights);
      return (
        '<fieldset><legend>Listing</legend>' +
        chk('autoList', 'List spare items at my home-town market by myself (town members only)') +
        numIn('reviewHours', 'Hours an item waits on the list first (time to press Keep)') +
        numIn('pricePct', 'Town price: 0 = what the store pays, 100 = what the store charges') +
        numIn('listDays', 'Days a listing stays up (1-7)') +
        numIn('listPerDay', 'Listings a day at most') +
        numIn('storeAfter', 'Not sold after this many listings: sell to the store (0 = keep listing)') +
        '<div class="row"><label>"Town members only" value</label><select data-s="townRights">' + ['', '0', '1', '2'].map((v) => '<option value="' + v + '"' + (tr === v ? ' selected' : '') + '>' + (v === '' ? 'not known (nothing is listed)' : v) + '</option>').join('') + '</select></div>' +
        '<div class="muted">Best learned from a listing of yours (Offload tab → Teach it). Set it here only if you know it.</div></fieldset>' +
        '<fieldset><legend>What can go</legend>' +
        numIn('keepProducts', 'Of each product nothing needs, keep') +
        chk('otherRecipes', 'Recipes for another profession') +
        chk('sellNewerUnused', 'Clothes no set of mine uses, even when as new as what I wear') +
        chk('sellLoneSetPieces', 'Set pieces no set of mine uses (kept by default for the set bonus)') +
        '<div class="row"><label>Duel style</label><select data-s="duelStyle">' + ['auto', 'melee', 'shooter'].map((v) => '<option' + (s.duelStyle === v ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></div>' +
        '<div class="muted">Never offered: what a quest asks for, recipe ingredients of your profession, what you wear, pieces in your best set for any job, duels, construction or travel, AutoFarm\'s stock list and kept items, food / buffs / boxes, premium items, and anything above your level.</div></fieldset>'
      );
    },
    logHtml() {
      return '<div class="log">' + state.log.slice(-120).reverse().map((l) => '<div class="' + l.l + '">' + l.t + ' ' + esc(l.m) + '</div>').join('') + '</div>';
    },
    onClick(ev) {
      const t = ev.target;
      if (t.dataset.tab) {
        state.ui.tab = t.dataset.tab;
        save();
        return UI.render();
      }
      const a = t.dataset.a;
      if (!a) return;
      const b = Number(t.dataset.b);
      if (a === 'close') {
        state.ui.open = false;
        save();
        return UI.render();
      }
      if (a === 'keep') return keepIt(b, true), UI.renderBody();
      if (a === 'unkeep') return keepIt(b, false), UI.renderBody();
      if (a === 'learn') {
        state.learn = { on: true, seen: null };
        save();
        return UI.renderBody();
      }
      if (a === 'learnyes' || a === 'learnno') return answerLearn(a === 'learnyes'), UI.renderBody();
      if (a === 'afhand') return handSelling(), UI.renderBody();
      t.disabled = true;
      const done = () => UI.renderBody();
      if (a === 'scan') scan(true).then(done, (e) => log(e.message, 'warn'));
      if (a === 'listnow') maybeList(true).then(done, (e) => log(e.message, 'warn'));
      if (a === 'fetch') {
        const h = G.homeTown();
        if (h) maybeFetch(h, true).then(() => settleListings()).then(done, (e) => log(e.message, 'warn'));
      }
      if (a === 'wear') {
        const pick = S().gearPick || 'duel';
        wearSet(bestFor(pick)).then((n) => {
          log('Put on the ' + pickLabel(pick) + ' set: ' + n + ' piece' + (n === 1 ? '' : 's') + ' changed.', n ? 'good' : 'info');
          done();
        });
      }
    },
    onChange(ev) {
      const t = ev.target;
      const k = t.dataset.s;
      if (!k) return;
      const s = S();
      if (t.type === 'checkbox') s[k] = t.checked;
      else if (t.type === 'number') s[k] = Number(t.value);
      else s[k] = t.value;
      if (k === 'townRights' && t.value !== '') log('"Town members only" set by you to ' + t.value + '.');
      if (k === 'duelStyle' || k === 'sellNewerUnused' || k === 'sellLoneSetPieces' || k === 'otherRecipes' || k === 'keepProducts') C.sorted = classify();
      save();
      if (k === 'gearPick' || k === 'idleWear') UI.renderBody();
    },
  };
  function keepIt(base, yes) {
    if (yes) {
      state.keep[base] = true;
      delete state.seen[base];
      log('Keeping ' + G.itemName(base) + ' (it won\'t be offered again; Kept list to undo).');
    } else {
      delete state.keep[base];
      log('No longer keeping ' + G.itemName(base) + '.');
    }
    save();
    C.sorted = classify();
  }
  // AutoFarm's own selling off, so the two don't sell from the same bag (you can switch it back in AutoFarm).
  function handSelling() {
    const af = AF();
    if (!af) return;
    Object.assign(af.state.settings, { sellSpareGear: 'off', marketSell: false, autoSell: false });
    try {
      if (af._ && typeof af._.save === 'function') af._.save(true);
    } catch (e) {
      /* AutoFarm saves on its next check */
    }
    log('TW AutoFarm\'s selling is off (spare gear, products on the market, products to the store): the Item Manager does it, for your town.', 'good');
  }

  // ---------------------------------------------------------------- start-up
  const api = { version: VERSION, state: null, _: { load, save, scan, classify, loadQuests, loadRecipes, protectedGear, maybeList, maybeFetch, settleListings, listOne, sellToStore, unitPrice, watchAjax, noteListing, answerLearn, bestFor, wearSet, idleWear, keepIt, handSelling, afSelling, tick, caches: C, G } };
  window.TWIM = api;
  function start() {
    load();
    api.state = state;
    watchAjax();
    UI.init();
    if (!TEST) {
      setTimeout(tick, 3000);
      setInterval(tick, 20000);
    }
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
