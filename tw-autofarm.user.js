// ==UserScript==
// @name         TW AutoFarm - quest items, XP grind, task chain
// @namespace    twaf.local
// @version      2.5.1
// @homepage     https://github.com/opsecfreak/tw-autofarm
// @supportURL   https://github.com/opsecfreak/tw-autofarm/issues
// @updateURL    https://raw.githubusercontent.com/opsecfreak/tw-autofarm/telegram/tw-autofarm.user.js
// @downloadURL  https://raw.githubusercontent.com/opsecfreak/tw-autofarm/telegram/tw-autofarm.user.js
// @description  Telegram edition (the helper edition, plus commands and reports between your characters by in-game telegram). Reads your open quests, farms the items they need at the right jobs, crafts for your profession, grinds XP when nothing is needed, sleeps when out of energy or hurt, and keeps a report of everything it did while you were away.
// @include      https://*.the-west.*/game.php*
// @include      http://*.the-west.*/game.php*
// @match        https://*.the-west.net/game.php*
// @exclude      https://classic.the-west.net*
// @grant        none
// @run-at       document-end
// ==/UserScript==

// Runs inside the game page (like TW Sweets / Essentials) so it can use the game's own objects:
// Character, TaskQueue, TaskJob, TaskSleep, JobList, Bag, ItemManager, Ajax.
(function (main) {
  if (typeof window !== 'undefined' && window.__TWAF_TEST__) {
    window.__TWAF_MAIN__ = main; // test harness calls it directly
    return;
  }
  var s = document.createElement('script');
  s.type = 'text/javascript';
  s.textContent = '(' + main.toString() + ')();';
  (document.body || document.head || document.documentElement).appendChild(s);
  s.parentNode.removeChild(s);
})(function twafMain() {
  'use strict';
  const TEST = !!window.__TWAF_TEST__;
  if (window.TWAF && window.TWAF.version && !TEST) return; // already running in this page
  const VERSION = '2.5.1 telegram';

  // ---------------------------------------------------------------- constants & defaults
  const DUR_KEYS = ['short', 'middle', 'long']; // 15 s, 10 min, 1 h
  const DUR_LABEL = { auto: 'Auto (best per energy)', short: '15 s', middle: '10 min', long: '1 h' };
  const MOT_LOSS = { short: 0.01, middle: 0.05, long: 0.12 }; // motivation lost per run (InnoGames support)
  const WEAR_SLOTS = ['head', 'neck', 'body', 'right_arm', 'left_arm', 'belt', 'pants', 'foot', 'animal', 'yield'];
  // Recipe item ids per profession (from TW-Calc's recipe list). You are a Field cook (profession 1).
  const RECIPES = {
    1: [
      20000000, 20001000, 20002000, 20083000, 20084000, 20085000, 20086000, 20003000, 20004000, 52031000, 52515000, 52522000, 53342000, 53346000,
      20005000, 20006000, 20007000, 52875000, 20008000, 20009000, 20010000, 20011000, 20012000, 20013000, 20014000, 20015000, 20016000, 20017000,
      20116000, 20018000, 20134000, 20019000, 20096000, 20120000, 20124000, 20097000, 20098000, 20135000, 20099000, 20100000, 20136000, 51622000,
      51617000, 51621000, 51619000, 51620000, 51618000, 52524000, 53942000, 54383000, 54516000, 54517000, 54518000, 54519000, 54520000, 54623000,
      54830000,
    ],
  };
  const PROFESSION = { 1: 'Field cook', 2: 'Tonic peddler', 3: 'Blacksmith', 4: 'Master saddler' };
  // Your stock list to start with (you asked for these): matched to item names once the job list is loaded.
  const STOCK_SEED = ['corn', 'granite', 'brick', 'berries', 'sugar', 'flour', 'jug', 'wood'];

  const DEFAULT_SETTINGS = {
    tickSeconds: 6,
    waitForMyTasks: true, // while tasks YOU queued are in the queue, the bot adds, cancels and banks nothing
    wakeMySleeps: true, // also end a sleep YOU queued (at the front of the queue) once energy and HP reach the wake levels
    acceptFollowUps: true, // after turning a quest in, accept the new quests that giver (or saloon employer) offers
    pickFirstReward: true, // quests with a reward choice: take the first option instead of leaving them for you
    acquireQuests: true, // in a town: pick up new quests from the saloon (hourly, while the quest log has room)
    acquireRepeatable: false, // ...including "Repeatable quests" (v2.1.3: off, you asked)
    workRepeatable: false, // v2.1.3: work on accepted "Repeatable quests" (off: energy goes to the other quests; finished ones are still turned in)
    blockedQuestValue: 0.15, // v2.1.3: a quest that can't be finished now (an item no job drops and no market sells within your limit, a fort battle, a place nobody knows) counts this much
    skillHealthPct: 30, // v2.5.0: of each batch of new skill points, this % goes to Health (more HP: fewer jobs skipped as too dangerous)
    gearUnlockTry: true, // v2.5.0: a job a quest needs that looks locked is tried once in your best clothes for it (labor points from gear)
    dropCheckMs: 2500, // v2.1.3: after queueing a task, wait this long and check the game kept it (it can drop a task a moment later)
    craftWhenIdle: true, // v2.1.4: quests all waiting: farm materials for the recipes that still raise your profession skill (crafted as they come) before the plain XP grind
    levelProfile: 'auto', // v2.1.5: 'auto' (a new install picks by level, and moves to 40+ at level 40), 'starter' (under level 40), 'veteran' (level 40 and up)
    nearWalkMin: 5, // quest stops within this walk (min) go before far trips
    questArea: true, // v1.9.2: at a quest giver, stay in that area until its quest work is done (turn in, take the new quests there), then move on to farther ones
    questAreaMin: 30, // ...the area: stops within this walk (min) of that giver
    pickupQuests: true, // v1.9.2: ask the quest givers on the minimap for new quests; ones you must accept in person are walked to (near ones first)
    dailyTasks: true, // v1.9.2: daily orders (bonds): up to 3 crafts and 3 NPC duels a day even with crafting / NPC duels off
    questCraft: true, // v1.9.5: a quest wants something you have a recipe for (Slice of cake): craft it, and farm its ingredients
    xpBackup: true, // v1.9.5: nothing in the chain can run (quests all waiting): the XP grind runs instead of idling
    duelCashXp: 0.05, // v1.9.6: duels: what $1 won (or a bounty) is worth in XP when judging a duel (0.05 = $1,000 ≈ 50 XP)
    duelAvoidDays: 7, // ...a player who beat you is left alone for this many days
    craftForProfit: false, // v1.9.6: craft recipes whose product sells for more than its ingredients (shown on the Advisor tab)
    craftMinProfit: 5, // ...at least this much $ more per craft
    openBoxes: true, // v1.9.2: open boxes, chests, crates and parcels from the bag (bonds, nuggets, items); never ones that need a key
    smartWake: true, // quest work waiting: wake once there is enough for it, not at the full wake levels
    questWakeEnergy: 20, // ...energy points needed to wake early for quest work
    questWakeHpPct: 20, // ...and HP %
    queueSlots: 0, // tasks to keep queued (0 = as many as the game allows: 4, or 9 while you have automation)
    questPriority: true, // farm quest items before whatever the chain is doing
    questDuration: 'auto',
    shortRunEnergy: 2, // quest items: the fastest run length wins if it costs at most this × the energy of the cheapest
    questOrderMode: 'route', // 'route': quest-finishing stops first, then the nearest · 'list': your order on the Quests tab
    questRefreshMin: 3,
    autoFinishQuests: true, // turn in finished quests (walks to the giver, or home for saloon quests)
    sleepEnabled: true,
    sleepTownId: 0, // 0 = your home town (free hotel)
    wakeEnergyPct: 95,
    hpSleepPct: 10, // go to sleep when HP falls under this
    safeHpPct: 30, // under this HP, check each job's danger before queueing it...
    maxDangerLowHp: 15, // ...and skip jobs more dangerous than this (%) for 20 minutes
    wakeHpPct: 90,
    bankEnabled: true, // deposit cash at your home-town bank whenever you are standing in town (e.g. sleeping there)
    bankAbove: 100, // ...when you carry at least this much cash
    bankKeep: 0, // cash to keep in your pocket
    bankWalkAbove: 5000, // walk home to deposit once cash reaches this, when home is within 30 min (0 = off)
    bankWalkForce: 10000, // ...and at this much, walk home even from far away (up to bankWalkMaxMin)
    bankWalkMaxMin: 120, // ...the longest walk home just to bank (min)
    townSharePct: 10, // of every deposit, this % goes into your town's treasury (to build up the town)
    awayBank: false, // far from home with a lot of cash: bank part of it in a nearby town (off: home bank only)
    awayBankAbove: 1000, // ...once cash is at least this
    awayBankPct: 50, // ...this % of it
    awayBankMaxFee: 25, // ...in a town whose deposit fee is at most this %
    awayBankWalkMin: 10, // ...within this walk (min) of where the queue ends
    awayHomeMin: 20, // ...when home is farther than this (min); nearer, the cash waits for home (low fee)
    maxTravelMin: 20, // XP grind ignores jobs farther than this from where the queue ends
    switchBetterPct: 15, // XP grind only moves to another job if it is this much better
    jobsRefreshMin: 10,
    stuckReloadMin: 20, // reload the page if running but nothing happened for this long (0 = off)
    reloadEveryHours: 0, // also reload every N hours on long runs (0 = off)
    addTimeoutSec: 12,
    dryRun: false,
    levelGoal: 30, // the report shows how far it is to this level
    autoCraft: true, // craft learned recipes that still raise your profession skill (never with items a quest needs; v2.0.5: on)
    craftBatch: 5, // gather materials for this many crafts of each recipe you are levelling
    farmMaterials: false, // during the XP grind, farm crafting materials and your stock list (Items tab) too
    craftSharePct: 0, // ...and while quests have work: up to this % of the queue for crafting materials (nearest first)
    autoSell: true, // sell products nothing needs (no quest, recipe or stock list), at the home-town store or market
    sellKeep: 3, // ...keeping this many of each
    autoEquip: true, // put on the best clothes for a job before queueing it, then back into your normal clothes (v1.9.3: on by default)
    jobBoostItems: true, // v1.9.3: use items that add labor points for named jobs ("+50 labor points towards ...") when that opens a job a quest needs
    buildTown: true, // XP grind: build up your home town (construction) when it gives about as much XP per energy
    buildMinPct: 60, // ...at least this % of the best job's XP per energy
    buildLast: true, // v2.5.1: town construction only when no XP job can go (quest jobs, crafting materials and XP jobs first), at most 2 runs queued
    buildPay: 'town', // who pays for the construction: 'town' (treasury) or 'player' (your cash/bank)
    buildKey: '', // building to work on ('' = the one closest to its next stage; the church last)
    gearNormal: 'saved', // clothes when not dressed for a job: 'saved' (what you saved), 'duel' or 'adventure' set
    duelSkills: 'auto', // duel set weights ('auto' = by your duel style: melee or shooter)
    adventureSkills: 'health:1, dodge:1, tough:1, reflex:1, aim:1, shot:1, hide:0.5, leadership:0.5', // adventure set weights
    duelNpc: true, // fight saloon NPC duels for XP while standing in a town (v2.0.9: on by default)
    duelNpcPerDay: 10, // ...at most this many a day (v2.0.9: 10)
    duelMinHpPct: 80, // ...only with at least this much HP
    duelLevelOver: 0, // ...against NPCs at most this many levels above you
    travelGear: true, // with auto-equip: your fastest horse for walks (trips, quest givers, banks)
    openBags: true, // open product bags ("Bag with a common product") as they come in
    loginBonus: true, // collect the daily login bonus (XP and more) once a day
    learnRecipes: false, // learn Field cook recipes you find (when your skill is high enough)
    wearQuestItems: true, // put on clothes a quest asks for ("Equip Black headband") once they are in the bag
    workOnTheWay: true, // long walks (a quest giver far away): queue useful jobs that lie on the way first
    wayWorkMin: 30, // ...up to this many minutes of jobs per trip
    autoSkills: true, // spend new skill points: construction, but a few go where they open a job a quest needs
    skillFocus: 'balanced', // free points: 'balanced' (v1.9.3: duel skills, the skills of your best XP jobs and health, in shares), 'jobs' (v2.0.6: jobs & quests first), 'auto' (duel skills while duels are on, else XP jobs), 'duel', 'xp', 'build' (construction)
    skillTarget: 'build', // skill that gets the free skill points
    attrTarget: 'strength', // attribute that gets the free attribute points (strength raises construction)
    skillUnlockMax: 10, // at most this many skill points to open a job a quest or crafting is blocked on
    noDuels: false, // v1.9.7: this character never duels (always so on the helper character)
    shamanAuto: true, // v1.9.7: plan skill shifts at the shaman by itself: points out of skills nothing uses, into skills that help duels and jobs
    shamanRun: 'auto', // 'auto': makes the shaman call itself once it knows the game's request; 'semi': opens the shaman and says what to click
    shamanMaxPoints: 5, // points moved per shift (the shaman's price rises per point and drops again over the days)
    shamanMaxCost: 1500, // dollars per shift at most
    shamanEveryH: 24, // hours between shifts
    shamanMinGap: 3, // shift only when at least this many points sit in skills nothing uses
    sellSpareGear: 'market', // v1.9.7: spare clothes and weapons (extra copies, older pieces no set uses): 'market' (listed for everyone, else the shop), 'shop', 'off'
    spareHoldDays: 1, // a spare piece is kept this many days before it is sold (at least 3 on the helper character: the main character may order it)
    // v2.2.0: item upgrades (Items tab): 3 identical items of one level make one item a level higher (up to 5).
    upgradeOn: true, // keep the copies of your gear that an upgrade needs, and say when 3 are ready
    upgradeTarget: 1, // ...up to this level (1 = 3 copies, 2 = 9, 3 = 27)
    upgradeKeep: 'used', // ...for 'used' (gear you wear or a set of yours uses) or 'all' (every upgradeable piece you own)
    upgradeBuy: true, // ...buy the missing copies at the home-town tailor, gunsmith and general store
    upgradeBuyMax: 500, // ...at most this much per piece
    upgradeDayMax: 1500, // ...and this much a day (it also counts toward the market's daily limit)
    upgradeAuto: true, // v2.4.0: do the upgrade itself, for dollars only (cash on hand covers twice the estimate); stops for good if nuggets ever drop
    upgradeCostMax: 2000, // ...at most this much per upgrade
    upgradeMarketMax: 1000, // ...copies an upgrade needs: bought on the market or ordered up to this much a piece
    sellRecipes: true, // v2.4.0: sell recipes of other professions and copies of recipes you already know
    listDays: 5, // v2.4.0: market listings run this many days (an auction from the shop value + $10, for everyone)
    buildSkills: 'build:3, repair:1, leadership:1', // construction clothes: skill weights
    useItems: true, // use items that give XP or money; energy / health items when you run out
    marketBuyQuest: true, // home town: buy quest items no job gives (shops, market, or a "wanted" order)
    marketBuyMax: 300, // ...at most this much per item ($)
    marketPickupMin: 30, // ...also offers in other towns this close to home (min): bought, then picked up there (0 = home market only)
    shopWalkMin: 30, // walk home to buy a quest item that is for sale there, when home is this close (min)
    marketDayMax: 1000, // all market and shop spending per day ($)
    marketSell: true, // surplus products: sell into buy orders that pay more, or list them under the shop price
    marketMinProfit: 10, // ...only when that makes at least this much more than the general store ($)
    marketFlip: true, // buy market offers priced under what the general store pays, and sell them there
    duelPlayers: true, // duel players nearby when the odds look good (v2.0.9: on by default)
    duelPlayersPerDay: 3, // ...at most this many a day
    duelLevelMargin: 3, // ...only opponents whose duel level is at least this much under yours
    duelMaxWalkMin: 10, // ...within this walk (min)
    duelMaxCash: 100, // ...and only while you carry at most this much cash (a lost duel takes cash)
    recruitTown: false, // invite players without a town to your town (needs the right to invite)
    recruitPerDay: 2, // ...at most this many a day
    errorReloadCount: 8, // reload the page after this many errors in a row
    farmMode: 'quests', // Farm tab: 'quests' (quests first, XP grind as backup), 'xp' or 'money' (best jobs only)
    farmDuration: 'auto', // ...run length for XP / money farming ('auto' = best per energy)
    farmMaxWalkMin: 30, // ...longest walk to a job (min)
    farmTurnIns: true, // ...still turn in finished quests (they give XP) when the giver is within 30 min
    helperAsk: false, // ask your helper character for items: buy orders at your home market that it fills
    helperName: '', // ...its name (only for the log; it fills your orders by your player id)
    helperQuests: true, // ...ask for quest items that take a lot of energy to farm, or that no job gives
    helperAskEnergy: 30, // ...from this much farming energy on
    helperDayMax: 500, // ...at most this much $ a day in those orders (the helper sends the money back)
    helperSaveMax: 0, // v2.0.1: cash kept out of the bank to save up for orders to the helper (0 = none: orders go up from the cash you carry at a bank stop, cheapest first). Carried cash blocks player duels and a lost duel can take it.
    helperDays: 3, // ...how long an order stays up
    meetHourUtc: -1, // daily meeting with the helper character in the home town, at this hour UTC (-1 = off)
    meetWaitMin: 30, // ...how long both wait in town
    // Helper edition (Trades tab -> Main and helper): which character this is, and the helper's side.
    helperRole: '', // 'main', 'helper', or '' (not set up: the helper is the character named in helperName, as before)
    mainName: '', // on the helper: the main character's name (bank transfers go to this name)
    mainId: 0, // on the helper: the main character's player id (its buy orders are recognised by it)
    deliverOrders: true, // on the helper: sell into the main character's buy orders at the home market, and farm what it orders
    sendBank: false, // on the helper: send bank money above sendKeep to the main character (bank transfer, in the home town)
    sendKeep: 300, // ...keep this much in the bank
    sendMin: 200, // ...send only when at least this much can go
    // Telegram edition (Trades tab -> Telegram commands): commands and reports by in-game telegram.
    tgOn: false, // check telegrams: for commands (a helper) or for the helpers' answers and reports (the main)
    tgCheckMin: 5, // ...every this many minutes
    tgHelpers: '', // on the main: the helpers' names, comma-separated (commands go to them)
    tgActions: false, // on a helper: also obey commands that change things (start, stop, set, sell, work, skip, place, reskill); off: status, quests, log, energy, places and report only
    tgReportHourUtc: -1, // on a helper: a daily report telegram to the main at this hour (UTC; -1 = off)
    duelRisk: 'balanced', // Level up tab: duel risk vs reward ('off', 'safe', 'balanced', 'bold'); duels still need duelPlayers / duelNpc
    duelBuffs: 'close', // duel buff items: 'never', 'close' (only when a buff makes a close duel a good one), 'always'
    energyFirst: true, // out of energy: an energy item before sleeping (v2.1.0: on; crafted food counts)
    duelHuntPct: 70, // Duels tab, Hunt: the least win chance (%)
    duelHuntWalkMin: 15, // Hunt: only opponents within this walk (min; v2.0.5: 15, was 3)
    bountyHunt: true, // v1.9.8: bounty hunting: duel players on the Sheriff's wanted list (needs player duels on)
    bountyMin: 100, // ...only bounties of at least this many $
    bountyWalkMin: 30, // ...within this walk (min)
    bountyMinPct: 70, // ...and this win chance (%)
    bountyPerDay: 4, // ...at most this many bounty duels a day (on top of the player duels a day)
    duelStyle: 'auto', // duel set and duel skill points: 'auto' (by your skills), 'melee', 'shooter'
    duelSafeCash: 1000, // duel safety: walk home to bank once you carry this much (home within 30 min; 0 = off)
    farNight: true, // far trips (the sword master, the Master Field Cook) also at night, not only in away mode
    farNightFrom: 23, // ...from this hour
    farNightTo: 7, // ...to this hour
    farTrips: 'always', // v2.0.0: far trips (sword master, Master Field Cook): 'always' (once the quest work nearby is done) or 'away' (only away / at night)
    questFights: true, // v2.0.0: quest steps "Defeat X" / "Lose against X": fight X from the saloon's duel list (never on a character that doesn't duel)
    duelHuntMaxCash: 500, // v2.0.5: Hunt: player duels with up to this much cash on you (the other risk levels keep duelMaxCash)
    duelHuntHpPct: 60, // v2.0.5: Hunt: player duels from this much HP (%)
    wakeGrindPct: 30, // v2.0.5: asleep with no quest work waiting: up for the XP grind at this much energy (%) (0 = the full wake levels)
    duelSession: true, // v2.0.9: duels as their own task: no new tasks until the queue is empty, the duel set on, then the duels (the game refuses clothes changes while a duel is queued, or ones that leave a queued job under 0 labor points)
    duelNpcMin: 5, // v2.0.9: the first this many saloon NPC duels a day only need the win chance (not the XP-per-energy comparison or the duel energy share)
    duelGapMin: 60, // v2.0.9: at least this many minutes between duel sessions
    duelDrainMin: 120, // v2.0.9: a duel session waits at most this long for the queue to empty, then it is skipped for an hour
    questLookAhead: true, // v2.0.8: known quest chains (tw-db.info): items the next steps at a far place want are gathered before the trip
    shamanDrainH: 3, // v2.0.5: a due skill shift lets the queue run empty (no new tasks; nothing queued is touched) for at most this many hours
    reskillBuild: 'auto', // v2.0.6: the one-time reskill's build: 'balanced', 'jobs' (jobs & quests first), 'auto' (v2.1.0: jobs on both characters)
    reskillPerDay: 0, // points the one-time reskill moves a day; 0 = all at once in one visit (v2.1.0: you want one big one; the price is checked point by point, never past your limit)
    reskillMaxCost: 0, // dollars the whole one-time reskill may cost at most: you set it, nothing starts while it is 0
    duelEnergyPct: 33, // v2.0.7: duels (players, bounties, saloon NPCs) may use at most this % of the energy spent today; jobs and quests get the rest (0 = no limit)
    shiftKeepWorked: true, // v2.0.7: the shaman (shifts, the reskill) never lowers a skill the jobs you work most use (their danger would rise)
  };

  // ---------------------------------------------------------------- small helpers
  const now = () => Date.now();
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const uid = () => Math.random().toString(36).slice(2, 9);
  const baseId = (id) => {
    id = Number(id) || 0;
    return id >= 100000 ? Math.floor(id / 1000) : id;
  };
  // v2.1.5: the same item, whichever way the game reports it: worn items sometimes come as the short id (9) and bag /
  // set items as the long one (9000), or the other way round. Every "is it on?" check uses this (before, a piece that
  // was on could look off: 6 s waits, "would not go on", and a quest item taken off by the duel set).
  const sameItem = (a, b) => {
    a = Number(a) || 0;
    b = Number(b) || 0;
    if (!a || !b) return false;
    if (a === b || baseId(a) === baseId(b)) return true;
    const lo = Math.min(a, b);
    return Math.max(a, b) === lo * 1000;
  };
  const fullId = (id) => {
    id = Number(id) || 0;
    return id >= 100000 ? id : id * 1000;
  };
  const pct = (a, b) => (b > 0 ? Math.round((100 * a) / b) : 0);
  const normMot = (m) => {
    m = Number(m);
    if (!isFinite(m)) return 1;
    return m > 1 ? m / 100 : m;
  };
  // Rewards use the next 25 % motivation step (100/75/50/25/0).
  const motFactor = (m) => (m > 0 ? Math.min(1, Math.ceil(Math.round(m * 4 * 1e6) / 1e6) / 4) : 0);
  const fmtDur = (s) => (s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + 'm' : +(s / 3600).toFixed(1) + 'h');
  const pad2 = (n) => String(n).padStart(2, '0');
  // Local calendar date (toISOString would give the UTC date, a day ahead in the evening in America).
  const localDate = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const fmtSpan = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000));
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + pad2(m % 60) + ' min';
  };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtWhen = (t) => {
    const d = new Date(t);
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  };
  const esc = (t) =>
    String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const strip = (html) =>
    String(html == null ? '' : html)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&hellip;/g, '…')
      .replace(/\s+/g, ' ')
      .trim();
  async function waitFor(cond, ms, step) {
    const end = now() + ms;
    for (;;) {
      try {
        if (cond()) return true;
      } catch (e) {
        /* keep waiting */
      }
      if (now() >= end) return false;
      await delay(step || 250);
    }
  }

  // Promise wrapper around the game's own Ajax helpers.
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
        if (kind === 'get') Ajax.get(win, action, params || {}, cb);
        else if (kind === 'mode') Ajax.remoteCallMode(win, action, params || {}, cb);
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
        return (
          typeof Character !== 'undefined' &&
          typeof TaskQueue !== 'undefined' &&
          typeof Ajax !== 'undefined' &&
          typeof JobList !== 'undefined' &&
          typeof TaskJob !== 'undefined' &&
          !!Character.playerId
        );
      } catch (e) {
        return false;
      }
    },
    energy: () => Math.floor(Number(Character.energy) || 0),
    maxEnergy: () => Number(Character.maxEnergy) || 0,
    health: () => Math.floor(Number(Character.health) || 0),
    maxHealth: () => Number(Character.maxHealth) || 0,
    level: () => Number(Character.level) || 0,
    queue() {
      try {
        return Array.isArray(TaskQueue.queue) ? TaskQueue.queue.slice() : [];
      } catch (e) {
        return [];
      }
    },
    automation() {
      try {
        return !!(typeof Premium !== 'undefined' && Premium.hasBonus && Premium.hasBonus('automation'));
      } catch (e) {
        return false;
      }
    },
    // 4 tasks, 9 with automation; or what the game actually took last time it refused one more (learned, 12 h).
    queueLimit() {
      const auto = G.automation();
      let lim = auto ? 9 : 4;
      const cap = state.queueCap;
      if (cap && cap.auto === auto && now() - cap.at < 12 * 3600000 && cap.n >= 1 && cap.n < lim) lim = cap.n;
      return lim;
    },
    position() {
      try {
        const p = typeof Character.getPosition === 'function' ? Character.getPosition() : Character.position;
        if (p && Number(p.x) && Number(p.y)) return { x: Number(p.x), y: Number(p.y) };
      } catch (e) {
        /* unknown */
      }
      try {
        const p = Character.position;
        if (p && Number(p.x) && Number(p.y)) return { x: Number(p.x), y: Number(p.y) };
      } catch (e) {
        /* unknown */
      }
      return null;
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
      return j && j.name ? j.name : 'job ' + id;
    },
    itemName(id) {
      const it = G.item(id);
      return it && it.name ? strip(it.name) : 'item ' + baseId(id);
    },
    bagCount(id) {
      try {
        return Number(Bag.getItemCount(fullId(id))) || 0;
      } catch (e) {
        return 0;
      }
    },
    homeTownId() {
      try {
        return Number(Character.homeTown && Character.homeTown.town_id) || 0;
      } catch (e) {
        return 0;
      }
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
    cash: () => Math.floor(Number(Character.money) || 0),
    xp() {
      const v = Number(Character.experience);
      return isFinite(v) && v > 0 ? v : null;
    },
    professionId: () => Number(Character.professionId) || 0,
    professionSkill: () => Number(Character.professionSkill) || 0,
    // An item by its exact id (worn and bag items, e.g. 9000 = a level-0 item with base id 9), else by base id.
    item(id) {
      try {
        const exact = ItemManager.get(Number(id));
        if (exact && exact.item_id != null && Number(exact.item_id) === Number(id)) return exact;
      } catch (e) {
        /* not an exact item id (the game throws for some): try it as a base id below */
      }
      try {
        return ItemManager.get(fullId(id)) || null;
      } catch (e) {
        return null;
      }
    },
    // One stack in the bag (the game's InventoryItem), or null.
    bagItem(id) {
      try {
        if (typeof Bag.getItemByItemId !== 'function') return null;
        return Bag.getItemByItemId(Number(id)) || Bag.getItemByItemId(fullId(id)) || null;
      } catch (e) {
        return null;
      }
    },
    // Everything in the bag as [{itemId, count, item}] (empty when this game version hides the list).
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
    invId(bi) {
      if (!bi) return 0;
      try {
        return Number(bi.inv_id || (typeof bi.getInvId === 'function' && bi.getInvId()) || (bi.obj && bi.obj.inv_id) || 0);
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
    // Item id worn in a slot (head, body, …), 0 when empty or unknown.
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
      for (const slot of WEAR_SLOTS) {
        const id = G.wornId(slot);
        if (id) out[slot] = id;
      }
      return out;
    },
    inHomeTown() {
      const h = G.homeTown();
      const p = G.position();
      return !!(h && p && p.x === h.x && p.y === h.y);
    },
    message(text, type) {
      try {
        new UserMessage(text, type || 'hint').show();
      } catch (e) {
        /* no game UI */
      }
    },
  };

  // Task objects in TaskQueue.queue (shapes seen in TW Essentials / TW-Calc code).
  const tType = (t) => String((t && (t.type || (t.data && t.data.type))) || '');
  const isSleepTask = (t) => /sleep/.test(tType(t));
  // v2.0.5: a walk task, whatever its shape (type 'walk', or a walk's own target type such as 'town' / 'questgiver').
  const isWalkTask = (t) => {
    if (!t) return false;
    if (tType(t) === 'walk' || (t.post && t.post.taskType === 'walk')) return true;
    try {
      if (typeof TaskWalk === 'function' && t instanceof TaskWalk) return true;
    } catch (e) {
      /* not a constructor */
    }
    return /^(town|questgiver|fort)$/.test(String((t.data && t.data.type) || t.type || ''));
  };
  const tJobId = (t) => {
    const d = (t && t.data) || {};
    return Number((d.job && d.job.id) || d.job_id || d.jobId || (t && t.jobId) || 0);
  };
  const tDuration = (t) => Number(((t && t.data) || {}).duration || (t && t.duration) || 0);
  const tQueueId = (t) => {
    const d = (t && t.data) || {};
    return Number((t && (t.queueId || t.queue_id)) || d.queue_id || d.queueId || 0);
  };
  // v2.0.0: the same place, give or take a few pixels (a walk to a quest location ends next to its map icon, not on it).
  function nearPos(a, b, px) {
    if (!a || !b) return false;
    const d = Math.hypot(Number(a.x) - Number(b.x), Number(a.y) - Number(b.y));
    return isFinite(d) && d <= (px || 60);
  }
  function tPos(t) {
    if (!t) return null;
    const d = t.data || {};
    const cands = [t.wayData, d.wayData && (d.wayData.data_obj || d.wayData.data || d.wayData), d.coords, d, t];
    for (const c of cands) {
      if (c && Number(c.x) && Number(c.y)) return { x: Number(c.x), y: Number(c.y) };
    }
    return null;
  }
  function queueEndPos(q) {
    for (let i = q.length - 1; i >= 0; i--) {
      const p = tPos(q[i]);
      if (p) return p;
    }
    return G.position();
  }
  function wayTime(a, b) {
    try {
      if (typeof GameMap !== 'undefined' && typeof GameMap.calcWayTime === 'function') {
        const v = Number(GameMap.calcWayTime(a, b));
        if (isFinite(v) && v >= 0) return v;
      }
    } catch (e) {
      /* fall through */
    }
    try {
      const v = Math.hypot(a.x - b.x, a.y - b.y) * Number(Game.travelSpeed) * Number(Character.speed);
      if (isFinite(v) && v >= 0) return v;
    } catch (e) {
      /* unknown */
    }
    return NaN;
  }

  // ---------------------------------------------------------------- persistent state
  let storeKey = 'TWAF:' + location.host;
  const TAB_ID = Math.random().toString(36).slice(2, 10);
  const state = {
    running: false,
    loop: true,
    chain: [{ id: uid(), type: 'xp', metric: 'xp', duration: 'auto', stop: 'forever' }],
    idx: 0,
    objState: {},
    excludedQuests: {},
    blacklist: {}, // jobId -> until (ms)
    fails: {},
    finishTried: {},
    sleepWake: null,
    settingsVersion: 15,
    reqRuns: {}, // "do job X" quest steps: runs the bot queued for each, to stop if they never count
    unknownTries: {}, // quest items with unknown drop chance: runs tried for each
    lastAcquire: 0, // when the saloon was last checked for new quests
    places: {}, // quest givers seen in your quests: lowercase name -> {key, x, y, name} (for "Go to X")
    own: [], // tasks the bot queued itself: {q: queue id, s: signature, at}
    questOrder: [], // quest ids in your order (Quests tab)
    giverTrip: null, // {id, x, y, at} while walking to a quest giver to turn a quest in
    bankTrip: 0, // when a walk home to deposit was queued
    lastDepositAt: 0,
    lastProgress: 0,
    lastReloadAt: 0,
    report: null, // what happened since you started the report (Report tab)
    track: {}, // queued tasks by queue id, to count the ones that finish
    materials: [], // your stock list: [{id: base item id, count}]
    stockSeed: null, // item names still to look up for the stock list
    keepItems: {}, // base item id -> true: never sell
    lastSellAt: 0,
    defaultWear: null, // your normal clothes {slot: item id} (auto-equip puts them back on)
    dressed: false,
    visits: {}, // quest givers you have to visit to accept a quest: key -> {key, name, x, y, quests, at}
    wayTrip: null, // {key, used, at}: work done on the way to a far stop
    queueCap: null, // {n, auto, at}: the most tasks the game took when it refused one more
    giverWalk: null, // your last walk to a quest giver {key, x, y, name, at}: on arrival the bot turns in / accepts there
    matQ: [], // queue ids of the bot's crafting-material runs (the crafting share of the queue)
    bankFees: {}, // town id -> {fee %, name, at}: deposit fees seen (null fee = no bank there)
    bankStop: null, // {id, x, y, name, fee, at}: walking to a town to bank part of the cash
    lastAwayDeposit: 0,
    tripQueue: [], // trips planned after the current one
    buildXp: { status: '' }, // construction while its labor points are below 0: does it still give XP? ('' / testing / ok / no)
    trip: null, // a planned long trip: {key, x, y, name, when: 'auto'|'now', bank, phase: 'wait'|'home'|'go', walks, at}
    dressedJob: 0, // job whose best clothes are on now (auto-equip)
    atGiverDone: {}, // giver key -> when the bot last turned in / accepted there
    questArea: null, // v1.9.2: {x, y, name, at}: the quest giver whose area is worked first
    boxFail: {}, // v1.9.2: item base -> when opening it failed (not tried again for a day)
    duels: { day: '', n: 0, pauseUntil: 0 },
    buildEnergy: {}, // construction length (s) -> energy it cost (measured when queued)
    buildFailAt: 0,
    settings: Object.assign({}, DEFAULT_SETTINGS),
    fresh: true, // v2.1.5: a new install (no saved state yet): the level profile is applied once
    profile: '', // v2.1.5: 'starter' / 'veteran' once applied, 'kept' for installs from before profiles
    ui: { open: true, tab: 'status', x: null, y: null, bx: null, by: null },
    log: [],
  };
  const S = () => state.settings;

  function load() {
    try {
      const raw = localStorage.getItem(storeKey);
      if (!raw) return;
      const saved = JSON.parse(raw);
      Object.assign(state, saved);
      // v2.1.5: saved before level profiles existed: your settings stay as they are.
      if (!('fresh' in saved)) state.fresh = false;
      if (!state.profile && !state.fresh) state.profile = 'kept';
      state.settings = Object.assign({}, DEFAULT_SETTINGS, saved.settings || {});
      // v0.3: auto-wake from your own sleeps became the default; switch it on once for settings saved before.
      const sv = Number(saved.settingsVersion) || 0;
      if (sv < 3) state.settings.wakeMySleeps = true;
      // v0.4: full quest automation (turn in + accept new quests) became the default; switch it on once.
      if (sv < 4) {
        state.settings.autoFinishQuests = true;
        state.settings.acceptFollowUps = true;
      }
      // v0.5: your requested start order (Arming up → Corn for the donkey → Bravery), and low-HP play:
      // sleep only under 10 % HP, wake for quest work at 20 % (skipping dangerous jobs while HP is low).
      // Only applied where you were still on the old defaults / had no order of your own.
      if (sv < 5) {
        if (!Array.isArray(state.questOrder) || !state.questOrder.length) {
          state.questOrder = [532, 12, 1301];
          state.settings.questOrderMode = 'list';
        }
        if (state.settings.hpSleepPct === 30) state.settings.hpSleepPct = 10;
        if (state.settings.questWakeHpPct === 40) state.settings.questWakeHpPct = 20;
      }
      // v0.6: you asked for everything that keeps quests moving while you're away: switch it all on once.
      if (sv < 6) {
        state.settings.autoFinishQuests = true;
        state.settings.acceptFollowUps = true;
        state.settings.pickFirstReward = true;
        state.settings.acquireQuests = true;
      }
      // v0.7: use every queue slot the game gives (9 with automation), start the report, your stock list.
      if (sv < 7) {
        if (Number(state.settings.queueSlots) === 4) state.settings.queueSlots = 0;
        state.stockSeed = STOCK_SEED.slice();
        state.report = null;
        // Old "do job X" run counters were plain numbers; the new ones follow the quest log's progress.
        state.reqRuns = {};
      }
      // v1.0: crafting materials next to quest work (25 % of the queue). Clothes now follow the running job.
      if (sv < 8) {
        state.dressed = false;
        state.dressedJob = 0;
      }
      // v1.2: walk home to bank once you carry $1500 (home within 30 min), so cash isn't carried around for hours.
      if (sv < 9 && !Number(state.settings.bankWalkAbove)) state.settings.bankWalkAbove = 1500;
      // v1.3: you asked to bank at $5–10k at home only (no other towns' banks), skill points into construction,
      // market buying / selling with limits, helpful items used.
      if (sv < 10) {
        if (!(Number(state.settings.bankWalkAbove) > 1500)) state.settings.bankWalkAbove = 5000;
        state.settings.awayBank = false;
        state.settings.autoSell = true;
      }
      // v1.4: you asked for quests only on the main character: no crafting, no material farming, every quest picked up,
      // accepted and turned in by itself (repeatable ones too). The XP grind stays as the backup.
      if (sv < 11) {
        Object.assign(state.settings, { autoCraft: false, farmMaterials: false, craftSharePct: 0, learnRecipes: false });
        Object.assign(state.settings, { acquireQuests: true, acquireRepeatable: true, acceptFollowUps: true, autoFinishQuests: true, pickFirstReward: true, questPriority: true, wearQuestItems: true, marketBuyQuest: true });
      }
      // v1.6: you said again "no more crafting" (it still crafted once, most likely from a second, older game tab),
      // asked for faster levelling (skill points into jobs with more XP) and protection from duels (little cash on you).
      if (sv < 12) {
        Object.assign(state.settings, { autoCraft: false, farmMaterials: false, craftSharePct: 0, learnRecipes: false, skillFocus: 'xp' });
        if (!(Number(state.settings.duelSafeCash) > 0)) state.settings.duelSafeCash = 1000;
      }
      // v1.6.1: you asked for skill points into construction labor points after all (not the XP jobs).
      if (sv < 13) state.settings.skillFocus = 'build';
      // v1.9: you said the skill points went to the wrong place (construction): new ones go to your duel skills while
      // duels are on, else to jobs with more XP. The duel set follows your style (melee / shooter).
      if (sv < 14) {
        if (state.settings.skillFocus === 'build') state.settings.skillFocus = 'auto';
        if (/^aim:1, shot:1, dodge:1/.test(String(state.settings.duelSkills || ''))) state.settings.duelSkills = 'auto';
      }
      // v1.9.3: you asked for a more all-round build (not everything into duel skills) and for the best clothes per job
      // and job items by default.
      if (sv < 15) {
        if (state.settings.skillFocus === 'auto' || state.settings.skillFocus === 'duel') state.settings.skillFocus = 'balanced';
        state.settings.autoEquip = true;
        if (state.levelUp && state.levelUp.prev) state.levelUp.prev.autoEquip = true; // stopping level up mode keeps it on
      }
      // v2.0.5: you said crafting helps a lot (Field cook food refills energy and HP): crafting, learning recipes and
      // gathering materials back on. Hunt duels reach farther than 3 min.
      if (sv < 16) {
        Object.assign(state.settings, { autoCraft: true, learnRecipes: true, farmMaterials: true });
        if (!(Number(state.settings.craftSharePct) > 0)) state.settings.craftSharePct = 15;
        if (!(Number(state.settings.duelHuntWalkMin) > 3)) state.settings.duelHuntWalkMin = 15;
      }
      // v2.0.9: you asked for duels on by default: balanced, 3 player duels a day, bounties, 5-10 saloon NPC duels a
      // day, each as its own task (queue empty, the duel set on, then the duel).
      if (sv < 17) {
        Object.assign(state.settings, { duelPlayers: true, duelNpc: true, bountyHunt: true, duelSession: true });
        if (!state.settings.duelRisk || state.settings.duelRisk === 'off') state.settings.duelRisk = 'balanced';
        if (state.settings.duelRisk === 'balanced') Object.assign(state.settings, { duelPlayersPerDay: 3, duelNpcPerDay: 10, duelLevelMargin: 0, gearNormal: state.settings.gearNormal === 'saved' ? 'duel' : state.settings.gearNormal });
      }
      // v2.1.0: one big reskill instead of a day's points at a time (you); energy items before sleeping.
      if (sv < 18) {
        if (Number(state.settings.reskillPerDay) === 10 || Number(state.settings.reskillPerDay) === 41) state.settings.reskillPerDay = 0;
        state.settings.energyFirst = true;
      }
      // v2.1.3: you said "turn repeatable quests off for now and focus on all the other quests".
      if (sv < 19) Object.assign(state.settings, { acquireRepeatable: false, workRepeatable: false });
      // v2.1.4: you: "it shouldn't rely on purchasing items" and "work on crafting once all quests are done". Buying
      // quest items (only ones no job gives) at most $1,000 each and $2,500 a day; crafting before the XP grind. And the
      // run counters 2.1.1 filled with jobs the game had dropped ("still not done after 4 runs", "tried 12 times") go.
      if (sv < 20) {
        const st = state.settings;
        if (!(Number(st.marketBuyMax) <= 1000)) st.marketBuyMax = 1000;
        if (!(Number(st.marketDayMax) <= 2500)) st.marketDayMax = 2500;
        st.craftWhenIdle = true;
        st.xpBackup = true;
        state.reqRuns = {};
        state.unknownTries = {};
      }
      state.settingsVersion = 20;
      state.ui = Object.assign({}, { open: true, tab: 'status' }, saved.ui || {});
      if (!Array.isArray(state.chain)) state.chain = [];
      if (!Array.isArray(state.log)) state.log = [];
    } catch (e) {
      console.warn('[TWAF] could not read saved state', e);
    }
  }
  let saveTimer = null;
  function save(now_) {
    const write = () => {
      saveTimer = null;
      try {
        localStorage.setItem(storeKey, JSON.stringify(state));
      } catch (e) {
        console.warn('[TWAF] could not save', e);
      }
    };
    if (now_) return write();
    if (!saveTimer) saveTimer = setTimeout(write, 1000);
  }

  // ---------------------------------------------------------------- log
  const onceMap = {};
  function log(msg, level) {
    if (C.quiet) return; // planning ahead for the Plan box: no log lines
    const d = new Date();
    const ts = d.toTimeString().slice(0, 8);
    state.log.push({ t: ts, d: localDate(d), at: d.getTime(), m: String(msg), l: level || 'info' });
    if (state.log.length > 400) state.log.splice(0, state.log.length - 400);
    if (level === 'error') console.warn('[TWAF]', msg);
    save();
    if (UI.ready) UI.renderLog();
  }
  // Logs a message only when the text for that key changes (keeps the log readable on every tick).
  // v2.1.3: the planner's "can't do this" lines (no job drops X, do this one yourself, ...) came back after every page
  // reload (the bot reloads often): now each is said once every 6 hours, across reloads.
  const ONCE_KEEP = /^(nosrc|manual|resolvewhere|nojob|sibling|walklater|autojobs|fight|giveup|reqstuck|blockedq|nowhere)/;
  function logOnce(key, msg, level) {
    if (C.quiet) return;
    if (onceMap[key] === msg) return;
    onceMap[key] = msg;
    if (ONCE_KEEP.test(key)) {
      if (!state.onceLog || typeof state.onceLog !== 'object') state.onceLog = {};
      const o = state.onceLog[key];
      if (o && o.m === msg && now() - o.at < 6 * 3600000) return;
      state.onceLog[key] = { m: msg, at: now() };
      const ks = Object.keys(state.onceLog);
      if (ks.length > 300) ks.sort((a, b) => state.onceLog[a].at - state.onceLog[b].at).slice(0, ks.length - 300).forEach((k) => delete state.onceLog[k]);
    }
    log(msg, level);
  }

  // ---------------------------------------------------------------- caches loaded from the game
  const C = { jobs: null, map: null, quests: null, hotels: {}, motRuns: {}, fallbackSources: {}, danger: {}, lastQueueLen: 0, lastQuestKick: 0 };

  async function loadJobs(force) {
    if (!force && C.jobs && now() - C.jobs.at < S().jobsRefreshMin * 60000) return C.jobs;
    const r = await ajax('mode', 'work', 'index', {});
    if (r.error) throw new Error('work/index: ' + errText(r));
    const src = r.jobs || {};
    const byId = {};
    for (const k of Object.keys(src)) {
      const be = src[k] || {};
      const id = Number(be.id || k);
      if (!id) continue;
      const def = G.jobDef(id);
      const malus = def ? Number(def.malus) || 0 : 0;
      const lp = typeof be.workpoints === 'number' ? be.workpoints : (Number(be.jobSkillPoints) || 0) - malus;
      const durs = (be.durations || [])
        .map((d) => ({
          duration: Number(d.duration) || 0,
          cost: Number(d.cost) || 0,
          xp: (Number(d.xp) || 0) + (Number(d.featured_xp) || 0),
          money: (Number(d.money) || 0) + (Number(d.featured_money) || 0),
          items: (d.items || [])
            .filter((i) => i && !i.random && i.itemid)
            .map((i) => ({ base: baseId(i.itemid), expected: ((Number(i.prop) || 0) + (Number(i.probBonus) || 0)) / 100 })),
        }))
        .filter((d) => d.duration > 0)
        .sort((a, b) => a.duration - b.duration);
      durs.forEach((d, i) => (d.key = durs.length === 3 ? DUR_KEYS[i] : d.duration <= 60 ? 'short' : d.duration <= 900 ? 'middle' : 'long'));
      byId[id] = {
        id,
        name: def && def.name ? def.name : 'job ' + id,
        groupid: def ? Number(def.groupid) || 0 : Number(be.groupid) || 0,
        lp,
        doable: lp > 0,
        motivation: normMot(be.motivation),
        durs,
      };
    }
    C.jobs = { at: now(), byId };
    C.motRuns = {};
    // v2.5.0: jobs that opened in your best clothes for them (tryGearUnlock) count as doable: those clothes go on first
    for (const id of Object.keys(state.gearOpens || {})) {
      const j = byId[id];
      if (j && !j.doable && now() - state.gearOpens[id] < 3 * 86400000) Object.assign(j, { doable: true, gearOnly: true });
    }
    return C.jobs;
  }

  async function loadMap(force) {
    if (!force && C.map && now() - C.map.at < 3600000) return C.map;
    const r = await ajax('get', 'map', 'get_minimap', {});
    if (r.error) throw new Error('map/get_minimap: ' + errText(r));
    C.map = { at: now(), groups: r.job_groups || {}, towns: r.towns || {}, questLocs: r.quest_locations || {} };
    return C.map;
  }

  function parseQuest(q) {
    const optObj = q.questRewardsOptions && typeof q.questRewardsOptions === 'object' ? q.questRewardsOptions : {};
    const optIds = Object.keys(optObj).map((k) => Number((optObj[k] && optObj[k].id) || k));
    const opts = optIds.length;
    // The giver's spot: {x, y}, or (seen live for Tecumseh) a list of points [[x, y]].
    const ec = q.employer_coords;
    const pt = Array.isArray(ec) ? (Array.isArray(ec[0]) ? ec[0] : ec) : null;
    const at = pt ? { x: Number(pt[0]), y: Number(pt[1]) } : ec && typeof ec === 'object' ? { x: Number(ec.x), y: Number(ec.y) } : null;
    const title = strip(q.title);
    const group = strip(q.groupTitle || q.group_title || q.group || '');
    return {
      id: Number(q.id),
      title,
      group,
      repeatable: /repeatable/i.test(group) || /\(repeatable quests?\)\s*$/i.test(title) || q.repeatable === true, // v2.1.3
      employer: String(q.employer || ''),
      employerName: strip(q.employer_name),
      employerAt: at && at.x && at.y ? at : null, // map quest giver; null for saloon quests
      accepted: q.accepted !== false,
      finishable: !!q.finishable,
      rewardOptions: opts,
      rewardOptionIds: optIds,
      reqs: (q.requirements || []).map((r) => {
        const js = r.jsInfo || {};
        const info = strip(r.info);
        const req = { solved: !!r.solved, info, kind: 'other', itemId: 0, jobId: 0, count: Number(js.count) || 0, js: String((js && js.type) || '') };
        if (js && js.id != null) {
          if (js.type === 'inventory_changed') {
            req.kind = 'item';
            req.itemId = Number(js.id);
          } else if (js.type === 'wear_changed') {
            req.kind = 'wear';
            req.itemId = Number(js.id);
          } else if (js.type === 'task-finish-job') {
            req.kind = 'job';
            req.jobId = Number(js.id);
          } else if (/walk/i.test(String(js.type))) {
            req.walkId = String(js.id); // v2.1.3: where a "Go to X" step points (a giver key or a map location)
          }
        }
        if (js && (Number(js.x) || (Array.isArray(js.coords) && js.coords.length))) {
          const c = Array.isArray(js.coords) ? (Array.isArray(js.coords[0]) ? js.coords[0] : js.coords) : [js.x, js.y];
          if (Number(c[0]) && Number(c[1])) req.walkAt = { x: Number(c[0]), y: Number(c[1]) };
        }
        if (/^go to /i.test(info)) req.jsRaw = JSON.stringify(js).slice(0, 200); // for Copy diagnostics
        if (req.kind === 'item' && !req.count) {
          const m = info.match(/(\d+)\s*\/\s*(\d+)/);
          req.count = m ? Number(m[2]) : 1;
        }
        return req;
      }),
    };
  }

  async function loadQuests(force) {
    if (!force && C.quests && now() - C.quests.at < S().questRefreshMin * 60000) return C.quests;
    const r = await ajax('mode', 'building_quest', 'get_open_quests', {});
    if (r.error) throw new Error('quest log: ' + errText(r));
    const prev = C.quests;
    C.quests = { at: now(), capacity: Number(r.capacity) || 30, list: (r.quests || []).map(parseQuest).filter((q) => q.accepted), raw: r.quests || [] };
    // Remember where quest givers stand, for "Go to <name>" requirements later.
    if (!state.places || typeof state.places !== 'object') state.places = {};
    for (const q of C.quests.list) {
      if (q.employerAt && q.employerName) state.places[q.employerName.toLowerCase()] = { key: q.employer, x: q.employerAt.x, y: q.employerAt.y, name: q.employerName };
    }
    learnPlaces(prev, C.quests);
    // Items quests have asked for (kept 60 days): quest series ask for the same products again, so selling keeps
    // that many of them for the quests to come.
    if (!state.questItems || typeof state.questItems !== 'object') state.questItems = {};
    for (const q of C.quests.list) {
      for (const r of q.reqs) {
        if (r.kind !== 'item' || !r.itemId) continue;
        const b = baseId(r.itemId);
        const e = state.questItems[b] || (state.questItems[b] = { n: 0, at: 0 });
        e.n = Math.max(e.n, r.count || 1);
        e.at = now();
      }
    }
    for (const b of Object.keys(state.questItems)) if (now() - state.questItems[b].at > 60 * 86400000) delete state.questItems[b];
    if (UI.ready) UI.renderQuests();
    return C.quests;
  }

  async function loadHotel(townId) {
    const c = C.hotels[townId];
    if (c && now() - c.at < 3600000) return c.data;
    const r = await ajax('mode', 'building_hotel', 'get_data', { town_id: townId });
    if (r.error) throw new Error('hotel: ' + errText(r));
    C.hotels[townId] = { at: now(), data: r };
    return r;
  }

  // ---------------------------------------------------------------- planning helpers
  // v2.5.1: the game checks labor points when a task is QUEUED, in what you wear then (a task waiting ahead: its
  // clothes). A job that needs its own clothes (it opened only in them, or the game dropped it when it was queued
  // behind a waiting task) goes in only right behind the running task, with its clothes put on first.
  const needsOwnGear = (jobId) => {
    const j = C.jobs && C.jobs.byId && C.jobs.byId[jobId];
    return !!(j && j.gearOnly) || now() - (Number((state.gearFirst || {})[jobId]) || 0) < 3 * 86400000;
  };
  const waitingAhead = (q) => (q || []).some((t, i) => !(i === 0 && taskStarted(t)));
  const isBlacklisted = (jobId) => {
    if ((state.blacklist[jobId] || 0) > now()) return true;
    if (!C.gearAhead || !needsOwnGear(jobId)) return false;
    if (C.inQuests && !C.gearSkip) C.gearSkip = jobId; // a quest job waiting for its place (the queue is kept short)
    return true;
  };
  function estMot(job) {
    return Math.max(0, job.motivation - (C.motRuns[job.id] || 0));
  }
  function nearestSpot(job, from) {
    const g = C.map && C.map.groups && C.map.groups[job.groupid];
    if (!g || !g.length || !from) return null;
    let best = null;
    for (const p of g) {
      const x = Number(p[0]);
      const y = Number(p[1]);
      const dist = Math.hypot(x - from.x, y - from.y);
      if (!best || dist < best.dist) best = { x, y, dist };
    }
    best.secs = wayTime(from, best);
    return best;
  }
  const travelOf = (spot) => (isFinite(spot.secs) ? spot.secs : spot.dist);
  function pickDur(job, mode, fallback) {
    if (!job.durs.length) return null;
    const want = mode && mode !== 'auto' ? mode : fallback || 'long';
    return job.durs.find((d) => d.key === want) || job.durs[job.durs.length - 1];
  }
  // The runs to consider for a duration setting. A forced length the job doesn't have yet (no 1 h runs at low
  // levels) falls back to the longest one it does have.
  function dursFor(job, mode) {
    if (!mode || mode === 'auto') return job.durs;
    const d = pickDur(job, mode);
    return d ? [d] : [];
  }

  // The amount a run-length / job choice is based on: everything still needed, without subtracting the runs
  // already queued. Otherwise the choice drifts run after run (10 min first, then 15 s once less is left).
  const wantOf = (e) => (e.need != null ? Math.max(e.left, e.need) : e.left);

  // Items that the jobs already in the queue are expected to bring.
  function pendingYield(base, q) {
    let sum = 0;
    let unknownRuns = 0;
    for (const t of q) {
      if (tType(t) !== 'job') continue;
      const jid = tJobId(t);
      const j = C.jobs && C.jobs.byId[jid];
      if (!j) continue;
      const dur = tDuration(t);
      const d = j.durs.find((x) => x.duration === dur) || null;
      const it = d && d.items.find((x) => x.base === base);
      if (it) sum += it.expected;
      else if (C.fallbackSources[base] && C.fallbackSources[base].has(jid)) unknownRuns++;
    }
    return { sum, unknownRuns };
  }

  // A job plan for getting `need` more of one item (the "Farm an item" objective and the Quests tab notes).
  // Same rules as quest items: only what is still needed counts, shorter runs win when nearly as good.
  function planForItem(itemId, need, q, from, mode, why) {
    const base = baseId(itemId);
    const pend = pendingYield(base, q);
    const left = need - pend.sum;
    const known = itemCandidates([{ base, left: need }], mode);
    let ranked = [];
    if (known.length) {
      if (left <= 1e-9) return { kind: 'pending' };
      for (const k of known) {
        const spot = nearestSpot(k.job, from);
        if (spot) ranked.push({ job: k.job, d: k.d, spot, score: k.score, per: k.value });
      }
    } else {
      const fb = fallbackJobs(base, mode);
      if (!fb.length) return { kind: 'nosource' };
      if (pend.unknownRuns > 0) return { kind: 'pending' };
      for (const f of fb) {
        const spot = nearestSpot(f.job, from);
        if (spot) ranked.push({ job: f.job, d: f.d, spot, score: 0, per: null });
      }
    }
    if (!ranked.length) return { kind: 'nosource', why: 'no map location found' };
    const best = Math.max.apply(null, ranked.map((r) => r.score));
    const pool = ranked.filter((r) => r.score >= best * 0.9 - 1e-9);
    pool.sort((a, b) => travelOf(a.spot) - travelOf(b.spot));
    const c = pool[0];
    return {
      kind: 'job',
      jobId: c.job.id,
      x: c.spot.x,
      y: c.spot.y,
      duration: c.d.duration,
      durKey: c.d.key,
      cost: c.d.cost,
      travel: c.spot.secs,
      why:
        why + ' → ' + c.job.name + ' ' + fmtDur(c.d.duration) +
        (c.per != null ? ' (~' + c.per.toFixed(2) + ' per run' + (need > c.per ? ', ~' + Math.ceil(need / Math.max(0.01, c.per)) + ' runs' : '') + ')' : ' (drop rate unknown)'),
    };
  }

  // "Do job X" quest steps. Counted: "Cowboy (1/4)", every run counts once. Timed: "Guarding the fort (30 minutes)",
  // "(11 minutes / 30 minutes)", "(10 minutes / 1 hour)": every run adds its own length (seen live: one 10 min run
  // plus four 15 s runs showed "11 minutes / 30 minutes").
  function parseStep(info) {
    const secs = (n, u) => Number(n) * (/^h/i.test(u) ? 3600 : /^s/i.test(u) ? 1 : 60);
    // v2.1.4: "1 hour 4 minutes 45 seconds / 3 hours" (live, "Match promotion"): every number+unit adds up. Before,
    // only one unit a side was read, so the step looked like "1 run left" and was given up as stuck.
    const UNIT = /(\d+)\s*(hours?|hrs?|h|minutes?|mins?|seconds?|secs?)\b/gi;
    const dur = (txt) => {
      let total = 0;
      let any = false;
      for (const m of String(txt).matchAll(UNIT)) {
        total += secs(m[1], m[2]);
        any = true;
      }
      return any && !/\d/.test(String(txt).replace(UNIT, '')) ? total : null; // a bare number left ("0/4"): a count
    };
    const paren = String(info || '').match(/\(([^()]*)\)\s*$/) || String(info || '').match(/\(([^()]*\d[^()]*)\)/);
    if (paren) {
      const parts = paren[1].split('/');
      if (parts.length <= 2) {
        const total = dur(parts[parts.length - 1]);
        const done = parts.length === 2 ? dur(parts[0]) : 0;
        if (total != null && done != null) return { kind: 'time', done, total };
      }
    }
    const c = String(info || '').match(/\((\d+)\s*\/\s*(\d+)\)/);
    if (c) return { kind: 'count', done: Number(c[1]), total: Number(c[2]) };
    return { kind: 'count', done: 0, total: 1 };
  }
  // Runs of one job already in the queue (yours or the bot's): they count towards its quest step once they finish.
  function queuedAtJob(q, jobId) {
    let runs = 0;
    let secs = 0;
    for (const t of q) {
      if (tType(t) !== 'job' || tJobId(t) !== jobId) continue;
      runs++;
      secs += tDuration(t);
    }
    return { runs, secs };
  }
  // The cheapest set of runs that adds up to `secs` of work. Effort = time + the sleep the energy costs, so
  // 19 minutes left is two 10 min runs (10 energy), not one hour (12 energy) or 76 runs of 15 s (76 energy).
  function timeRuns(durs, secs, minsPerEnergy) {
    const ds = durs.filter((d) => d.duration > 0 && d.cost > 0).slice().sort((a, b) => b.duration - a.duration);
    let best = null;
    const walk = (i, left, picked) => {
      if (left <= 0 || i === ds.length) {
        if (left > 0 || !picked.length) return;
        const energy = picked.reduce((a, p) => a + p.n * p.d.cost, 0);
        const wall = picked.reduce((a, p) => a + p.n * p.d.duration, 0);
        const effort = wall / 60 + energy * minsPerEnergy;
        if (!best || effort < best.effort - 1e-9) best = { effort, energy, wall, runs: picked.reduce((a, p) => a + p.n, 0), first: picked[0].d };
        return;
      }
      const d = ds[i];
      const maxN = Math.ceil(left / d.duration);
      for (let n = i === ds.length - 1 ? maxN : 0; n <= maxN; n++) walk(i + 1, left - n * d.duration, n ? picked.concat([{ d, n }]) : picked);
    };
    if (secs > 0) walk(0, secs, []);
    return best;
  }
  // What a quest step still needs, after the runs already queued: {left, d (next run), runs, energy, wall} or null.
  function stepPlan(job, req, q, mode, minsPerEnergy, preferDur) {
    const step = parseStep(req.info);
    const pend = queuedAtJob(q, job.id);
    if (step.kind === 'time') {
      const left = step.total - step.done - pend.secs;
      if (left <= 0) return { step, pend, left: 0 };
      if (mode && mode !== 'auto') {
        const d = pickDur(job, mode);
        const runs = d ? Math.ceil(left / d.duration) : 0;
        return d ? { step, pend, left, d, runs, energy: runs * d.cost, wall: runs * d.duration } : null;
      }
      const tr = timeRuns(job.durs, left, minsPerEnergy);
      return tr ? { step, pend, left, d: tr.first, runs: tr.runs, energy: tr.energy, wall: tr.wall } : null;
    }
    const left = step.total - step.done - pend.runs;
    if (left <= 0) return { step, pend, left: 0 };
    const d = mode && mode !== 'auto' ? pickDur(job, mode) : preferDur || job.durs[0];
    return d ? { step, pend, left, d, runs: left, energy: left * d.cost, wall: left * d.duration } : null;
  }

  // Open quests in the order you set on the Quests tab (quests you never moved keep the game's order, after them).
  function orderedQuests() {
    if (!C.quests) return [];
    const order = Array.isArray(state.questOrder) ? state.questOrder : [];
    const pos = (id) => {
      const i = order.indexOf(id);
      return i < 0 ? 1e6 : i;
    };
    // v2.1.3: repeatable quests are off unless you switch them on (finished ones are still turned in).
    const rep = !S().workRepeatable;
    return C.quests.list
      .filter((quest) => !rep || !quest.repeatable || quest.finishable)
      .map((quest, i) => ({ quest, i }))
      .sort((a, b) => pos(a.quest.id) - pos(b.quest.id) || a.i - b.i)
      .map((x) => x.quest);
  }

  // Item needs summed over ALL your open quests: turning one quest in uses its items up, so two quests that each
  // want "Berries 0/3" need 6. Requirements that are already ticked still count, for the same reason.
  function itemNeeds(q, quests) {
    const m = new Map();
    const addQuest = (quest, rank, visitKey) => {
      for (const r of quest.reqs) {
        if (r.kind !== 'item') continue;
        const base = baseId(r.itemId);
        let e = m.get(base);
        if (!e) m.set(base, (e = { base, itemId: r.itemId, total: 0, quests: [], rank, visits: [] }));
        e.total += r.count || 1;
        if (visitKey) e.visits.push(visitKey);
        else e.quests.push(quest);
        e.rank = Math.min(e.rank, rank);
      }
    };
    quests.forEach((quest, rank) => {
      if (!state.excludedQuests[quest.id]) addQuest(quest, rank);
    });
    // Quests you can only accept in person (e.g. at Waupee's grandfather): their items are gathered beforehand,
    // so the quest can be turned in right after accepting it.
    if (S().acquireQuests) {
      Object.values(state.visits || {}).forEach((v, i) => {
        for (const vq of (v && v.quests) || []) addQuest({ id: 'v' + vq.id, title: vq.title + ' (accept at ' + v.name + ')', reqs: (vq.reqs || []).filter((r) => r.kind === 'item') }, quests.length + i, v.key);
      });
    }
    // v2.0.8: the items the next steps of a chain want at a far place (from tw-db.info), gathered before the trip.
    lookAheadQuests().forEach((lq, i) => {
      if (lq.reqs.length) addQuest(lq, quests.length + 50 + i, 'the next step at ' + lq.place);
    });
    // v1.9.5: a quest item no job gives but one of your recipes makes (Slice of cake): its ingredients are gathered
    // instead (Flour, Sugar, Berries), and maybeCraft makes it. Two levels (tomato sauce <- tomato puree).
    for (let pass = 0; pass < 2; pass++) {
      for (const e of Array.from(m.values())) {
        if (e.viaCraft) continue;
        const rc = questRecipeFor(e.base);
        if (!rc || (C.jobs && jobSources(e.base).length)) continue;
        e.viaCraft = rc;
        const short = e.total - G.bagCount(e.itemId);
        if (short <= 0) continue;
        for (const x of rc.resources) {
          let f = m.get(x.base);
          if (!f) m.set(x.base, (f = { base: x.base, itemId: x.itemId, total: 0, quests: [], rank: e.rank, visits: [] }));
          f.total += short * x.count;
          f.forCraft = rc.productName;
          for (const qq of e.quests) if (f.quests.indexOf(qq) < 0) f.quests.push(qq);
          f.visits = f.visits.concat(e.visits);
          f.rank = Math.min(f.rank, e.rank);
        }
      }
    }
    const out = [];
    for (const e of m.values()) {
      if (e.viaCraft) continue; // crafted, not farmed
      e.have = G.bagCount(e.itemId);
      e.need = e.total - e.have;
      e.name = G.itemName(e.itemId);
      if (e.need <= 0) continue;
      const pend = pendingYield(e.base, q);
      e.left = e.need - pend.sum;
      e.unknownRuns = pend.unknownRuns;
      if (!e.quests.length) e.quests = [{ id: 'v', title: 'a quest at ' + e.visits.join(', '), reqs: [] }];
      out.push(e);
    }
    return out;
  }

  // Per job, the duration that brings the most still-needed quest items per energy. A job that drops two
  // items you need counts both, so it beats a job that drops only one.
  function itemCandidates(needs, mode, forceDur) {
    const open = needs.filter((e) => e.left > 1e-9);
    const out = [];
    if (!open.length) return out;
    for (const j of Object.values(C.jobs.byId)) {
      if (!j.doable || isBlacklisted(j.id)) continue;
      const opts = [];
      // A job with a timed quest step ("Guarding the fort (30 minutes)") runs at that step's length, so every run
      // for its items (Union flag) also counts towards the step.
      const forced = forceDur && forceDur.has(j.id) ? j.durs.filter((d) => d.duration === forceDur.get(j.id)) : null;
      for (const d of forced && forced.length ? forced : dursFor(j, mode)) {
        let value = 0;
        const covers = [];
        for (const e of open) {
          const it = d.items.find((x) => x.base === e.base);
          if (it && it.expected > 0) {
            value += Math.min(it.expected, wantOf(e)); // only what is still needed counts
            covers.push(e);
          }
        }
        if (covers.length) opts.push({ job: j, d, value, score: value / Math.max(1, d.cost), covers });
      }
      if (!opts.length) continue;
      // Auto: for each run length, the runs it takes to get what is still needed (need ÷ drop chance), and the
      // time and energy that costs. The fastest one wins, as long as it costs at most shortRunEnergy × the energy
      // of the cheapest: 8 runs of 15 s (2 min, 8 energy) beat one 10 min run (10 min, 5 energy).
      for (const o of opts) {
        o.runs = Math.min(500, Math.max.apply(null, o.covers.map((e) => {
          const it = o.d.items.find((x) => x.base === e.base);
          // the whole amount still needed (runs already queued not subtracted), so the choice stays the same run
          // after run; how many runs get queued still follows what the queued ones should bring
          const want = wantOf(e);
          return Math.max(1, Math.ceil(Math.max(1e-9, want) / it.expected - 1e-9));
        })));
        o.energy = o.runs * o.d.cost;
        o.secs = o.runs * o.d.duration;
      }
      const minE = Math.min.apply(null, opts.map((o) => o.energy));
      const factor = Math.max(1, Number(S().shortRunEnergy) || 1);
      const pick = opts.filter((o) => o.energy <= minE * factor + 1e-9).sort((a, b) => a.secs - b.secs || a.energy - b.energy)[0];
      out.push(pick);
    }
    return out;
  }

  // Which requirements of each quest are still missing ("i<item>", "j<job>", "o<text>").
  function missingByQuest(quests) {
    const m = new Map();
    for (const quest of quests) {
      if (state.excludedQuests[quest.id]) continue;
      const keys = [];
      for (const r of quest.reqs) {
        if (r.kind === 'item') {
          if (G.bagCount(r.itemId) < (r.count || 1)) keys.push('i' + baseId(r.itemId));
        } else if (!r.solved) keys.push(r.kind === 'job' ? 'j' + r.jobId : 'o' + r.info);
      }
      m.set(quest.id, keys);
    }
    return m;
  }

  // Jobs the game lists as dropping an item that no drop table shows (quest-only drops).
  function fallbackJobs(base, mode) {
    let ids = [];
    try {
      ids = (JobList.getJobsIdsByItemId(fullId(base)) || []).map(Number);
      if (!ids.length) ids = (JobList.getJobsIdsByItemId(base) || []).map(Number);
    } catch (e) {
      ids = [];
    }
    // Remembered (never reset) so jobs already in the queue keep counting as on their way to bring the item.
    const set = C.fallbackSources[base] || (C.fallbackSources[base] = new Set());
    const out = [];
    for (const id of ids) {
      const j = C.jobs.byId[id];
      if (!j || !j.doable || isBlacklisted(id)) continue;
      const d = pickDur(j, mode, 'long');
      if (!d) continue;
      set.add(id);
      out.push({ job: j, d });
    }
    return out;
  }

  // A quest item no drop table lists, in a quest that also says "do job X": quest-only items usually drop from
  // that job (e.g. "Bale of cotton" + "Picking cotton"). Tried one run at a time, then the bag is checked.
  function siblingJobs(e, mode) {
    const out = [];
    const set = C.fallbackSources[e.base] || (C.fallbackSources[e.base] = new Set());
    const seen = new Set();
    for (const quest of e.quests) {
      for (const r of quest.reqs) {
        if (r.kind !== 'job') continue;
        const j = C.jobs.byId[r.jobId];
        if (!j || !j.doable || isBlacklisted(j.id) || seen.has(j.id)) continue;
        seen.add(j.id);
        const st = stepPlan(j, r, [], mode, 4);
        const d = (st && st.d) || j.durs[0];
        if (!d) continue;
        set.add(j.id);
        out.push({ job: j, d, quest });
      }
    }
    return out;
  }

  function jobCand(job, d, from) {
    const spot = nearestSpot(job, from);
    if (!spot || !d) return null;
    return { kind: 'job', jobId: job.id, x: spot.x, y: spot.y, duration: d.duration, durKey: d.key, cost: d.cost, travel: spot.secs };
  }

  // Everything your quests need next (turn-ins, items, "do job X" requirements) as candidate stops, then one pick:
  // the nearest stop (shortest route, re-planned after every task) or the first quest in your order.
  // ---- v2.1.3: quests that can't be finished now, and why (you: "factoring in how easy it is to get certain materials
  // for quests and determining what to do better"). One open step with no way to do it is enough: an item no job you
  // can do drops, no recipe of yours makes and no shop or market sells within your limit (and the helper character wasn't asked
  // for), a job you lack the labor points for, a fort battle / the theater / a "do it yourself" step, a place nobody
  // knows. Their other steps then count blockedQuestValue (0.15), so the energy goes to quests that can be finished
  // first; they come back by themselves once the way opens (a market offer, labor points, a place learned).
  // The series a quest belongs to: "Grandma in the North (The Last Frontier)" -> "the last frontier".
  const seriesOf = (title) => {
    const m = String(title || '').match(/\(([^()]+)\)\s*$/);
    return m ? m[1].trim().toLowerCase() : '';
  };
  // v2.1.3: an open quest of the same series (not repeatable): an item no job, recipe or market gives usually comes
  // from it (live: "Letter from Grandma" for "Grandma in the North" comes via Waupee and "The coats", same series).
  function seriesSource(quest, quests) {
    const sr = seriesOf(quest && quest.title);
    if (!sr || /repeatable/.test(sr)) return null;
    return ((quests || (C.quests && C.quests.list)) || []).find((x) => x.id !== quest.id && seriesOf(x.title) === sr && !state.excludedQuests[x.id] && !x.repeatable) || null;
  }
  // v2.1.4: listed on a market or sold in a shop (even over your limit or too far): a market item, not a quest-only one.
  // v2.5.0: an event or quest-only item (holiday items): the market refused a buy order for it ("This item can't be
  // sold"). It comes from the event itself, so it is never looked for on the market, ordered or farmed again.
  function eventItem(base) {
    return !!(state.eventItems && state.eventItems[baseId(base)]);
  }
  function onMarketItem(base) {
    const w = state.wanted && state.wanted[base];
    return !!(w && (w.market || w.home || w.near || w.shop || Number(w.offers) > 0));
  }
  function questBlockMap(quests, needs, known) {
    const out = new Map();
    out.feeds = new Set(); // quests whose turn-in another quest waits for (they go first)
    const via = new Map(); // quest id -> the same-series quest its missing item comes from
    if (!C.jobs) return out;
    const s = S();
    const tries = state.unknownTries || {};
    const itemWay = (base, e) => {
      if (e && e.left <= 1e-9) return true; // in the bag or on its way (queued runs)
      if ((known || []).some((c) => c.covers.some((x) => x.base === base))) return true; // a job you can do drops it
      if (jobSources(base).length || questRecipeFor(base)) return true;
      const w = state.wanted && state.wanted[base];
      if (w && wantedPlan(w).home) return true; // bought at home (shop or market) within your limit
      const hp = state.helperPosted && state.helperPosted[base];
      if (hp && now() - (Number(hp.at) || 0) < 3 * 86400000) return true; // asked the helper character
      const t = tries[base];
      const triedOut = !!t && t.n >= 12 && now() - t.last < 6 * 3600000;
      if (!triedOut && (fallbackJobs(base, s.questDuration).length || (e && siblingJobs(e, s.questDuration).length))) return true; // a guess, tried
      return false;
    };
    for (const quest of quests) {
      if (state.excludedQuests[quest.id] || quest.finishable) continue;
      let why = '';
      for (const r of quest.reqs) {
        if (why) break;
        if (r.kind === 'item') {
          const base = baseId(r.itemId);
          if (G.bagCount(r.itemId) >= (r.count || 1)) continue;
          if (eventItem(base)) {
            why = 'event item: ' + G.itemName(r.itemId) + ' only comes from the event itself (it can\'t be bought or farmed)';
            continue;
          }
          if (!itemWay(base, needs.find((x) => x.base === base))) {
            const src = onMarketItem(base) ? null : seriesSource(quest, quests);
            if (src) {
              out.feeds.add(src.id);
              via.set(quest.id, src);
              continue;
            }
            why = 'no way to get ' + G.itemName(r.itemId) + ' (no job, recipe or affordable offer)';
          }
          continue;
        }
        if (r.solved) continue;
        if (r.kind === 'job') {
          const j = C.jobs.byId[r.jobId];
          // v2.1.4: an item in the bag that adds enough labor points for it ("+50 labor points towards ...") opens it:
          // not blocked (maybeJobBoost uses the item).
          if (!j || (!j.doable && !boostFor(j, Math.max(1, 1 - (Number(j.lp) || 0))))) why = 'not enough labor points for ' + (j ? j.name : 'its job');
          continue;
        }
        if (r.kind === 'wear') {
          if (G.bagItem(r.itemId) || jobSources(baseId(r.itemId)).length) continue;
          const w = state.wanted && state.wanted[baseId(r.itemId)];
          if (w && !wantedPlan(w).home) why = 'no affordable ' + G.itemName(r.itemId) + ' to wear';
          continue;
        }
        const info = r.info || '';
        const go = goName(info);
        if (go) {
          if (!(findPlace(go, r) || (r.js === 'task-finish-walk' && quest.employerAt))) why = 'nobody knows where ' + go + ' is (Status tab → Places: pick it once)';
          continue;
        }
        const lvl = info.match(/^Reached level (\d+)/i);
        if (lvl) {
          if (Number(lvl[1]) > G.level() + 2) why = 'needs level ' + lvl[1];
          continue;
        }
        if (/^(skill points distributed|window:|jobs? (finished|done|completed))/i.test(info)) continue;
        if (/^(defeat|lose against)\s/i.test(info)) {
          if (!questFightsOn()) why = 'a quest fight (quest fights are off)';
          continue;
        }
        if (/duel/i.test(info) && !/player/i.test(info)) {
          if (noDuels()) why = 'needs duels';
          continue;
        }
        if (/sword master|field ?cook training|master field cook/i.test(info)) continue; // far trips
        const self = info.match(/^Resolve:\s*(.+)$/i);
        if (self) {
          const t = strip(self[1]).toLowerCase();
          if (t === quest.title.toLowerCase() || C.quests.list.some((x) => x.id !== quest.id && x.title.toLowerCase() === t) || resolveSpot(strip(self[1]))) continue;
          why = 'needs "' + strip(self[1]) + '" first, given somewhere unknown';
          continue;
        }
        if (/^slept\b/i.test(info)) continue; // v2.4.0: the next sleep does it (a full one: wakeTarget)
        why = 'needs you: ' + info;
      }
      if (why) out.set(quest.id, why);
    }
    // v2.1.4: two quests pointing at each other (live: Letter -> "The coats", Buffalo skin -> "Grandma"): neither is
    // the source; both wait.
    for (const [id, src] of via) {
      const back = via.get(src.id);
      if (back && back.id === id && !out.has(id)) {
        out.set(id, 'no way to get its item (no job, recipe or offer; "' + src.title + '" needs one from this quest too)');
        out.feeds.delete(id);
      }
    }
    // A quest waiting for a same-series quest that can't be finished either waits too (one level is enough).
    for (const [id, src] of via) {
      if (!out.has(id) && out.has(src.id)) out.set(id, 'waits for "' + src.title + '" (same series), which cannot be finished now');
    }
    return out;
  }
  // v2.5.1: marks the quest planning (a quest job that needs its own clothes and has to wait keeps the queue short)
  function planQuests(q, from) {
    const was = C.inQuests;
    C.inQuests = true;
    try {
      return planQuests0(q, from);
    } finally {
      C.inQuests = was;
    }
  }
  function planQuests0(q, from) {
    const res = { plan: null, pending: false, farmable: false };
    if (!C.quests || !C.jobs) return res;
    const s = S();
    const mode = s.questDuration;
    const quests = orderedQuests();
    const cands = [];
    const missing = missingByQuest(quests);
    const minsPerEnergy = 600 / Math.max(1, G.maxEnergy() || 150);
    // True when doing this stop gives a quest the last thing it is missing.
    const closesQuest = (keys) => quests.some((quest) => {
      const m = missing.get(quest.id);
      return !!m && m.length > 0 && m.every((k) => keys.indexOf(k) >= 0);
    });
    // What a stop is worth (the internal priority): for every quest it moves forward, more the closer that quest
    // is to done (share of its steps already done) and 3× when it brings the quest's last missing steps.
    // "Turkey 0/1" in a quest whose other steps are done is worth a lot; one item of a fresh quest little.
    // v2.1.3: quests that can't be finished now count blockedQuestValue (set once the item list is known, below).
    let blocked = new Map();
    const bv = Math.max(0, Math.min(1, Number(s.blockedQuestValue) >= 0 ? Number(s.blockedQuestValue) : 0.15));
    const questValue = (keys) => {
      let v = 0;
      for (const quest of quests) {
        const m = missing.get(quest.id);
        if (!m || !m.length) continue;
        const c = m.filter((k) => keys.indexOf(k) >= 0).length;
        if (!c) continue;
        const total = Math.max(m.length, quest.reqs.length || 1);
        const p = (total - m.length) / total;
        v += (1 + 2 * p) * (c / m.length) * (c === m.length ? 3 : 1) * (blocked.has(quest.id) ? bv : 1) * (blocked.feeds && blocked.feeds.has(quest.id) ? 1.5 : 1);
      }
      return v;
    };
    // v2.1.4: does a stop help at least one quest that can be finished?
    // (Stops for a quest to accept in person, a look-ahead step or a crafted quest item help no quest in the log yet:
    // those stay.)
    const aliveFor = (keys) => {
      let helps = false;
      for (const quest of quests) {
        const m = missing.get(quest.id);
        if (!m || !m.some((k) => keys.indexOf(k) >= 0)) continue;
        helps = true;
        if (!blocked.has(quest.id)) return true;
      }
      return !helps;
    };
    const mark = (keys) => ({ closes: closesQuest(keys), keys, value: questValue(keys), alive: aliveFor(keys) });

    // 1. Turn in finished quests: map givers by walking to them, saloon quests in a town (home first).
    quests.forEach((quest, rank) => {
      if (!quest.finishable || state.excludedQuests[quest.id]) return;
      if (!s.autoFinishQuests) return logOnce('ready' + quest.id, 'Quest ready to turn in: "' + quest.title + '"' + (quest.employerName ? ' at ' + quest.employerName : ''), 'good');
      if (!canTakeReward(quest)) return logOnce('ready' + quest.id, 'Quest "' + quest.title + '" is done, but you have to pick the reward yourself (or tick "pick the first reward").', 'good');
      if (now() - (state.finishTried[quest.id] || 0) < 30 * 60000) return;
      const at = quest.employerAt;
      if (!at) {
        // Saloon quest: in a town with nothing queued -> turn it in now; otherwise walk to a town first.
        if (inTown() && !q.length) {
          if (!res.plan) res.plan = { kind: 'finish', quest, why: 'turn in "' + quest.title + '"' };
          return;
        }
        const town = turnInTown(from);
        if (!town || typeof TaskWalk === 'undefined') {
          if (!res.plan && !q.length) res.plan = { kind: 'finish', quest, why: 'turn in "' + quest.title + '"' };
          return;
        }
        const travel = from ? wayTime(from, town) : NaN;
        cands.push({ kind: 'town', quest, townId: town.id, x: town.x, y: town.y, travel, finishSecs: isFinite(travel) ? travel : 0, rank, closes: true, value: 10, why: 'turn in "' + quest.title + '" in ' + town.name + ' (saloon)' });
        return;
      }
      const here = G.position();
      if (!q.length && here && here.x === at.x && here.y === at.y) {
        if (!res.plan) res.plan = { kind: 'finish', quest, why: 'turn in "' + quest.title + '" (you are at ' + (quest.employerName || 'the giver') + ')' };
        return;
      }
      if (typeof TaskWalk === 'undefined') return;
      const travel = from ? wayTime(from, at) : NaN;
      cands.push({ kind: 'giver', quest, employer: quest.employer, x: at.x, y: at.y, travel, finishSecs: isFinite(travel) ? travel : 0, rank, closes: true, value: 10, why: 'turn in "' + quest.title + '" at ' + (quest.employerName || 'the quest giver') });
    });
    if (res.plan) return res;

    // Forget run counters for steps / items that are done.
    if (!state.reqRuns || typeof state.reqRuns !== 'object') state.reqRuns = {};
    if (!state.unknownTries || typeof state.unknownTries !== 'object') state.unknownTries = {};
    const openSteps = new Set();
    quests.forEach((quest) => quest.reqs.forEach((r) => r.kind === 'job' && !r.solved && openSteps.add(quest.id + ':' + r.jobId)));
    Object.keys(state.reqRuns).forEach((k) => openSteps.has(k) || delete state.reqRuns[k]);

    // Timed quest steps ("Guarding the fort (11 minutes / 30 minutes)"): the run length they will use. Runs for
    // items at the same job use it too, so they count towards the step (10 min runs, not 15 s ones).
    const forceDur = new Map();
    quests.forEach((quest) => {
      if (state.excludedQuests[quest.id]) return;
      for (const r of quest.reqs) {
        if (r.kind !== 'job' || r.solved || parseStep(r.info).kind !== 'time') continue;
        const j = C.jobs.byId[r.jobId];
        if (!j || !j.doable || isBlacklisted(j.id)) continue;
        // Planned from the quest log alone (runs already queued not subtracted): until the log shows the step done,
        // every run at that job keeps the step's length.
        const sp = stepPlan(j, r, [], mode, minsPerEnergy);
        if (sp && sp.left > 0 && sp.d) forceDur.set(j.id, sp.d.duration);
      }
    });

    // 2. Items, summed over all quests.
    const needs = itemNeeds(q, quests);
    Object.keys(state.unknownTries).forEach((b) => needs.some((e) => String(e.base) === b) || delete state.unknownTries[b]);
    const known = itemCandidates(needs, mode, forceDur);
    blocked = questBlockMap(quests, needs, known);
    res.blocked = blocked;
    C.lastBlocked = blocked; // the Quests tab shows why
    if (!C.quiet) for (const [id, why] of blocked) {
      const quest = quests.find((x) => x.id === id);
      if (quest) logOnce('blockedq' + id + ':' + why, 'Quest "' + quest.title + '" can\'t be finished now (' + why + '): its other steps wait, the energy goes to quests that can be finished.');
    }
    const farmable = new Set();
    for (const e of needs) {
      const mine = known.filter((c) => c.covers.indexOf(e) >= 0);
      if (mine.length || e.left <= 1e-9) {
        res.farmable = true;
        farmable.add(e.base);
        if (e.left <= 1e-9) {
          res.pending = true; // the queued jobs should bring enough
          continue;
        }
        const best = Math.max.apply(null, mine.map((c) => c.score));
        mine.forEach((c) => {
          if (c.score >= best * 0.9 - 1e-9) c.efficient = true;
        });
        continue;
      }
      let fb = fallbackJobs(e.base, mode);
      if (!fb.length && eventItem(e.base)) {
        logOnce('nosrc' + e.base, e.name + ' (for ' + e.quests.map((x) => '"' + x.title + '"').join(', ') + ') is an event item: it only comes from the event itself, not from jobs or the market. That quest waits for you.', 'warn');
        continue;
      }
      // v2.1.3: no job lists it, but a quest of the same series is open: it comes from there (that quest goes first),
      // no guessing at jobs ("Letter from Grandma": Waupee / "The coats", not Serving in the army).
      const fromQuest = !fb.length && !onMarketItem(e.base) && e.quests.some((x) => !blocked.has(x.id)) ? e.quests.map((x) => seriesSource(x, quests)).find(Boolean) : null;
      if (fromQuest) {
        logOnce('nosrc' + e.base, 'No job drops ' + e.name + ' (for ' + e.quests.map((x) => '"' + x.title + '"').join(', ') + '): it most likely comes from "' + fromQuest.title + '" (same series), so that quest goes first.');
        continue;
      }
      if (!fb.length) {
        fb = siblingJobs(e, mode);
        if (fb.length) logOnce('sibling' + e.base, 'No drop table lists ' + e.name + ': trying the quest\'s own job ' + fb.map((f) => f.job.name).join(' / ') + ' (quest items often drop only from it), one run at a time.');
      }
      if (!fb.length) {
        logOnce('nosrc' + e.base, 'No job you can do drops ' + e.name + ' (needed for ' + e.quests.map((x) => '"' + x.title + '"').join(', ') + '). Get it another way (shop, market, crafting).', 'warn');
        continue;
      }
      res.farmable = true;
      farmable.add(e.base);
      if (e.unknownRuns > 0 || fb.some((f) => q.some((t) => tJobId(t) === f.job.id))) {
        res.pending = true; // drop rate unknown: one run at a time (yours or the bot's), then look at the bag again
        continue;
      }
      // A guessed source that never drops it must not loop forever: 12 tries, then wait 6 hours.
      const tries = state.unknownTries[e.base];
      if (tries && tries.n >= 12) {
        if (now() - tries.last < 6 * 3600000) {
          logOnce('giveup' + e.base, 'Tried ' + fb.map((f) => f.job.name).join(' / ') + ' ' + tries.n + ' times without getting ' + e.name + '. Leaving it for 6 hours (it may come from somewhere else).', 'warn');
          continue;
        }
        delete state.unknownTries[e.base];
      }
      for (const f of fb) {
        const c = jobCand(f.job, f.d, from);
        if (c) cands.push(Object.assign(c, { fbBase: e.base, rank: e.rank, runs: Math.ceil(e.left), energyNeed: Math.ceil(e.left) * f.d.cost, finishSecs: (isFinite(c.travel) ? c.travel : 0) + Math.ceil(e.left) * f.d.duration, ...mark(['i' + e.base, 'j' + f.job.id]), why: 'quests need ' + e.name + ' ' + e.have + '/' + e.total + ' → ' + f.job.name + ' ' + fmtDur(f.d.duration) + ' (drop rate unknown)' }));
      }
    }
    for (const k of known) {
      if (!k.efficient) continue;
      const c = jobCand(k.job, k.d, from);
      if (!c) continue;
      const names = k.covers.map((e) => e.name + ' ' + e.have + '/' + e.total);
      // Expected runs until the covered items are all in (items still needed ÷ drop chance per run), and what
      // those runs cost in time and energy: a 12 % drop needing 5 is ~42 runs, a 30 % drop needing 3 is ~10.
      const runs = Math.max.apply(
        null,
        k.covers.map((e) => {
          const it = k.d.items.find((x) => x.base === e.base);
          return Math.min(500, Math.ceil(e.left / Math.max(0.01, it ? it.expected : 0.01)));
        })
      );
      cands.push(
        Object.assign(c, {
          runs,
          energyNeed: runs * k.d.cost,
          finishSecs: (isFinite(c.travel) ? c.travel : 0) + runs * k.d.duration,
          rank: Math.min.apply(null, k.covers.map((e) => e.rank)),
          ...mark(k.covers.map((e) => 'i' + e.base).concat(['j' + k.job.id])), // the run also counts for "do job X"
          why: 'quests need ' + names.join(' + ') + ' → ' + k.job.name + ' ' + fmtDur(k.d.duration) + ' (~' + k.value.toFixed(2) + ' per run)',
        })
      );
    }

    // Quests you can only accept in person: go once their items are in the bag (or no job can get them), so the
    // quest is accepted and turned in on the same visit.
    if (s.acquireQuests && typeof TaskWalk !== 'undefined') {
      for (const v of Object.values(state.visits || {})) {
        if (!v || !v.x || !v.y) continue;
        if (now() - (v.at || 0) > 48 * 3600000) {
          delete state.visits[v.key];
          continue;
        }
        if (now() - (state.finishTried['visit' + v.key] || 0) < 30 * 60000) continue;
        const items = [];
        v.quests.forEach((vq) => (vq.reqs || []).forEach((r) => r.kind === 'item' && items.push(r)));
        const totals = {};
        items.forEach((r) => bump(totals, baseId(r.itemId), r.count || 1));
        const missingItems = Object.keys(totals).filter((b) => G.bagCount(Number(b)) < totals[b]);
        if (missingItems.some((b) => farmable.has(Number(b)))) {
          res.farmable = true;
          continue; // still gathering them
        }
        const travel = from ? wayTime(from, v) : NaN;
        const titles = v.quests.map((x) => '"' + x.title + '"').join(', ');
        cands.push({
          kind: 'visit',
          quest: { id: 'visit' + v.key, title: titles },
          employer: v.key,
          placeName: v.name,
          x: v.x,
          y: v.y,
          travel,
          finishSecs: isFinite(travel) ? travel : 0,
          rank: quests.length,
          closes: !missingItems.length,
          value: missingItems.length ? 1 : 4,
          why: 'accept ' + titles + ' at ' + v.name + (items.length && !missingItems.length ? ' (and turn it in: you have what it needs)' : ''),
        });
      }
    }

    // 3. "Do job X (30 minutes)" requirements, and what only you can do.
    quests.forEach((quest, rank) => {
      if (state.excludedQuests[quest.id]) return;
      for (const r of quest.reqs) {
        if (r.solved || r.kind === 'item') continue;
        const label = 'quest "' + quest.title + '": ' + r.info;
        if (r.kind !== 'job') {
          // "Go to <person>": walk there when one of your quests says where that person is.
          const go = r.info.match(/^Go to (.+)$/i);
          const place = go && typeof TaskWalk !== 'undefined' ? findPlace(go[1], r) : null;
          // A "be there" step (the game unticks it when you leave, like "Go to Tecumseh"): go once the rest of the
          // quest is done. Before, it walked to Tecumseh and back several times while "Reached level 25" was open.
          if (r.js === 'task-finish-walk' && (place || quest.employerAt) && quest.reqs.some((x) => x !== r && !x.solved)) {
            const rest = quest.reqs.filter((x) => x !== r && !x.solved).map((x) => x.info);
            logOnce('walklater' + quest.id + ':' + rest.join('|'), 'Quest "' + quest.title + '": ' + r.info + ' waits until ' + rest.join(', ') + ' is done (you have to be there at the end).');
            continue;
          }
          if (place) {
            res.farmable = true;
            if (now() - (state.finishTried['goto' + quest.id] || 0) < 30 * 60000) continue; // went there recently
            const travel = from ? wayTime(from, place) : NaN;
            cands.push({ kind: 'goto', quest, employer: place.key || walkKey(place.loc || '', place.name), loc: place.loc || '', placeName: place.name, x: place.x, y: place.y, travel, finishSecs: isFinite(travel) ? travel : 0, rank, ...mark(['o' + r.info]), why: label + ' → walk to ' + place.name + (place.loose ? ' (where ' + place.name + ' is: same name, so the same place I guess)' : place.byYou ? ' (the spot you picked)' : place.learned ? ' (learned when you were there)' : '') });
            continue;
          }
          // "Resolve: <this very quest>" or a walk step, with the quest's giver on the map: go there and open it.
          const self = r.info.match(/^Resolve:\s*(.+)$/i);
          const own = self && strip(self[1]).toLowerCase() === quest.title.toLowerCase();
          if ((own || r.js === 'task-finish-walk') && quest.employerAt && quest.employer && typeof TaskWalk !== 'undefined') {
            res.farmable = true;
            if (now() - (state.finishTried['goto' + quest.id] || 0) < 30 * 60000) continue;
            const at = quest.employerAt;
            const here = G.position();
            if (here && here.x === at.x && here.y === at.y) continue; // already there (the arrival visit handles it)
            const travel = from ? wayTime(from, at) : NaN;
            cands.push({ kind: 'goto', quest, employer: quest.employer, placeName: quest.employerName || 'the quest giver', x: at.x, y: at.y, travel, finishSecs: isFinite(travel) ? travel : 0, rank, ...mark(['o' + r.info]), why: label + ' → walk to ' + (quest.employerName || 'the quest giver') });
            continue;
          }
          // Steps that solve themselves are not "yours": a level the XP grind reaches, skill points the bot spends,
          // a window it opens, or another quest of yours that is being worked on.
          const lvl = r.info.match(/^Reached level (\d+)/i);
          if (lvl) {
            logOnce('manual' + quest.id + ':' + r.info, 'Quest "' + quest.title + '" waits for level ' + lvl[1] + ' (you are ' + G.level() + '): the XP grind gets there.');
            continue;
          }
          if ((/^Skill points distributed/i.test(r.info) && s.autoSkills) || /^Window:/i.test(r.info)) continue;
          // Clothes a quest wants: put on once in the bag (wearQuestItems); until then the home market / shops look for them.
          if (r.kind === 'wear') {
            if (s.wearQuestItems && G.bagItem(r.itemId)) continue;
            if (s.marketBuyQuest) {
              logOnce('manual' + quest.id + ':' + r.info, 'Quest "' + quest.title + '": ' + r.info + ': looking for it in the home-town shops and market (up to $' + s.marketBuyMax + '); it is put on as soon as it is in the bag.');
              continue;
            }
          }
          const farHit = /sword master/i.test(r.info) ? 'sword' : /field ?cook training|master field cook/i.test(r.info) ? 'mfc' : '';
          if (farHit) {
            const g = farGoals().find((x) => x.id === farHit);
            logOnce('manual' + quest.id + ':' + r.info, 'Quest "' + quest.title + '": ' + (farHit === 'sword' ? 'the sword master' : 'the Master Field Cook') + ' is a far trip. It runs ' + (farTripsAnyTime() ? 'once the quest work nearby is done' : 'when you are away or at night') + (g && g.key ? ' (' + locLabel(g.key) + ')' : ': pick the spot on the Status tab (Far trips)') + '.');
            continue;
          }
          const other = self && C.quests.list.find((x) => x.id !== quest.id && x.title.toLowerCase() === strip(self[1]).toLowerCase());
          if (other) {
            logOnce('manual' + quest.id + ':' + r.info, 'Quest "' + quest.title + '" finishes once "' + other.title + '" is done.');
            continue;
          }
          // v1.9.5: "Resolve: Discipline 1 (Pinkerton Agency)": a quest you don't have yet, given somewhere on the map.
          // The quest locations the bot asked (every 6 h) say who offers it: walk there (far trips too, after the work
          // nearby), accept it on arrival, and its own steps follow.
          if (self) {
            const target = strip(self[1]);
            const spot = resolveSpot(target);
            if (spot && typeof TaskWalk !== 'undefined') {
              res.farmable = true;
              if (now() - (state.finishTried['goto' + quest.id] || 0) < 30 * 60000) continue;
              const here = G.position();
              if (here && here.x === spot.x && here.y === spot.y) continue; // there: the arrival visit accepts it
              const travel = from ? wayTime(from, spot) : NaN;
              cands.push({ kind: 'goto', quest, employer: spot.key, placeName: spot.name, x: spot.x, y: spot.y, travel, finishSecs: isFinite(travel) ? travel : 0, rank, ...mark(['o' + r.info]), why: label + ' → walk to ' + spot.name + ' (it gives "' + target + '")' + (isFinite(travel) && travel > 3600 ? ', ' + fmtDur(Math.round(travel)) + ' away' : '') });
              continue;
            }
            const qlNow = (C.map && C.map.questLocs) || {};
            const all = Object.keys(qlNow).length;
            const asked = Object.keys(state.locInfo || {}).filter((k) => !all || k in qlNow).length; // v2.1.3: was "18 of 15"
            logOnce('resolvewhere' + quest.id + ':' + asked, 'Quest "' + quest.title + '" needs "' + target + '" done first, and none of the ' + asked + (all ? ' of ' + all : '') + ' quest locations I asked offers it yet' + (S().pickupQuests ? ' (asked again every 6 hours)' : ' (switch on "Pick up map quests")') + '. If you know where it is: Quests tab → Plan a trip there.', 'warn');
            continue;
          }
          // v2.0.0: "Jobs finished: 13/25" counts every job the bot finishes.
          if (/^jobs? (finished|done|completed)\b/i.test(r.info)) {
            logOnce('autojobs' + quest.id, 'Quest "' + quest.title + '": "' + r.info.replace(/:.*$/, '') + '" counts every job the bot finishes: nothing to do by hand.');
            continue;
          }
          // v2.0.0: "Defeat Henchman" / "Lose against Billy the blind eagle": the bot fights them (saloon duel list).
          const fight = r.info.match(/^(defeat|lose against)\s+(.+?)\.?$/i);
          if (fight && questFightsOn()) {
            logOnce('fight' + quest.id + ':' + fight[2], 'Quest "' + quest.title + '": ' + r.info + ': the bot fights ' + strip(fight[2]) + ' from the saloon\'s duel list (HP ' + Math.max(50, Number(s.duelMinHpPct) || 80) + '%+).');
            continue;
          }
          logOnce('manual' + quest.id + ':' + r.info, 'Do this one yourself: ' + label + (go ? ' (none of your quests says where that is)' : ''), 'warn');
          continue;
        }
        const j = C.jobs.byId[r.jobId];
        if (!j || !j.doable) {
          logOnce('nojob' + quest.id + ':' + r.jobId, "You can't do the job for " + label + ' yet (not enough labor points).', 'warn');
          continue;
        }
        res.farmable = true;
        if (isBlacklisted(j.id)) continue; // skipped for now (too dangerous at low HP, or kept failing)
        // Every run needed is queued now (the runs already queued count): "(0/4)" = 4 runs, "(11 minutes / 30
        // minutes)" = two 10 min runs. Runs that drop needed items pick their length for those items.
        const kc = known.find((k) => k.job.id === j.id);
        const sp = stepPlan(j, r, q, mode, minsPerEnergy, kc && kc.d);
        if (!sp || !sp.d) {
          if (sp && sp.left <= 0) res.pending = true; // the queued runs finish it; the quest log is read again after
          continue;
        }
        const d = sp.d;
        // A step that doesn't move: the quest log shows the same progress after all the runs it should have
        // taken (+1). Then it is left for 6 hours instead of being repeated forever.
        const reqKey = quest.id + ':' + j.id;
        let rec = state.reqRuns[reqKey];
        if (!rec || typeof rec !== 'object' || rec.p !== sp.step.done) rec = state.reqRuns[reqKey] = { p: sp.step.done, n: 0, stuckAt: 0 };
        const expected = sp.step.kind === 'time' ? Math.ceil((sp.step.total - sp.step.done) / Math.max(1, d.duration)) : sp.step.total - sp.step.done;
        if (rec.n > expected && !sp.pend.runs) {
          if (!rec.stuckAt) rec.stuckAt = now();
          if (now() - rec.stuckAt < 6 * 3600000) {
            logOnce('reqstuck' + reqKey, label + ': still not done after ' + rec.n + ' runs of ' + j.name + '. The quest log does not count them, so it is left for 6 hours.', 'warn');
            continue;
          }
          rec.n = 0;
          rec.stuckAt = 0;
        }
        const c = jobCand(j, d, from);
        if (!c) continue;
        // Items other quest steps still need that this run drops (e.g. "Picking cotton" + "Bale of cotton 0/1").
        const alsoDrops = needs.filter((e) => e.left > 1e-9 && d.items.some((x) => x.base === e.base && x.expected > 0));
        const leftText = sp.step.kind === 'time' ? fmtDur(sp.left) + ' left' : sp.left + ' run' + (sp.left > 1 ? 's' : '') + ' left';
        cands.push(
          Object.assign(c, {
            reqKey,
            rank,
            runs: sp.runs,
            energyNeed: sp.energy,
            finishSecs: (isFinite(c.travel) ? c.travel : 0) + sp.wall,
            ...mark(['j' + j.id].concat(alsoDrops.map((e) => 'i' + e.base))),
            why: label + ' → ' + j.name + ' ' + fmtDur(c.duration) + ' (' + leftText + ')' + (alsoDrops.length ? ' (also drops ' + alsoDrops.map((e) => e.name).join(', ') + ')' : ''),
          })
        );
      }
    });

    // v2.1.4: stops that only help quests which can't be finished now make way: crafting materials, then the XP grind
    // run instead (you: "work on crafting etc once all quests are done").
    if (cands.length && (s.xpBackup || s.craftWhenIdle)) {
      const live = cands.filter((c) => c.alive !== false);
      if (live.length < cands.length) {
        res.blockedOnly = cands.length - live.length;
        cands.length = 0;
        live.forEach((c) => cands.push(c));
      }
    }
    // 4. Pick the next stop. Default: stops that finish a quest first, least effort first; then the nearest other
    // stop. Effort = walk + run time + the time it takes to sleep back the energy those runs cost (hotel sleep
    // gives back ~10 % of your max energy an hour), so drop chances and energy count, not just distance.
    // Re-planned after every task, so the route follows where you end up. "My order": your quest order first.
    if (cands.length) {
      const effort = (c) => (c.finishSecs || 0) / 60 + (c.energyNeed || 0) * minsPerEnergy;
      cands.forEach((c) => (c.effort = effort(c)));
      const t = (c) => (isFinite(c.travel) ? c.travel : 1e9);
      const closing = (a, b) => (b.closes ? 1 : 0) - (a.closes ? 1 : 0);
      const easiest = (a, b) => (a.closes && b.closes ? a.effort - b.effort : 0);
      // "My order": quests you put in the list go first, in your order; the rest follow by least effort.
      const order = Array.isArray(state.questOrder) ? state.questOrder : [];
      const nListed = quests.filter((x) => order.indexOf(x.id) >= 0).length;
      const listed = (c) => (c.rank < nListed ? c.rank : 1e6);
      // Nearby stops first: a long trip waits until the work close to where you are is done.
      const nearSecs = (Number(s.nearWalkMin) || 0) * 60;
      const away = farLeft() / 1000;
      const far = (c) => (nearSecs > 0 && isFinite(c.travel) && c.travel > nearSecs && !(away > 0 && c.travel <= away) ? 1 : 0);
      // Priority = what the stop is worth (questValue: quests near done first, 3× when it closes one) per minute of
      // effort (walk + runs + sleeping back the energy). Staying where you are (no walk) gets a bonus, so the bot
      // keeps farming the spot it is at instead of hopping; a far walk counts twice, so nearby work goes first
      // unless a far stop finishes a quest that is worth it.
      // v1.9.2 quest area: standing at a quest giver (the bot or you walked there), the stops around it go first and
      // nothing farther (no walk home for a saloon turn-in) until the area has no work left. Then it moves on.
      const area = state.questArea;
      if (area && s.questArea && now() - (area.at || 0) < 24 * 3600000) {
        const areaSecs = Math.max(5, Number(s.questAreaMin) || 30) * 60;
        const inside = (c) => {
          if (!(c.x && c.y)) return false;
          const t = wayTime(area, c);
          return isFinite(t) && t <= areaSecs;
        };
        const local = cands.filter(inside);
        if (local.length) {
          const out = cands.length - local.length;
          if (out) logOnce('area' + area.name, 'Staying around ' + area.name + ' until the quest work there is done (' + out + ' farther stop' + (out > 1 ? 's wait' : ' waits') + ').');
          cands.length = 0;
          local.forEach((c) => cands.push(c));
        } else if (res.pending) {
          cands.length = 0; // queued work in the area is still running: wait for it before going anywhere else
          return res;
        } else if (!C.quiet) {
          log('Nothing more to do for quests around ' + area.name + ': moving on to the farther quests.', 'good');
          state.questArea = null;
        }
      } else if (area && !C.quiet) state.questArea = null;
      const fromHere = (c) => isFinite(c.travel) && c.travel <= 60;
      cands.forEach((c) => {
        const walkExtra = far(c) ? (isFinite(c.travel) ? c.travel / 60 : 1e6) : 0;
        c.value = c.value || (c.closes ? 3 : 1);
        c.score = (c.value * (fromHere(c) ? 1.25 : 1)) / (3 + c.effort + walkExtra);
      });
      const byScore = (a, b) => b.score - a.score || closing(a, b) || easiest(a, b) || t(a) - t(b) || a.rank - b.rank;
      cands.sort(s.questOrderMode === 'list' ? (a, b) => listed(a) - listed(b) || byScore(a, b) : byScore);
      res.plan = cands[0];
      res.cands = cands;
      if (res.plan.closes && res.plan.kind === 'job') {
        res.plan.why += ' · finishes a quest' + (res.plan.runs > 1 ? ' (~' + res.plan.runs + ' runs, ~' + res.plan.energyNeed + ' energy)' : '');
      }
    } else if (state.questArea && !res.pending && !C.quiet) {
      // v1.9.5: no quest work anywhere: the area is done too (it used to stay and hold the walk home to bank).
      log('Nothing more to do for quests around ' + state.questArea.name + '.', 'good');
      state.questArea = null;
    }
    return res;
  }

  // Standing in a town right now (home town, or any town on the map)? Saloon quests are turned in there.
  function inTown() {
    const p = G.position();
    if (!p) return false;
    if (G.inHomeTown()) return true;
    const towns = (C.map && C.map.towns) || {};
    for (const k in towns) {
      const t = towns[k];
      if (t && Number(t.x) === p.x && Number(t.y) === p.y) return true;
    }
    return false;
  }
  // Where to go to turn in a saloon quest: your home town, else the nearest town.
  function turnInTown(from) {
    const h = G.homeTown();
    if (h) return h;
    let best = null;
    const towns = (C.map && C.map.towns) || {};
    for (const k in towns) {
      const t = towns[k];
      if (!t || !Number(t.x) || !from) continue;
      const d = Math.hypot(Number(t.x) - from.x, Number(t.y) - from.y);
      if (!best || d < best.d) best = { id: Number(t.town_id || k), x: Number(t.x), y: Number(t.y), name: strip(t.name) || 'town', d };
    }
    return best;
  }
  // v1.9.5: where the quest named in a "Resolve: X" step is given: a minimap quest location that offers it (asked by
  // identifyLocations), or a quest giver you have to visit. Titles match with or without the "(Chain)" part.
  function resolveSpot(title) {
    const norm = (t) => strip(t || '').toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim();
    const full = strip(title || '').toLowerCase();
    const want = norm(title);
    if (!want) return null;
    const hit = (t) => {
      const a = strip(t || '').toLowerCase();
      return a === full || norm(a) === want;
    };
    for (const k of Object.keys(state.locInfo || {})) {
      const li = state.locInfo[k];
      if (li && li.x && li.y && (li.quests || []).some(hit)) return { key: li.ekey || k, x: li.x, y: li.y, name: li.name || locLabel(k) };
    }
    for (const v of Object.values(state.visits || {})) {
      if (v && v.x && v.y && (v.quests || []).some((x) => hit(x.title))) return { key: v.key, x: v.x, y: v.y, name: v.name };
    }
    return null;
  }
  // ---- v2.1.3: places "Go to X" steps ask for (Waupee's Indian village, Ghost town, Junction). Known from: the step's
  // own link (the game's jsInfo: a giver key, a map location number or coordinates), the moment such a step ticks
  // (you or the bot walked there: where you stand is the place, remembered for good), or your pick on the Status tab
  // (a minimap quest location: press Map to see which one it is).
  const goName = (info) => {
    const m = String(info || '').match(/^Go to (.+?)\s*$/i);
    return m ? strip(m[1]) : '';
  };
  // The minimap quest location at (or next to) a point: its number, or ''.
  function locAt(p) {
    const ql = (C.map && C.map.questLocs) || {};
    for (const k of Object.keys(ql)) {
      const pt = Array.isArray(ql[k]) && Array.isArray(ql[k][0]) ? ql[k][0] : null;
      if (pt && nearPos({ x: Number(pt[0]), y: Number(pt[1]) }, p)) return k;
    }
    return '';
  }
  function learnPlaces(prev, cur) {
    if (!prev || !cur || !Array.isArray(prev.list)) return;
    const p = G.position();
    if (!p) return;
    for (const q of cur.list) {
      const old = prev.list.find((x) => x.id === q.id);
      if (!old) continue;
      for (const r of q.reqs) {
        const name = goName(r.info);
        if (!name || !r.solved) continue;
        const o = old.reqs.find((x) => x.info === r.info);
        if (!o || o.solved) continue;
        const key = name.toLowerCase();
        const had = state.places[key];
        if (had && had.byYou && had.x === p.x && had.y === p.y) continue;
        const loc = locAt(p);
        state.places[key] = { key: r.walkId || placeGiver(name) || (had && had.key) || (loc ? walkKey(loc, name) : ''), loc, x: p.x, y: p.y, name, learned: now() };
        log('Learned where ' + name + ' is (' + p.x + ',' + p.y + '): "' + r.info + '" ticked here. From now on the bot walks there by itself.', 'good');
      }
    }
  }
  // The step's own link: coordinates, a giver of one of your quests, a place seen before, or a minimap location number.
  function placeFromStep(name, req) {
    if (!req) return null;
    if (req.walkAt) return { key: req.walkId || placeGiver(name) || '', loc: locAt(req.walkAt), x: req.walkAt.x, y: req.walkAt.y, name, fromStep: true };
    const id = req.walkId;
    if (!id) return null;
    const q = C.quests && C.quests.list.find((x) => x.employer === id && x.employerAt);
    if (q) return { key: id, x: q.employerAt.x, y: q.employerAt.y, name };
    const pl = Object.values(state.places || {}).find((x) => x && x.key === id && x.x && x.y);
    if (pl) return Object.assign({}, pl, { name });
    const ql = (C.map && C.map.questLocs) || {};
    const pt = Array.isArray(ql[id]) && Array.isArray(ql[id][0]) ? ql[id][0] : null;
    if (pt) return { key: walkKey(id, name), loc: id, x: Number(pt[0]), y: Number(pt[1]), name, fromStep: true };
    return null;
  }
  // "Go to X" steps of your open quests whose place isn't known yet: [{name, quests: [titles], js}].
  function unknownPlaces() {
    const out = new Map();
    for (const q of (C.quests && C.quests.list) || []) {
      if (state.excludedQuests[q.id] || (q.repeatable && !S().workRepeatable)) continue;
      for (const r of q.reqs) {
        const name = goName(r.info);
        if (!name || r.solved || r.js === 'task-finish-walk' && q.employerAt) continue;
        if (findPlace(name, r)) continue;
        const e = out.get(name.toLowerCase()) || { name, quests: [], js: r.jsRaw || '' };
        e.quests.push(q.title);
        out.set(name.toLowerCase(), e);
      }
    }
    return Array.from(out.values());
  }
  // Your pick on the Status tab: this minimap quest location is that place.
  function setPlace(name, locKey) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return false;
    if (!state.places || typeof state.places !== 'object') state.places = {};
    if (!locKey) {
      delete state.places[key];
      log('Forgot where ' + name + ' is.');
      return true;
    }
    const ql = (C.map && C.map.questLocs) || {};
    const pt = Array.isArray(ql[locKey]) && Array.isArray(ql[locKey][0]) ? ql[locKey][0] : null;
    if (!pt) return false;
    state.places[key] = { key: walkKey(locKey, name), loc: String(locKey), x: Number(pt[0]), y: Number(pt[1]), name, byYou: now() };
    log(name + ': set to ' + locLabel(locKey) + ' (' + pt[0] + ',' + pt[1] + '). The bot walks there for the quests that ask for it (after the work nearby).', 'good');
    return true;
  }
  // A person named in "Go to <name>": a quest giver seen in your quests. v2.1.3: req = the step (its own link).
  function findPlace(name, req) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    if (state.places && state.places[key]) return state.places[key];
    const q = C.quests && C.quests.list.find((x) => x.employerAt && x.employerName.toLowerCase() === key);
    if (q) return { key: q.employer, x: q.employerAt.x, y: q.employerAt.y, name: q.employerName };
    const v = Object.values(state.visits || {}).find((x) => x && (x.name.toLowerCase() === key || x.key === key));
    if (v) return { key: v.key, x: v.x, y: v.y, name: v.name };
    // v2.0.5: a minimap quest location by the name it gave (identifyLocations asks each one): "Go to Old fort".
    const locs = Object.keys(state.locInfo || {}).map((k) => Object.assign({ key: k }, state.locInfo[k])).filter((li) => li && li.x && li.y && li.name);
    const li = locs.find((x) => strip(x.name).toLowerCase() === key);
    if (li) return { key: li.ekey || li.key, loc: li.key, x: li.x, y: li.y, name: strip(li.name) };
    const st = placeFromStep(name, req);
    if (st) return st;
    // Loose match on a distinctive word: "Waupee's grandfather" / "Waupee's Indian village" -> the giver Waupee
    // (same village). Words like "Indian", "village" or "grandfather" alone never match.
    const words = (t) => String(t || '').toLowerCase().replace(/'s\b/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && PLACE_STOP.indexOf(w) < 0);
    const want = words(key);
    if (!want.length) return null;
    const known = Object.values(state.places || {}).concat(Object.values(state.visits || {}).filter(Boolean).map((x) => ({ key: x.key, x: x.x, y: x.y, name: x.name })), locs.map((x) => ({ key: x.ekey || x.key, x: x.x, y: x.y, name: strip(x.name) })));
    const hit = known.find((pl) => pl && pl.x && words(pl.name).some((w) => want.indexOf(w) >= 0));
    return hit ? Object.assign({ loose: true }, hit) : null;
  }
  const canTakeReward = (quest) => quest.rewardOptions === 0 || S().pickFirstReward;

  // Walks somewhere for a quest: to a map quest giver or a town to turn a quest in, or to a person for a
  // "Go to X" requirement. What happens on arrival is in step() (state.giverTrip).
  async function walkFor(p) {
    if (S().dryRun) {
      logOnce('dry', '[dry run] would walk: ' + p.why);
      return 'dry';
    }
    // v2.1.3: a place on the minimap (Waupee's Indian village and the like): the trip walk, which goes round a walk
    // the game drops (via the job next to it) and turns in / accepts on arrival.
    if (p.kind === 'goto' && p.loc && !state.trip) {
      state.finishTried['goto' + p.quest.id] = now();
      state.trip = { key: String(p.loc), ekey: String(p.employer || walkKey(p.loc, p.placeName)), x: p.x, y: p.y, name: p.placeName || locLabel(p.loc), when: 'now', bank: false, phase: 'go', walks: 0, at: now(), forQuest: p.quest.id };
      log('Trip to ' + state.trip.name + ' for quest "' + p.quest.title + '" (' + (isFinite(p.travel) ? fmtDur(Math.round(p.travel)) : 'far') + ' away).', 'good');
      return true;
    }
    let ok;
    try {
      ok = await queueTask(p.kind === 'town' ? new TaskWalk(p.townId, 'town') : new TaskWalk(p.employer, 'questgiver', p.x, p.y));
    } catch (e) {
      ok = false;
    }
    const tryKey = (p.kind === 'goto' ? 'goto' : '') + p.quest.id;
    if (ok) state.wayTrip = null;
    if (!ok) {
      state.finishTried[tryKey] = now();
      log('Could not walk (' + p.why + '). Do it yourself.', 'warn');
      return false;
    }
    state.giverTrip = { id: p.quest.id, tryKey, x: p.x, y: p.y, at: now(), secs: isFinite(p.travel) ? Math.round(p.travel) : 0, kind: p.kind === 'goto' || p.kind === 'visit' ? p.kind : 'finish', employer: p.employer || '', name: p.placeName || '' };
    state.lastProgress = now();
    log('Walking: ' + p.why + '.');
    return true;
  }

  // Standing at a quest giver (you walked there, or the bot did): everything there in one go, in this order:
  //   1. turn in every finished quest of that giver,
  //   2. accept the quests it offers (the next part of the chain, or a quest you had to come here for),
  //   3. turn in any new quest you already have everything for,
  // then one page reload. Crafting and the next work follow on the next check.
  async function atGiver(g, deferReload) {
    if (!state.atGiverDone || typeof state.atGiverDone !== 'object') state.atGiverDone = {};
    state.atGiverDone[g.key] = now();
    if (g.tryKey) state.finishTried[g.tryKey] = now();
    const s = S();
    const name = g.name || 'the quest giver';
    if (s.dryRun) {
      logOnce('dry', '[dry run] at ' + name + ': would turn in finished quests and accept new ones');
      return false;
    }
    log('At ' + name + '.', 'good');
    // v1.9.2: this is now the quest area: the work around it goes first, then the farther quests.
    if (s.questArea && g.x && g.y) {
      const old = state.questArea;
      if (!old || old.x !== g.x || old.y !== g.y) log('Quest area: ' + name + '. Doing the quests around here first (within ' + (Number(s.questAreaMin) || 30) + ' min), then the farther ones.');
      state.questArea = { x: g.x, y: g.y, name, at: now() };
    }
    let changed = 0;
    const mine = (x) => x.employer === g.key || (x.employerAt && x.employerAt.x === g.x && x.employerAt.y === g.y);
    const handedIn = new Set();
    const turnIn = async () => {
      for (const quest of ((C.quests && C.quests.list) || []).filter((x) => x.finishable && mine(x) && !handedIn.has(x.id) && !state.excludedQuests[x.id] && canTakeReward(x))) {
        handedIn.add(quest.id);
        if (await finishQuest(quest, true)) changed++;
      }
    };
    if (s.autoFinishQuests) await turnIn();
    let got = 0;
    let failed = 0;
    if (s.acceptFollowUps || s.acquireQuests || g.visit) {
      let r = null;
      if (!(state.badEmployers || {})[g.key]) {
        try {
          r = await ajax('call', 'quest_employer', '', { employer: g.key, x: g.x, y: g.y });
        } catch (e) {
          r = null; /* the walk itself may be what counts */
        }
        // v2.1.2: an id the game doesn't know as a giver is never asked again
        if (isUnknownEmployer(r)) (state.badEmployers || (state.badEmployers = {}))[g.key] = now();
      }
      let room = C.quests ? (Number(C.quests.capacity) || 30) - C.quests.list.length + changed : 30;
      const fullSkip = []; // v2.5.0: offered here, but the quest log is full
      for (const raw of (r && !r.error && r.employer && r.employer.open) || []) {
        if (raw.accepted || raw.acceptable === false) continue;
        if (room <= 0) {
          fullSkip.push(strip(raw.title));
          continue;
        }
        if (!s.acquireRepeatable && /repeatable/i.test(strip(raw.groupTitle || '')) && !g.visit) continue;
        const title = strip(raw.title);
        let a2;
        try {
          a2 = await ajax('call', 'quest', 'accept_quest', { quest_id: Number(raw.id) });
        } catch (e) {
          a2 = { error: true, msg: e.message };
        }
        if (a2.error) {
          failed++;
          log('Could not accept "' + title + '": ' + errText(a2), 'warn');
          continue;
        }
        got++;
        room--;
        noteAccepted(title, name);
        log('Accepted new quest "' + title + '" from ' + name + '.', 'good');
      }
      if (fullSkip.length) log(fullSkip.length + ' quest' + (fullSkip.length > 1 ? 's' : '') + ' offered at ' + name + ' not taken: your quest log is full (' + ((C.quests && C.quests.list.length) || '?') + '/' + ((C.quests && C.quests.capacity) || 30) + '): ' + fullSkip.slice(0, 5).map((x) => '"' + x + '"').join(', ') + '. Drop quests that can\'t be finished (Quests tab → Drop) to make room.', 'warn');
    }
    if (state.visits && state.visits[g.key]) {
      delete state.visits[g.key];
      if (failed && !got) (state.visitFails || (state.visitFails = {}))[g.key] = now(); // wrong spot: not again today
    }
    if (C.quests) C.quests.at = 0; // re-read: "Go to" steps are ticked, new quests show up
    // A quest of this giver that wasn't done before you got here ("Go to Tecumseh" ticks only on arrival): read the
    // quest log again and turn it in right away.
    const waiting = C.quests && C.quests.list.some((x) => mine(x) && !x.finishable && !handedIn.has(x.id) && !state.excludedQuests[x.id]);
    if ((got || waiting) && s.autoFinishQuests) {
      try {
        await loadQuests(true);
      } catch (e) {
        /* read again on the next step */
      }
      await turnIn();
    }
    if ((changed || got) && !deferReload) reloadPage('refresh the quest log and bag after visiting ' + name);
    return changed + got > 0;
  }

  // v2.5.0: a job a quest needs that looks locked (labor points short in what you wear): put on your best clothes for it
  // and read the job list again. Opens: the bot does it in those clothes. Still short: the skill points go towards it,
  // and it is tried again in 12 hours.
  async function tryGearUnlock(q) {
    const s = S();
    if (!s.gearUnlockTry || !s.autoEquip || s.dryRun || (q && q.length) || !C.jobs) return false;
    if (now() - (C.gearTryAt || 0) < 10 * 60000) return false;
    if (!state.gearTried || typeof state.gearTried !== 'object') state.gearTried = {};
    const cand = blockedJobs().find((b) => /quest "|for "/.test(b.why) && now() - (Number(state.gearTried[b.job.id]) || 0) > 12 * 3600000);
    if (!cand) return false;
    C.gearTryAt = now();
    state.gearTried[cand.job.id] = now();
    const before = Number(cand.job.lp) || 0;
    // v2.5.1: what you wear now goes back on afterwards, and the job list is read again in it. Live, the list read in
    // the test clothes made other jobs look doable; the bot queued them in other clothes and the game dropped them one
    // after another (Free slaves, Mine saltpeter, Marriage swindler, Work as a marshal).
    const worn = G.wearNow();
    const was = { dressed: state.dressed, job: state.dressedJob };
    await dressFor(cand.job.id);
    let j = null;
    try {
      await loadJobs(true);
      j = C.jobs.byId[cand.job.id];
    } catch (e) {
      j = null;
    }
    const opened = !!(j && j.doable && !j.gearOnly);
    const lpNow = j ? Number(j.lp) || 0 : before;
    if (opened) (state.gearOpens || (state.gearOpens = {}))[cand.job.id] = now();
    const back = await wearBack(worn);
    state.dressed = !!was.dressed || !back;
    state.dressedJob = was.job;
    try {
      await loadJobs(true);
    } catch (e) {
      /* read again on the next step */
    }
    if (opened) log(cand.job.name + ' opens in your best clothes for it (it was ' + Math.max(1, 1 - Math.round(before)) + ' labor points short in what you wore): the bot does it in those clothes, put on right before it starts (' + cand.why + ').', 'good');
    else logOnce('geartry' + cand.job.id, cand.job.name + ' stays locked even in your best clothes for it (' + Math.max(1, 1 - Math.round(lpNow)) + ' labor points short): new skill points go towards it (' + cand.why + ').');
    save();
    return true;
  }
  // v2.5.0: drops a quest (Quests tab → Drop, your choice): it leaves the quest log, one slot free for new quests.
  async function dropQuest(id) {
    const qq = C.quests && C.quests.list.find((x) => x.id === Number(id));
    let r;
    try {
      r = await ajax('call', 'quest', 'cancel_quest', { quest_id: Number(id) });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (!r || r.error) {
      log('Could not drop "' + (qq ? qq.title : id) + '": ' + errText(r), 'warn');
      return false;
    }
    log('Dropped the quest "' + (qq ? qq.title : id) + '" (your choice): one quest log slot free.', 'good');
    delete state.excludedQuests[id];
    if (C.quests) C.quests.at = 0;
    try {
      await loadQuests(true);
    } catch (e) {
      /* read again on the next check */
    }
    save();
    return true;
  }

  // "Go to X" / a quest to accept in person: the bot walked there.
  async function visitGiver(gt) {
    return atGiver({ key: gt.employer, x: gt.x, y: gt.y, name: gt.name, visit: gt.kind === 'visit', tryKey: gt.tryKey || (gt.kind === 'visit' ? gt.id : 'goto' + gt.id) });
  }

  // Quest givers standing exactly where you are now: the one you walked to, givers of your quests, givers seen
  // before, quests to accept in person. Several can share a spot (an Indian village).
  function giversHere() {
    const p = G.position();
    if (!p) return [];
    const same = (o) => !!o && Number(o.x) === p.x && Number(o.y) === p.y;
    const out = [];
    const add = (key, name, visit) => {
      if (key && !out.some((x) => x.key === key)) out.push({ key: String(key), x: p.x, y: p.y, name: name || String(key), visit: !!visit });
    };
    const gw = state.giverWalk;
    if (gw && same(gw) && now() - gw.at < 12 * 3600000) add(gw.key, gw.name);
    for (const v of Object.values(state.visits || {})) if (v && same(v)) add(v.key, v.name, true);
    if (C.quests) for (const qq of C.quests.list) if (qq.employerAt && same(qq.employerAt)) add(qq.employer, qq.employerName);
    for (const pl of Object.values(state.places || {})) if (pl && same(pl)) add(pl.key, pl.name);
    const ql = (C.map && C.map.questLocs) || {};
    for (const k of Object.keys(ql)) {
      const pts = Array.isArray(ql[k]) ? ql[k] : [];
      if (!pts.some((pt) => Array.isArray(pt) && Number(pt[0]) === p.x && Number(pt[1]) === p.y)) continue;
      if (!/^\d+$/.test(k)) add(k, k);
      else {
        // v2.5.0: a minimap spot known by its number: its giver's key from the place's name (tw-db), when known
        const li = (state.locInfo || {})[k] || {};
        const ek = walkKey(k, li.name || '');
        if (ek && ek !== k) add(ek, strip(li.name || ek));
      }
    }
    return out;
  }

  // You (or the bot) arrived at quest givers and the queue is empty: turn in, accept, then carry on.
  async function arriveHere(q) {
    if (q.length || !C.quests) return false;
    const t = state.trip;
    const p = G.position();
    if (t && t.phase === 'go' && p && p.x === t.x && p.y === t.y) {
      log('Trip: arrived at ' + t.name + '.', 'good');
      if (S().questArea) state.questArea = { x: t.x, y: t.y, name: t.name, at: now() }; // v1.9.2: work this area first
      endTrip();
    }
    const list = giversHere().filter((g) => now() - ((state.atGiverDone || {})[g.key] || 0) > 20 * 60000);
    if (!list.length) return false;
    let changed = false;
    for (const g of list) changed = (await atGiver(g, true)) || changed;
    if (changed) reloadPage('refresh the quest log and bag after visiting ' + list.map((g) => g.name).join(' and '));
    return changed;
  }

  function planXp(obj, q, from) {
    const metric = obj.metric || 'xp';
    const mode = obj.duration || 'auto';
    const value = (d) => (metric === 'money' ? d.money : metric === 'both' ? d.xp + d.money : d.xp);
    const cands = [];
    for (const j of Object.values(C.jobs.byId)) {
      if (!j.doable || isBlacklisted(j.id)) continue;
      const read = motFactor(j.motivation);
      const ratio = read > 0 ? motFactor(estMot(j)) / read : 0;
      if (ratio <= 0) continue;
      let best = null;
      for (const d of dursFor(j, mode)) {
        if (!(d.cost > 0)) continue;
        const score = (value(d) * ratio) / d.cost;
        if (!best || score > best.score) best = { job: j, d, score };
      }
      if (best && best.score > 0) cands.push(best);
    }
    cands.sort((a, b) => b.score - a.score);
    const maxMin = obj.maxMin != null ? Number(obj.maxMin) || 0 : S().maxTravelMin;
    const maxSecs = maxMin * 60;
    const usable = [];
    for (const c of cands.slice(0, 40)) {
      const spot = nearestSpot(c.job, from);
      if (!spot) continue;
      if (maxSecs > 0 && isFinite(spot.secs) && spot.secs > maxSecs) continue;
      c.spot = spot;
      usable.push(c);
      if (usable.length >= 12) break;
    }
    if (!usable.length) return { kind: 'idle', why: 'XP grind: no doable job within ' + maxMin + ' min of travel' };
    let pick = usable[0];
    // Stay on the job we are already doing unless another is clearly better (saves walking).
    const lastJob = q.length ? tJobId(q[q.length - 1]) : state.lastXpJob;
    const cur = usable.find((c) => c.job.id === lastJob);
    if (cur && pick !== cur && pick.score < cur.score * (1 + S().switchBetterPct / 100)) pick = cur;
    return {
      kind: 'job',
      jobId: pick.job.id,
      x: pick.spot.x,
      y: pick.spot.y,
      duration: pick.d.duration,
      durKey: pick.d.key,
      cost: pick.d.cost,
      travel: pick.spot.secs,
      xp: true,
      perEnergy: pick.score,
      metric,
      why: (metric === 'money' ? 'money' : metric === 'both' ? 'XP + money' : 'XP') + ' grind → ' + pick.job.name + ' ' + fmtDur(pick.d.duration) + ' (' + pick.score.toFixed(1) + ' per energy)',
    };
  }

  function objState(obj) {
    if (!state.objState[obj.id]) state.objState[obj.id] = { startedAt: now(), runs: 0 };
    return state.objState[obj.id];
  }

  function describe(obj) {
    const dur = obj.duration && obj.duration !== 'auto' ? ', ' + DUR_LABEL[obj.duration] : '';
    switch (obj.type) {
      case 'quests':
        return 'Quest items (until nothing is left to farm' + dur + ')';
      case 'xp': {
        const what = obj.metric === 'money' ? 'Money grind' : obj.metric === 'both' ? 'XP + money grind' : 'XP grind';
        const stop = obj.stop === 'hours' ? 'for ' + obj.hours + ' h' : obj.stop === 'level' ? 'until level ' + obj.level : 'forever';
        return what + ' ' + stop + dur;
      }
      case 'job': {
        const stop =
          obj.stop === 'runs' ? obj.runs + ' runs' : obj.stop === 'hours' ? 'for ' + obj.hours + ' h' : obj.stop === 'motivation' ? 'until motivation < ' + obj.motivation + '%' : 'forever';
        return G.jobName(obj.jobId) + ' ' + stop + dur;
      }
      case 'item':
        return 'Farm ' + G.itemName(obj.itemId) + ' until ' + obj.count + ' in bag' + dur;
      case 'sleep':
        return 'Sleep until energy ≥ ' + obj.wakePct + '%';
      case 'wait':
        return 'Wait ' + obj.minutes + ' min';
      default:
        return obj.type;
    }
  }

  // Returns a reason string when the objective is finished.
  function isDone(obj, st) {
    const hours = (h) => now() - st.startedAt >= Number(h) * 3600000;
    switch (obj.type) {
      case 'xp':
        if (obj.stop === 'hours' && hours(obj.hours)) return obj.hours + ' h passed';
        if (obj.stop === 'level' && G.level() >= Number(obj.level)) return 'level ' + G.level() + ' reached';
        return null;
      case 'job': {
        if (obj.stop === 'runs' && st.runs >= Number(obj.runs)) return st.runs + ' runs queued';
        if (obj.stop === 'hours' && hours(obj.hours)) return obj.hours + ' h passed';
        const j = C.jobs && C.jobs.byId[obj.jobId];
        if (obj.stop === 'motivation' && j && estMot(j) * 100 < Number(obj.motivation)) return 'motivation fell to ' + Math.round(estMot(j) * 100) + '%';
        return null;
      }
      case 'item': {
        const have = G.bagCount(obj.itemId);
        return have >= Number(obj.count) ? have + ' in the bag' : null;
      }
      case 'sleep':
        return st.queued ? 'sleep queued' : null;
      case 'wait':
        return hours(Number(obj.minutes) / 60) ? 'waited ' + obj.minutes + ' min' : null;
      default:
        return null;
    }
  }

  function planObjective(obj, st, q, from) {
    switch (obj.type) {
      case 'quests': {
        const r = planQuests(q, from);
        if (r.plan) return r.plan;
        if (r.pending) return { kind: 'idle', why: 'waiting for queued quest jobs to finish' };
        return { kind: 'skip', why: 'no quest items or jobs left that a job can get' };
      }
      case 'xp':
        // XP grind with materials: crafting materials and your stock list come from jobs that also give good XP.
        return planMaterials(q, from) || withBuild(q, from, planXp(obj, q, from));
      case 'job': {
        const j = C.jobs.byId[obj.jobId];
        if (!j) return { kind: 'skip', why: 'unknown job ' + obj.jobId };
        if (!j.doable) return { kind: 'skip', why: "you can't do " + j.name + ' yet (labor points)' };
        if (isBlacklisted(j.id)) return { kind: 'idle', why: C.gearAhead && needsOwnGear(j.id) && !((state.blacklist[j.id] || 0) > now()) ? j.name + ' goes in right behind the running task, in its own clothes' : j.name + ' failed a few times; retrying later' };
        const spot = nearestSpot(j, from);
        if (!spot) return { kind: 'skip', why: 'no map location for ' + j.name };
        const d = pickDur(j, obj.duration, 'long');
        return { kind: 'job', jobId: j.id, x: spot.x, y: spot.y, duration: d.duration, durKey: d.key, cost: d.cost, travel: spot.secs, why: describe(obj) + ' (run ' + (st.runs + 1) + ')' };
      }
      case 'item': {
        const need = Number(obj.count) - G.bagCount(obj.itemId);
        const p = planForItem(obj.itemId, need, q, from, obj.duration || 'auto', 'farm ' + G.itemName(obj.itemId) + ' (' + G.bagCount(obj.itemId) + '/' + obj.count + ')');
        if (p.kind === 'nosource') return { kind: 'skip', why: 'no job you can do drops ' + G.itemName(obj.itemId) };
        if (p.kind === 'pending') return { kind: 'idle', why: 'waiting for queued jobs to bring ' + G.itemName(obj.itemId) };
        return p;
      }
      case 'sleep':
        return { kind: 'sleep', wakeE: Number(obj.wakePct) || 100, why: describe(obj), objective: obj };
      case 'wait':
        return { kind: 'idle', why: 'waiting (' + describe(obj) + ')' };
      default:
        return { kind: 'skip', why: 'unknown objective type' };
    }
  }

  // Picks the next thing to queue. Mutates the chain position (use preview() to look without changing it).
  // Before a long walk, a job on the way goes first (quest items, materials, XP).
  function planNext(q) {
    C.gearAhead = !!S().autoEquip && waitingAhead(q); // v2.5.1
    C.gearSkip = 0;
    try {
      const from = queueEndPos(q);
      if (!from) return { kind: 'idle', why: 'waiting for the character position' };
      const p = planNextStop(q, from);
      return wayStop(q, from, p) || p;
    } finally {
      C.gearAhead = false;
      if (!C.quiet) C.gearHold = C.gearSkip ? { id: C.gearSkip, at: now() } : null;
    }
  }
  // Farm tab: XP or money farming (for a set time, then back to quests). Quests wait, except finished ones nearby.
  // v2.0.4: the helper character stays on quests when its helper script says so (the owner's word): quest work and
  // long walks first, the XP grind as the backup while quests wait. Live, its Farm tab was switched to XP farm and
  // back many times a day (by clicks), so quests and far trips kept stopping.
  const helperKeepsQuests = () => {
    try {
      return isHelperChar() && !!(window.TWH && typeof window.TWH.questsOnly === 'function' && window.TWH.questsOnly());
    } catch (e) {
      return false;
    }
  };
  function farmMode() {
    const s = S();
    if (helperKeepsQuests()) {
      if (s.farmMode !== 'quests') {
        s.farmMode = 'quests';
        state.farmUntil = 0;
      }
      return 'quests';
    }
    if (s.farmMode !== 'xp' && s.farmMode !== 'money') return 'quests';
    if (state.farmUntil && now() >= state.farmUntil) {
      s.farmMode = 'quests';
      state.farmUntil = 0;
      log('Farm time is over: back to quests.', 'good');
      save();
      return 'quests';
    }
    return s.farmMode;
  }
  function planFarm(q, from, fm) {
    const s = S();
    if (s.farmTurnIns && C.quests && C.jobs) {
      const r = planQuests(q, from);
      if (r.plan && r.plan.kind === 'finish' && !(r.plan.travel > 30 * 60)) return r.plan;
    }
    const p = planXp({ metric: fm === 'money' ? 'money' : 'xp', duration: s.farmDuration || 'auto', maxMin: Number(s.farmMaxWalkMin) || 30 }, q, from);
    if (p.why) p.why = (fm === 'money' ? 'Money farm' : 'XP farm') + ': ' + p.why.replace(/^(XP|money) grind → /, '');
    return fm === 'xp' ? withBuild(q, from, p) : p;
  }
  // The best jobs for you from here, by XP and money per energy (Farm tab).
  function topJobs(from, metric, n) {
    if (!C.jobs) return [];
    const mode = S().farmDuration || 'auto';
    const out = [];
    for (const j of Object.values(C.jobs.byId)) {
      if (!j.doable || isBlacklisted(j.id)) continue;
      const read = motFactor(j.motivation);
      const ratio = read > 0 ? motFactor(estMot(j)) / read : 0;
      if (ratio <= 0) continue;
      let best = null;
      for (const d of dursFor(j, mode)) {
        if (!(d.cost > 0)) continue;
        const xp = (d.xp * ratio) / d.cost;
        const money = (d.money * ratio) / d.cost;
        const sc = metric === 'money' ? money : xp;
        if (!best || sc > best.sc) best = { job: j, d, xp, money, sc };
      }
      if (best && best.sc > 0) out.push(best);
    }
    out.sort((a, b) => b.sc - a.sc);
    const res = [];
    for (const c of out) {
      const spot = from ? nearestSpot(c.job, from) : null;
      c.walk = spot ? spot.secs : NaN;
      res.push(c);
      if (res.length >= n) break;
    }
    return res;
  }
  // ---- v2.1.5: level profiles. One script for everyone, with defaults that fit where you are: under level 40 the
  // levels come first (XP grind when quests wait, NPC duels only, small buying limits); from 40 on there are more
  // quests, crafting matters and duels pay (crafting when quests wait, player duels and bounties at "balanced",
  // a duel energy share, larger limits). A new install picks by level; "auto" moves to 40+ once at level 40.
  // Settings -> Main switches -> Profile shows and changes it (it only touches the settings listed here).
  const PROFILES = {
    starter: { label: 'under level 40', set: { duelRisk: 'safe', duelNpc: true, duelPlayers: false, bountyHunt: false, duelEnergyPct: 25, craftWhenIdle: false, xpBackup: true, marketBuyMax: 300, marketDayMax: 1000, workRepeatable: false, acquireRepeatable: false } },
    veteran: { label: 'level 40 and up', set: { duelRisk: 'balanced', duelNpc: true, duelPlayers: true, bountyHunt: true, duelEnergyPct: 33, craftWhenIdle: true, xpBackup: true, marketBuyMax: 1000, marketDayMax: 2500, workRepeatable: false, acquireRepeatable: false } },
  };
  function applyProfile(kind, why) {
    const p = PROFILES[kind];
    if (!p) return false;
    Object.assign(S(), p.set);
    state.profile = kind;
    state.fresh = false;
    log('Profile "' + p.label + '"' + (why ? ' (' + why + ')' : '') + ': ' + Object.keys(p.set).map((k) => k + ' ' + p.set[k]).join(', ') + '. Change it in Settings → Main switches → Profile.', 'good');
    save();
    return true;
  }
  function profileTick() {
    const lv = G.level();
    if (!lv) return;
    const want = S().levelProfile;
    if (state.fresh && !state.profile) {
      const kind = want === 'starter' || want === 'veteran' ? want : lv >= 40 ? 'veteran' : 'starter';
      applyProfile(kind, 'new install, level ' + lv);
      return;
    }
    if (want === 'auto' && state.profile === 'starter' && lv >= 40) applyProfile('veteran', 'you reached level 40');
  }
  function planNextStop(q, from) {
    const pin = pinnedJob(q, from); // telegram edition: the "work" command
    if (pin) return pin;
    const fm = farmMode();
    if (fm !== 'quests') return planFarm(q, from, fm);
    if (S().questPriority) {
      const r = planQuests(q, from);
      if (r.plan) return mixCrafting(q, from, r.plan);
    }
    const guardMax = state.chain.length * 2 + 2;
    let wraps = 0;
    for (let guard = 0; guard < guardMax; guard++) {
      if (!state.chain.length) return { kind: 'stop', why: 'the chain is empty' };
      if (state.idx >= state.chain.length) {
        if (!state.loop) return { kind: 'stop', why: 'the chain is finished' };
        state.idx = 0;
        if (wraps++ >= 1) break; // a whole round with nothing to do: wait (no round after round every few seconds)
        state.objState = {};
        if (state.chainRan) log('Chain finished: starting again from the top.');
        state.chainRan = false;
      }
      const obj = state.chain[state.idx];
      const st = objState(obj);
      const done = isDone(obj, st);
      if (done) {
        log('Done: ' + describe(obj) + ' (' + done + ').', 'good');
        state.idx++;
        continue;
      }
      const p = planObjective(obj, st, q, from);
      if (p.kind === 'skip') {
        logOnce('chainskip' + state.idx, 'Skipping: ' + describe(obj) + ': ' + p.why + '.', 'warn');
        state.idx++;
        continue;
      }
      p.objective = obj;
      state.chainRan = true;
      return p;
    }
    // v1.9.5: quests all waiting (far trips, things only you can do) and no XP grind in your chain: the XP grind
    // runs as the backup instead of idling for hours.
    if (S().xpBackup && C.jobs) {
      // v2.1.4: crafting first: materials for the recipes that still raise your profession skill, then the XP grind.
      const m = S().craftWhenIdle && S().autoCraft ? planMaterials(q, from, true) : null;
      if (m) {
        m.why = 'quests all waiting, crafting: ' + m.why;
        return m;
      }
      const p = withBuild(q, from, planXp({ metric: 'xp', duration: S().farmDuration || 'auto' }, q, from));
      if (p && p.kind !== 'idle' && p.kind !== 'skip') {
        if (p.why) p.why = 'backup (nothing in the chain can run): ' + p.why;
        return p;
      }
    }
    return { kind: 'idle', why: 'nothing in the chain can run right now' };
  }

  // ---------------------------------------------------------------- actions
  function failJob(jobId, why) {
    const n = (state.fails[jobId] || 0) + 1;
    state.fails[jobId] = n;
    log('Could not queue ' + G.jobName(jobId) + ': ' + why, 'error');
    if (n >= 3) {
      state.blacklist[jobId] = now() + 30 * 60000;
      state.fails[jobId] = 0;
      log(G.jobName(jobId) + ' failed 3 times: skipping it for 30 minutes.', 'warn');
    }
  }

  // The game refused one more task while the queue was long: that is its limit right now (8 with your automation
  // bonus, for example). Remembered, so the bot fills exactly that many and doesn't count it as a failed job.
  function learnCap(n) {
    state.queueCap = { n, auto: G.automation(), at: now() };
    log('The game takes ' + n + ' tasks in the queue right now: filling ' + n + ' from now on.', 'good');
  }
  const capRefusal = () => {
    const len = G.queue().length;
    if (len >= 4 && len < G.queueLimit()) {
      learnCap(len);
      return true;
    }
    return false;
  };

  // ---- which tasks are the bot's own
  // The bot only ever appends one task at a time to the END of the queue, so the last task after the queue grows
  // is the one it added. It is remembered by queue id (kept across page reloads), with a type/job/duration/place
  // signature as a fallback when the game gives no id. Everything else in the queue is treated as YOURS.
  // A signature is only trusted when it names a job or a place; a blank one could match one of YOUR tasks.
  function taskSig(t) {
    const p = tPos(t) || {};
    const jobId = tJobId(t);
    if (!jobId && !(p.x && p.y)) return null;
    return [tType(t), jobId, tDuration(t), p.x || 0, p.y || 0].join('|');
  }
  function isOwnTask(t) {
    if (!t) return false;
    if (t.__twaf) return true;
    const qid = tQueueId(t);
    if (qid) return state.own.some((o) => o.q === qid);
    const s = taskSig(t);
    return !!s && state.own.some((o) => !o.q && o.s === s);
  }
  const userTasks = (q) => q.filter((t) => !isOwnTask(t));
  function pruneOwn(q) {
    // Tasks still carrying the in-page marker: make sure their (now known) queue id is saved for after a reload.
    for (const t of q) {
      const qid = tQueueId(t);
      if (!t || !t.__twaf || !qid || state.own.some((o) => o.q === qid)) continue;
      const s = taskSig(t);
      const rec = state.own.find((o) => !o.q && o.s === s);
      if (rec) rec.q = qid;
      else state.own.push({ q: qid, s, at: now() });
    }
    const ids = new Set(q.map(tQueueId).filter(Boolean));
    if (Array.isArray(state.matQ)) state.matQ = state.matQ.filter((id) => ids.has(id));
    const sigs = new Set(q.map(taskSig).filter(Boolean));
    state.own = state.own.filter((o) => (o.q ? ids.has(o.q) : !!o.s && sigs.has(o.s) && now() - o.at < 48 * 3600000)).slice(-40);
  }

  // Appends one task to the end of the queue with the game's own TaskQueue.add, waits for it to show up,
  // and records it as the bot's own. This is the only way the bot adds anything to your queue.
  async function queueTask(task, jobHint) {
    const before = G.queue().length;
    // v2.0.3: an empty queue starts the task at once: its clothes first. v2.5.1: also right behind the running task
    // (the game reads the clothes when a task starts, so the running one keeps its own; the labor points are checked
    // now, in these).
    const head0 = G.queue()[0];
    if (!before || (before === 1 && taskStarted(head0) && !/duel/.test(tType(head0)))) {
      try {
        await dressForTask(task, jobHint);
      } catch (e) {
        /* clothes are a bonus: the task goes in anyway */
      }
    }
    TaskQueue.add(task);
    const ok = await waitFor(() => G.queue().length > before, S().addTimeoutSec * 1000);
    if (!ok) return false;
    let q = G.queue();
    let added = q[q.length - 1];
    // v2.1.3: the game can show a task and drop it a moment later (its reply refuses it). Live 2026-12-10: the bot
    // "queued" the same two jobs every 6 s for a minute and counted them as runs ("still not done after 4 runs",
    // "tried 12 times"). Now it waits a moment and checks the task is still there before counting it.
    const waitMs = Math.max(0, Number(S().dropCheckMs) || 0);
    if (waitMs) {
      const sig = taskSig(added);
      const head = q[0];
      const same = (a, b) => a === b || (!!tQueueId(a) && tQueueId(a) === tQueueId(b));
      const count = (arr) => arr.filter((t) => t === added || (sig && taskSig(t) === sig)).length;
      const n1 = count(q);
      await new Promise((r) => setTimeout(r, waitMs));
      const q2 = G.queue();
      const headLeft = q.length > 1 && !q2.some((t) => same(t, head)); // the running task ended meanwhile
      const err = C.taskErr && now() - C.taskErr.at < waitMs + 8000 ? C.taskErr.msg : '';
      const gone = !q2.some((t) => same(t, added)) && count(q2) < n1;
      // Gone while the task ahead of it is still there (it never started), or the game said why.
      if (gone && (!headLeft || err || (head && sig && taskSig(head) !== sig))) {
        C.lastDrop = { at: now(), msg: err, len: q2.length };
        return false;
      }
      q = q2.length ? q2 : q;
      if (q2.some((t) => same(t, added))) added = q2.find((t) => same(t, added));
    }
    try {
      added.__twaf = true;
    } catch (e) {
      /* frozen object: the id/signature below still identify it */
    }
    state.own.push({ q: tQueueId(added), s: taskSig(added), at: now() });
    // v2.0.3: the next task's clothes on now, while the running one goes on.
    try {
      await dressForQueue(q);
    } catch (e) {
      /* next check */
    }
    // The id may arrive a moment later; fill it in on the next check.
    setTimeout(() => {
      const rec = state.own[state.own.length - 1];
      if (rec && !rec.q && added && tQueueId(added)) rec.q = tQueueId(added);
    }, 3000);
    return true;
  }

  // A job's danger (0–100) at one spot, from the same request the game's job window makes. Cached.
  async function jobDanger(p) {
    const key = p.jobId + ':' + p.x + ':' + p.y;
    if (key in C.danger) return C.danger[key];
    let d = null;
    try {
      const r = await ajax('mode', 'job', 'job', { jobId: p.jobId, x: p.x, y: p.y });
      if (!r.error && r.danger != null && isFinite(Number(r.danger))) d = Number(r.danger);
    } catch (e) {
      d = null;
    }
    C.danger[key] = d;
    return d;
  }

  async function addJob(p) {
    if (S().dryRun) {
      logOnce('dry', '[dry run] would queue: ' + p.why + ' at ' + p.x + ',' + p.y + ' (' + p.cost + ' energy' + (isFinite(p.travel) ? ', ' + fmtDur(Math.round(p.travel)) + ' walk' : '') + ')');
      return 'dry';
    }
    // Low HP: don't risk getting knocked out. Dangerous jobs wait (20 min) and the planner picks a safer one.
    if (pct(G.health(), G.maxHealth()) < S().safeHpPct) {
      const danger = await jobDanger(p);
      if (danger != null && danger > S().maxDangerLowHp) {
        state.blacklist[p.jobId] = now() + 20 * 60000;
        log('Skipping ' + G.jobName(p.jobId) + ' for now: danger ' + Math.round(danger) + '% while HP is low (' + G.health() + '/' + G.maxHealth() + '). Doing safer jobs first.', 'warn');
        return false;
      }
    }
    const ahead = waitingAhead(G.queue()); // v2.5.1: queued behind a task that has not started (checked in its clothes)
    let ok;
    try {
      ok = await queueTask(new TaskJob(p.jobId, p.x, p.y, p.duration), p.jobId);
    } catch (e) {
      failJob(p.jobId, String(e && e.message));
      return false;
    }
    if (!ok) {
      // v2.1.3: shown, then dropped by the game a moment later: not a run. The queue limit (it says so), else that
      // job waits 30 minutes (labor points, energy, a place it won't go): the planner picks something else.
      const dr = C.lastDrop && now() - C.lastDrop.at < 15000 ? C.lastDrop : null;
      if (dr) {
        C.lastDrop = null;
        if (/queue|slot|full|maximum|too many|limit/i.test(dr.msg) && dr.len >= 1 && dr.len < G.queueLimit()) {
          learnCap(dr.len);
          return false;
        }
        // v2.5.1: dropped while queued behind a waiting task, so checked in that task's clothes: from now on it goes in
        // only right behind the running task, in its own clothes. Dropped in its own clothes: it can't be done now.
        if (ahead && S().autoEquip && !(dr.msg && !/labor|skill|point/i.test(dr.msg))) {
          (state.gearFirst || (state.gearFirst = {}))[p.jobId] = now();
          state.blacklist[p.jobId] = now() + 60000;
          logOnce('gearfirst' + p.jobId, 'The game dropped ' + G.jobName(p.jobId) + ' when it was queued behind another task (checked in that task\'s clothes): from now on it goes in only right behind the running task, with its own clothes on.', 'warn');
          return false;
        }
        const dj = C.jobs && C.jobs.byId[p.jobId];
        if (dj && (dj.gearOnly || (state.gearFirst || {})[p.jobId])) {
          dj.doable = false; // until the job list is read again
          if (state.gearOpens) delete state.gearOpens[p.jobId];
          if (state.gearFirst) delete state.gearFirst[p.jobId];
        }
        state.blacklist[p.jobId] = now() + 30 * 60000;
        logOnce('dropped' + p.jobId + ':' + dr.msg, 'The game dropped ' + G.jobName(p.jobId) + ' right after it was queued' + (dr.msg ? ' (it said: "' + dr.msg + '")' : ' (no reason given)') + ': not counted as a run, and that job waits 30 minutes.', 'warn');
        return false;
      }
      if (capRefusal()) return false;
      failJob(p.jobId, 'the game did not add it (energy, labor points, or the queue is full?)');
      return false;
    }
    state.fails[p.jobId] = 0;
    state.lastProgress = now();
    if (p.reqKey && state.reqRuns[p.reqKey] && typeof state.reqRuns[p.reqKey] === 'object') state.reqRuns[p.reqKey].n++;
    if (p.onWay && state.wayTrip) state.wayTrip.used += Number(p.wayCost) || 0;
    if (p.fbBase != null) {
      const u = state.unknownTries[p.fbBase] || { n: 0, last: 0 };
      u.n++;
      u.last = now();
      state.unknownTries[p.fbBase] = u;
    }
    C.motRuns[p.jobId] = (C.motRuns[p.jobId] || 0) + (MOT_LOSS[p.durKey] || 0);
    if (p.objective) objState(p.objective).runs++;
    if (p.xp) state.lastXpJob = p.jobId;
    if (p.material) {
      const added = G.queue().slice(-1)[0];
      const qid = added && tQueueId(added);
      if (!Array.isArray(state.matQ)) state.matQ = [];
      if (qid) state.matQ.push(qid);
      else if (added) added.__mat = true;
    }
    log('Queued ' + p.why);
    return true;
  }

  function pickRoom(h) {
    const lvl = Number(h.hotel_level) || 0;
    const list = Object.keys(h.rooms || {})
      .map((k) => Object.assign({ key: k }, h.rooms[k]))
      .filter((r) => r.available !== false);
    if (list.length) {
      if (h.own_hotel) {
        const m = list.find((r) => Number(r.level) === lvl);
        if (m) return m.key;
      }
      const free = list.filter((r) => r.free).sort((a, b) => (Number(b.level) || 0) - (Number(a.level) || 0));
      if (free.length) return free[0].key;
      const cheap = list.slice().sort((a, b) => (Number(a.costs) || 0) - (Number(b.costs) || 0));
      return cheap[0].key;
    }
    return { 5: 'luxurious_apartment', 4: 'apartment', 3: 'hotel_room', 2: 'bedroom', 1: 'cubby' }[lvl] || null;
  }

  async function goSleep(reason, wakeE, wakeH) {
    if (now() - (C.sleepFailAt || 0) < 10 * 60000) {
      state.lastProgress = now();
      setPlanText(reason + ': the sleep is tried again ' + fmtWhen(C.sleepFailAt + 10 * 60000));
      return false;
    }
    if (!S().sleepEnabled) {
      logOnce('sleep', reason + ': sleeping is off, waiting for energy to come back on its own.');
      state.lastProgress = now();
      return false;
    }
    const townId = Number(S().sleepTownId) || G.homeTownId();
    if (!townId) {
      logOnce('sleep', reason + ": you have no home town and no sleep town is set, so I can't sleep. Waiting instead.", 'warn');
      state.lastProgress = now();
      return false;
    }
    let room;
    try {
      room = pickRoom(await loadHotel(townId));
    } catch (e) {
      logOnce('sleep', 'Could not read the hotel: ' + e.message, 'error');
      return false;
    }
    if (!room) {
      logOnce('sleep', 'That town has no hotel room to sleep in.', 'warn');
      return false;
    }
    if (S().dryRun) {
      logOnce('dry', '[dry run] would sleep in town ' + townId + ' (' + room + '): ' + reason);
      return 'dry';
    }
    if (typeof TaskSleep === 'undefined') {
      logOnce('sleep', 'This game version has no TaskSleep; cannot sleep.', 'error');
      return false;
    }
    let ok;
    try {
      ok = await queueTask(new TaskSleep(townId, room));
    } catch (e) {
      log('Could not queue sleep: ' + e.message, 'error');
      return false;
    }
    if (!ok) {
      // v2.0.9: what the game said, and no new try for 10 minutes (live: every 18 s for 8 minutes)
      const said = C.taskErr && now() - C.taskErr.at < 15000 ? C.taskErr.msg : '';
      C.sleepFailAt = now();
      log('The game did not add the sleep task' + (said ? ' ("' + said + '")' : '') + '. Trying again in 10 minutes.', 'error');
      return false;
    }
    state.sleepWake = { e: Number(wakeE) || S().wakeEnergyPct, h: Number(wakeH) || S().wakeHpPct };
    state.lastProgress = now();
    log('Going to sleep (' + room + '): ' + reason + '. Wake at energy ≥ ' + state.sleepWake.e + '% and HP ≥ ' + state.sleepWake.h + '%.');
    return true;
  }

  // Deposits cash at the home-town bank while the character stands in town (sleeping there, or after a walk home).
  // force: before a long trip, everything (no minimum, no 10-minute wait).
  async function maybeDeposit(q, force) {
    const s = S();
    if (!s.bankEnabled && !force) {
      if (G.inHomeTown() && G.cash() >= 500) logOnce('bankoff', 'In your home town with $' + num(G.cash()) + ' but banking is switched off (Settings → Money).', 'warn');
      return false;
    }
    const town = G.homeTown();
    if (!town || !G.inHomeTown()) return false;
    // Standing in your home town is enough (also when the next task walks off again: depositing is instant).
    const cash = G.cash();
    // v1.9.2: the cash the helper orders still need stays out of the bank (a buy order is paid from your pocket).
    const forOrders = force ? 0 : helperCashNeed();
    if (forOrders > 0) logOnce('keepfororders' + forOrders, 'Keeping $' + num(forOrders) + ' cash for the orders to ' + s.helperName + ' (a buy order is paid from the cash you carry).');
    // v1.9.4: and the cash for quest items on the shopping list (bought here, from the cash you carry).
    const forQuests = questCashNeed();
    if (forQuests > 0) logOnce('keepforquests' + forQuests, 'Keeping $' + num(forQuests) + ' cash for quest items on the shopping list (' + Object.values(state.wanted || {}).filter((w) => w && wantedPlan(w).home).map((w) => w.name).join(', ') + ').');
    // v2.0.5: and the price of a due skill shift (the shaman is paid from the cash you carry).
    const forShift = force ? 0 : shiftCashNeed();
    const amount = cash - (Number(s.bankKeep) || 0) - forOrders - forQuests - forShift;
    // Duel safety: never carry more than duelSafeCash around, whatever "deposit when cash is at least" says.
    let above = Math.min(Number(s.bankAbove) || 0, Number(s.duelSafeCash) > 0 ? Number(s.duelSafeCash) : Infinity);
    // v2.0.5 / v2.1.0: with player duels on (any risk level), in your home town the cash over the duel limit goes in,
    // so the duels can start (live: "deposit when cash is at least $1,000" kept $569 on you and no duel ran).
    if (s.duelPlayers && !noDuels() && s.duelRisk !== 'off') above = Math.min(above, playerDuelCashMax() + 1);
    if (amount <= 0 || (!force && cash < above)) {
      const keptFor = (forOrders > 0 ? 'orders to ' + s.helperName + ' (Trades → "Save cash for orders")' : '') + (forOrders > 0 && forQuests > 0 ? ' and ' : '') + (forQuests > 0 ? 'quest items on the shopping list' : '');
      if (cash >= 500) logOnce('nodep' + Math.floor(cash / 1000), 'In ' + town.name + ' with $' + num(cash) + ' but not depositing: ' + (amount <= 0 ? (keptFor ? 'the cash is kept for ' + keptFor : '"keep this much cash" is $' + num(s.bankKeep) + ' (Settings → Money)') : '"deposit when cash is at least" is $' + num(above) + ' (Settings → Money)') + '.', 'warn');
      return false;
    }
    if (!force && now() - (state.lastDepositAt || 0) < 10 * 60000) return false;
    state.lastDepositAt = now();
    if (s.dryRun) {
      logOnce('dry', '[dry run] would deposit $' + amount + ' in ' + town.name);
      return true;
    }
    // Your share for the town treasury first (helps build up the town), the rest into your own account.
    const share = Math.max(0, Math.min(100, Number(s.townSharePct) || 0));
    let toTown = Math.floor((amount * share) / 100);
    if (toTown > 0) {
      let t;
      try {
        t = await ajax('call', 'building_bank', 'city_deposit', { town_id: town.id, amount: toTown });
      } catch (e) {
        t = { error: true, msg: e.message };
      }
      if (t.error) {
        logOnce('towndep', 'Could not pay into the town treasury: ' + errText(t), 'warn');
        toTown = 0;
      } else {
        R().town += toTown;
        log('Paid $' + toTown + ' into the ' + town.name + ' treasury (' + share + '% of $' + amount + ').', 'good');
      }
    }
    const mine = amount - toTown;
    if (mine <= 0) return toTown > 0;
    const r = await ajax('call', 'building_bank', 'deposit', { town_id: town.id, amount: mine });
    if (r.error) {
      log('Could not deposit: ' + errText(r), 'warn');
      return false;
    }
    try {
      if (r.own_money != null) {
        if (typeof Character.setMoney === 'function') Character.setMoney(Number(r.own_money));
        else Character.money = Number(r.own_money);
      }
      if (r.deposit != null) {
        if (typeof Character.setDeposit === 'function') Character.setDeposit(Number(r.deposit));
        else Character.deposit = Number(r.deposit);
      }
    } catch (e) {
      /* the top bar catches up on the next reload */
    }
    state.bankTrip = 0;
    state.lastProgress = now();
    const rep2 = R();
    rep2.deposited += mine - (Number(r.fee) || 0);
    rep2.fees += Number(r.fee) || 0;
    log('Deposited $' + mine + ' in ' + town.name + (r.fee ? ' (fee $' + r.fee + ')' : '') + '.', 'good');
    return true;
  }

  // Queues a walk home when cash is over the "walk to bank" limit.
  // Walk home to bank: cash over the limit, home within 30 min of where the queue ends, and the queue nearly
  // done (so only a short wait for new work). Farther from home, part of it goes into a nearby bank instead.
  // v1.9.2: the quest area being worked right now (null when there is none, it is off, or it is a day old).
  function inQuestArea() {
    const a = state.questArea;
    return a && S().questArea && now() - (a.at || 0) < 24 * 3600000 ? a : null;
  }
  async function bankWalk(q) {
    const s = S();
    const town = G.homeTown();
    const safe = Number(s.duelSafeCash) > 0 ? Number(s.duelSafeCash) : Infinity; // a lost duel takes the cash you carry
    const limit = Math.min(Number(s.bankWalkAbove) > 0 ? Number(s.bankWalkAbove) : Infinity, safe);
    const spare = G.cash() - helperCashNeed() - questCashNeed(); // v1.9.4: cash kept for purchases doesn't count
    if (!s.bankEnabled || !isFinite(limit) || !town || spare < limit || G.inHomeTown()) return false;
    // v1.9.1: the walk goes after what is queued (it used to wait for a queue of one task, which a queue that is
    // topped up all day never reaches: $56k carried for hours). A trip still waiting for its time doesn't block it.
    if (typeof TaskWalk === 'undefined' || (state.trip && state.trip.phase !== 'wait')) return false;
    if (q.some((t) => t && t.data && t.data.type === 'town')) return false; // a walk to town is already queued
    const from = queueEndPos(q);
    const secs = from ? wayTime(from, town) : NaN;
    const force = Number(s.bankWalkForce) > 0 && spare >= Number(s.bankWalkForce);
    const maxMin = force ? Math.max(30, Number(s.bankWalkMaxMin) || 120) : 30;
    // v1.9.2: working the quests around a giver: the walk home waits, unless the cash reached the "walk home anyway" level.
    const area = inQuestArea();
    const homeOut = area && !(wayTime(area, town) <= Math.max(5, Number(s.questAreaMin) || 30) * 60);
    if (homeOut && !force) {
      logOnce('areabank' + area.name, 'Carrying $' + num(G.cash()) + ': the walk home to bank waits until the quests around ' + area.name + ' are done' + (Number(s.bankWalkForce) > 0 ? ' (from $' + num(Number(s.bankWalkForce)) + ' it walks home anyway)' : '') + '.');
      return false;
    }
    if (!isFinite(secs) || secs > maxMin * 60) {
      if (isFinite(secs) && G.cash() >= Math.max(limit, Number(s.bankWalkForce) || 0))
        logOnce('bankfar' + Math.floor(G.cash() / 10000), 'Carrying $' + num(G.cash()) + ' but home is ' + fmtDur(Math.round(secs)) + ' away, over the ' + maxMin + ' min limit for a walk to the bank ("...up to this walk", Settings → Money). It banks when it next passes home.', 'warn');
      return false;
    }
    if (s.dryRun) {
      logOnce('dry', '[dry run] would walk home to deposit $' + G.cash());
      return true;
    }
    let ok;
    try {
      ok = await queueTask(new TaskWalk(town.id, 'town'));
    } catch (e) {
      log('Could not queue the walk home: ' + e.message, 'error');
      return false;
    }
    if (!ok) {
      log('The game did not add the walk home.', 'error');
      return false;
    }
    state.bankTrip = now();
    state.lastProgress = now();
    log('Walking to ' + town.name + ' to deposit $' + G.cash() + '.');
    return true;
  }

  let reloadScheduled = false;
  function reloadPage(why) {
    if (reloadScheduled) return;
    // Never reload in a tight loop: at most once every 90 s (the game's state is already correct server-side).
    if (now() - (state.lastReloadAt || 0) < 90000) {
      logOnce('reloadskip', 'Skipping a page reload (' + why + '): the last one was under 90 s ago.');
      return;
    }
    reloadScheduled = true;
    state.lastReloadAt = now();
    log('Reloading the page: ' + why);
    save(true);
    setTimeout(() => location.reload(), 2500);
  }

  // Cancels the task at queue position 0 (a sleep), with the same request the game sends, then reloads the
  // page so the game's queue display matches the server again.
  async function wakeUp(head) {
    // Hard rule: only ever cancel a sleep, and only one the bot queued, unless you allowed waking your own sleeps.
    if (!isSleepTask(head) || (!isOwnTask(head) && !S().wakeMySleeps)) {
      logOnce('wake', 'That sleep was not queued by the bot, so it is left alone.');
      return;
    }
    if (S().dryRun) {
      logOnce('dry', '[dry run] would wake up now');
      return;
    }
    const qid = tQueueId(head);
    if (!qid) {
      logOnce('wake', 'Time to wake up, but the sleep task has no id I can cancel. Cancel it yourself (X on the task).', 'error');
      return;
    }
    // Already woke this very sleep a moment ago and it is still there: don't loop, try again in 10 minutes.
    if (state.wakeTried && state.wakeTried.q === qid && now() - state.wakeTried.at < 10 * 60000) {
      logOnce('wakeloop', 'The sleep is still there after waking up; trying again in 10 minutes.', 'warn');
      return;
    }
    state.wakeTried = { q: qid, at: now() };
    const tasks = {};
    tasks[0] = { queueId: qid, type: tType(head) };
    const r = await ajax('call', 'task', 'cancel', { tasks });
    const sub = r.tasks && r.tasks[0];
    if (r.error || (sub && sub.error)) {
      logOnce('wake', 'Could not wake up: ' + errText(sub && sub.error ? sub : r), 'error');
      return;
    }
    state.sleepWake = null;
    state.lastProgress = now();
    log('Woke up (energy ' + G.energy() + '/' + G.maxEnergy() + ', HP ' + G.health() + '/' + G.maxHealth() + ').', 'good');
    reloadPage('refresh the queue after waking up');
  }

  // Turns a quest in. batch: part of a visit at a giver (atGiver accepts new quests and reloads once at the end).
  async function finishQuest(quest, batch) {
    if (!state.turnedIn || typeof state.turnedIn !== 'object') state.turnedIn = {};
    if (now() - (state.turnedIn[quest.id] || 0) < 30 * 60000) return false; // already turned in (quest list not re-read yet)
    state.finishTried[quest.id] = now();
    if (S().dryRun) {
      logOnce('dry', '[dry run] would turn in "' + quest.title + '"');
      return false;
    }
    const params = { quest_id: quest.id };
    if (quest.rewardOptions > 0 && S().pickFirstReward) params.reward_option_id = quest.rewardOptionIds[0];
    let r;
    try {
      r = await ajax('call', 'quest', 'finish_quest', params);
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (r.error) {
      log('Could not turn in "' + quest.title + '": ' + errText(r) + ' (try it yourself).', 'warn');
      return false;
    }
    log('Turned in quest "' + quest.title + '".', 'good');
    state.turnedIn[quest.id] = now();
    for (const k of Object.keys(state.turnedIn)) if (now() - state.turnedIn[k] > 86400000) delete state.turnedIn[k];
    if (C.quests) C.quests.list = C.quests.list.filter((x) => x.id !== quest.id);
    noteQuest(quest.title);
    G.message('TW AutoFarm: finished quest ' + quest.title, 'success');
    if (batch) return true;
    if (S().acceptFollowUps && quest.employer) await acceptFollowUps(quest);
    reloadPage('refresh the quest log and bag after turning in a quest');
    return true;
  }

  // Right after a turn-in, at the same giver: accept the quests it offers now (usually the next part of the
  // chain). Map givers are asked at their spot; saloon employers (no spot) from the town you are in.
  async function acceptFollowUps(quest) {
    const at = quest.employerAt;
    const params = { employer: quest.employer };
    if (at) {
      params.x = at.x;
      params.y = at.y;
    }
    let r;
    try {
      r = await ajax('call', 'quest_employer', '', params);
    } catch (e) {
      return log('Could not look for new quests at ' + (quest.employerName || 'the giver') + ': ' + e.message, 'warn');
    }
    if (r.error) return log('Could not look for new quests at ' + (quest.employerName || 'the giver') + ': ' + errText(r), 'warn');
    const offered = (r.employer && r.employer.open) || [];
    for (const raw of offered) {
      if (raw.accepted || raw.acceptable === false) continue;
      const title = strip(raw.title);
      const a = await ajax('call', 'quest', 'accept_quest', { quest_id: Number(raw.id) });
      if (a.error) log('Could not accept "' + title + '": ' + errText(a), 'warn');
      else {
        noteAccepted(title, quest.employerName);
        log('Accepted new quest "' + title + '" from ' + (quest.employerName || 'the giver') + '.', 'good');
      }
    }
  }

  // ---------------------------------------------------------------- items your quests still need (never used up)
  // Base item id -> how many your open quests want (items to hand in and clothes to wear).
  function questReserve() {
    const m = {};
    if (!C.quests) return m;
    for (const quest of C.quests.list) {
      if (state.excludedQuests[quest.id]) continue;
      for (const r of quest.reqs) {
        if ((r.kind === 'item' || r.kind === 'wear') && r.itemId) bump(m, baseId(r.itemId), r.count || 1);
      }
    }
    for (const v of Object.values(state.visits || {})) {
      for (const vq of (v && v.quests) || []) for (const r of vq.reqs || []) if (r.kind === 'item' && r.itemId) bump(m, baseId(r.itemId), r.count || 1);
    }
    // v2.0.8: and the items the next steps of a chain want (not sold while they wait for the trip)
    for (const lq of lookAheadQuests()) for (const r of lq.reqs) bump(m, baseId(r.itemId), r.count || 1);
    return m;
  }
  const bump = (obj, k, n) => (obj[k] = (obj[k] || 0) + (n == null ? 1 : n));
  const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

  // ---------------------------------------------------------------- crafting (Field cook)
  function recipeInfo(id) {
    const it = G.item(id);
    if (!it || !it.craftitem) return null;
    const min = Number(it.min_level) || 0;
    const max = Number(it.max_level) || 0;
    const resources = (it.resources || [])
      .map((r) => {
        const iid = r && typeof r.item === 'object' && r.item ? r.item.item_id : r && r.item;
        return { base: baseId(iid), itemId: fullId(iid), count: Number(r && r.count) || 1 };
      })
      .filter((r) => r.base);
    return {
      id: fullId(id),
      name: strip(it.name).split(':').pop().trim(),
      product: fullId(it.craftitem),
      productName: G.itemName(it.craftitem),
      min,
      mid: it.skillcolor ? max : min + Math.round((max - min) / 2),
      max,
      resources,
      blocktime: Number(it.blocktime) || 0,
    };
  }
  // Skill points a craft gives: under the middle level always, up to the top level sometimes, above it never.
  const skillUp = (r, skill) => (skill < r.min ? 0 : skill < r.mid ? 1 : skill < r.max ? 0.5 : 0);
  const skillWord = (v) => (v >= 1 ? 'skill up every craft' : v > 0 ? 'skill up sometimes' : 'no skill any more');

  async function loadCraft(force) {
    const prof = G.professionId();
    if (!prof || !RECIPES[prof]) return (C.craft = { at: now(), prof, skill: 0, recipes: [] });
    if (!force && C.craft && C.craft.prof === prof && now() - C.craft.at < 30 * 60000) return C.craft;
    const r = await ajax('call', 'crafting', '', {});
    if (r.error) throw new Error('crafting: ' + errText(r));
    const learned = {};
    (r.recipes_content || []).forEach((x) => (learned[fullId(x.item_id)] = x.last_craft == null ? null : Number(x.last_craft)));
    const skill = Number(r.profession_skill != null ? r.profession_skill : G.professionSkill()) || 0;
    const recipes = RECIPES[prof]
      .map(recipeInfo)
      .filter(Boolean)
      .map((x) => {
        x.learned = x.id in learned;
        const lc = learned[x.id];
        // A recipe with a cooldown reports when it was last made (or the time left); others report nothing.
        x.onCooldown = !!(x.blocktime && lc != null && lc > 0 && (lc > 1e9 ? (lc + x.blocktime) * 1000 > now() : true));
        return x;
      });
    C.craft = { at: now(), prof, skill, maxSkill: Number(r.profession_maxskill) || 0, recipes };
    return C.craft;
  }

  // v1.9.6: what a learned recipe is worth: the product's shop sell price minus what its ingredients would sell for,
  // how many you can make from the bag now (quest items held back), and the skill it still gives.
  function recipeEconomics() {
    if (!C.craft || !C.craft.recipes) return [];
    const reserve = questReserve();
    const sp = (id) => Number((G.item(id) || {}).sell_price) || 0;
    return C.craft.recipes
      .filter((r) => r.learned && r.resources.length)
      .map((r) => {
        const cost = r.resources.reduce((a, x) => a + sp(x.itemId) * x.count, 0);
        const value = sp(r.product);
        let n = Infinity;
        for (const x of r.resources) n = Math.min(n, Math.floor((G.bagCount(x.itemId) - (reserve[x.base] || 0)) / x.count));
        return { r, value, cost, profit: value - cost, n: isFinite(n) ? Math.max(0, n) : 0, skill: skillUp(r, C.craft.skill), cooldown: !!r.onCooldown };
      })
      .sort((a, b) => b.profit - a.profit);
  }
  // v1.9.5: the learned recipe that makes this item (for quest items), or null.
  function questRecipeFor(base) {
    if (!S().questCraft || !C.craft || !C.craft.recipes) return null;
    return C.craft.recipes.find((r) => r.learned && baseId(r.product) === base && r.resources.length) || null;
  }
  // Learned recipes that still raise your skill, best first (always over sometimes, then the harder recipe).
  function craftTargets() {
    if (!C.craft || !C.craft.recipes.length) return [];
    const skill = C.craft.skill;
    return C.craft.recipes.filter((r) => r.learned && skillUp(r, skill) > 0).sort((a, b) => skillUp(b, skill) - skillUp(a, skill) || b.min - a.min);
  }
  // Jobs you can't do yet that drop this item, closest to doable first: [{job, short}] (short = labor points missing).
  function lockedSources(base) {
    if (!C.jobs) return [];
    return Object.values(C.jobs.byId)
      .filter((j) => !j.doable && j.durs.some((d) => d.items.some((i) => i.base === base && i.expected > 0)))
      .map((j) => ({ job: j, short: Math.max(1, 1 - (Number(j.lp) || 0)) }))
      .sort((a, b) => a.short - b.short);
  }
  // Why the recipes that would raise your skill can't be made: materials no job you can do drops.
  function craftBlockers() {
    if (!C.craft || !C.jobs) return [];
    const reserve = questReserve();
    const focus = craftFocus();
    const out = [];
    for (const r of craftTargets()) {
      if (focus.indexOf(r) >= 0) continue;
      const missing = r.resources.filter((x) => G.bagCount(x.itemId) - (reserve[x.base] || 0) < x.count && !jobSources(x.base).length && !C.craft.recipes.some((y) => y.learned && baseId(y.product) === x.base));
      if (!missing.length) continue;
      out.push(
        r.productName + ': ' + missing.map((x) => {
          const ls = lockedSources(x.base)[0];
          return G.itemName(x.base) + (ls ? ' (' + ls.job.name + ', ' + ls.short + ' more labor points)' : ' (no job drops it: shop or market)');
        }).join(', ')
      );
    }
    return out;
  }
  // Doable jobs whose drop table lists this item.
  function jobSources(base) {
    if (!C.jobs) return [];
    return Object.values(C.jobs.byId).filter((j) => j.doable && j.durs.some((d) => d.items.some((i) => i.base === base && i.expected > 0)));
  }
  // The recipes to gather materials for: the best two whose every material is in the bag or drops from a job.
  function craftFocus() {
    const out = [];
    const reserve = questReserve();
    for (const r of craftTargets()) {
      const fromRecipe = (base) => C.craft.recipes.some((y) => y.learned && y !== r && baseId(y.product) === base && y.resources.every((z) => G.bagCount(z.itemId) - (reserve[z.base] || 0) >= z.count || jobSources(z.base).length));
      const ok = r.resources.every((x) => G.bagCount(x.itemId) - (reserve[x.base] || 0) >= x.count || jobSources(x.base).length || fromRecipe(x.base));
      if (ok) out.push(r);
      if (out.length >= 2) break;
    }
    return out;
  }

  // Crafts as soon as the materials are there (crafting is instant and needs no task slot). Never touches items
  // your quests need.
  async function maybeCraft() {
    const s = S();
    // v1.9.2: the daily order "craft 3 products" (a bond): with crafting off, still up to 3 crafts a day.
    const dailyLeft = s.dailyTasks ? Math.max(0, 3 - dayCount('dcraft').n) : 0;
    if ((!s.autoCraft && !dailyLeft && !s.questCraft && !s.craftForProfit) || !G.professionId() || !RECIPES[G.professionId()]) return false;
    if (now() < (C.craftWait || 0)) return false;
    try {
      await loadCraft();
    } catch (e) {
      C.craftWait = now() + 30 * 60000;
      logOnce('crafterr', 'Could not read your recipes: ' + e.message, 'warn');
      return false;
    }
    const reserve = questReserve();
    const targets = s.autoCraft ? craftTargets() : [];
    if (s.autoCraft && !craftFocus().length && now() - (C.blockLog || 0) > 3 * 3600000) {
      C.blockLog = now();
      const bl = craftBlockers();
      if (bl.length) log('Crafting waits for materials no job you can do drops yet: ' + bl.slice(0, 4).join('; ') + '.', 'warn');
    }
    // In-between products (tomato puree for tomato sauce): only as many as the levelled recipes still need.
    const feeders = s.autoCraft ? feederRecipes().filter((f) => targets.indexOf(f) < 0) : [];
    const feedNeed = {};
    if (s.autoCraft) for (const r of craftFocus()) for (const x of r.resources) bump(feedNeed, x.base, x.count * Math.max(1, Number(s.craftBatch) || 1));
    // Daily order: any learned recipe whose materials are in the bag (quest items kept), cheapest materials first.
    // v1.9.5: quest items one of your recipes makes come first (Slice of cake for "Field Cook training 4"), as many as
    // the quests still need. Their ingredients are not held back for those quests (the quest wants the product).
    const questNeed = {};
    if (s.questCraft) for (const b of Object.keys(reserve)) {
      const rc = questRecipeFor(Number(b));
      if (rc && !(C.jobs && jobSources(Number(b)).length)) questNeed[rc.id] = reserve[b] - G.bagCount(rc.product);
    }
    const forQuest = C.craft.recipes.filter((r) => questNeed[r.id] > 0);
    const plain = targets.concat(feeders).filter((r) => forQuest.indexOf(r) < 0);
    const daily = dailyLeft
      ? C.craft.recipes.filter((r) => r.learned && plain.indexOf(r) < 0 && forQuest.indexOf(r) < 0).sort((a, b) => a.resources.length - b.resources.length || a.min - b.min)
      : [];
    // v1.9.6: craft for profit (off by default): products that sell for more than their ingredients (stock list kept).
    const profitN = {};
    const profit = s.craftForProfit
      ? recipeEconomics()
          .filter((e) => e.profit >= Math.max(1, Number(s.craftMinProfit) || 0) && e.n > 0 && !e.cooldown && forQuest.indexOf(e.r) < 0)
          .map((e) => {
            let n = e.n;
            for (const x of e.r.resources) {
              const keep = ((state.materials || []).find((m) => baseId(m.id) === x.base) || {}).count || 0;
              n = Math.min(n, Math.floor((G.bagCount(x.itemId) - keep) / x.count));
            }
            profitN[e.r.id] = Math.min(10, n);
            return e.r;
          })
          .filter((r) => profitN[r.id] > 0 && plain.indexOf(r) < 0)
      : [];
    if (!forQuest.length && !plain.length && !daily.length && !profit.length) return false;
    for (const r of forQuest.concat(plain, daily, profit)) {
      if (r.onCooldown || !r.resources.length) continue;
      let n = Infinity;
      for (const x of r.resources) n = Math.min(n, Math.floor((G.bagCount(x.itemId) - (reserve[x.base] || 0)) / x.count));
      const forDaily = daily.indexOf(r) >= 0;
      const forQ = forQuest.indexOf(r) >= 0;
      const forProfit = !forQ && !forDaily && profit.indexOf(r) >= 0 && plain.indexOf(r) < 0;
      if (forQ) n = Math.min(n, questNeed[r.id]);
      else if (forDaily) n = Math.min(n, dailyLeft);
      else if (forProfit) n = Math.min(n, profitN[r.id] || 0);
      else if (targets.indexOf(r) < 0) n = Math.min(n, (feedNeed[baseId(r.product)] || 0) - G.bagCount(r.product));
      if (!isFinite(n) || n < 1) continue;
      n = r.blocktime ? 1 : Math.min(n, 50);
      if (s.dryRun) {
        logOnce('dry', '[dry run] would craft ' + n + '× ' + r.productName);
        return false;
      }
      C.craftWait = now() + 3 * 60000;
      let resp;
      try {
        resp = await ajax('call', 'crafting', 'start_craft', { recipe_id: r.id, amount: n });
      } catch (e) {
        resp = { error: true, msg: e.message };
      }
      if (resp.error) {
        C.craftWait = now() + 30 * 60000;
        log('Could not craft ' + r.productName + ': ' + errText(resp), 'warn');
        return false;
      }
      const msg = resp.msg && typeof resp.msg === 'object' ? resp.msg : {};
      const before = C.craft.skill;
      if (msg.profession_skill != null) C.craft.skill = Number(msg.profession_skill) || C.craft.skill;
      try {
        if (msg.profession_skill != null && typeof Character.setProfessionSkill === 'function') Character.setProfessionSkill(Number(msg.profession_skill));
        if (typeof EventHandler !== 'undefined' && EventHandler.signal) EventHandler.signal('inventory_changed');
      } catch (e) {
        /* the page catches up on the reload below */
      }
      dayCount('dcraft').n += n;
      const rep = R();
      bump(rep.crafted, r.productName, n);
      // The product is counted as crafted, not as "found": move the bag baseline along with it.
      const pb = baseId(r.product);
      if (rep.bagSeen[pb] != null) rep.bagSeen[pb] += n;
      log('Crafted ' + n + '× ' + r.productName + ' (' + (PROFESSION[G.professionId()] || 'profession') + ' skill ' + before + (C.craft.skill !== before ? ' → ' + C.craft.skill : '') + ')' + (forQ ? ' for your quests' : forDaily ? ' for the daily order (craft 3 products)' : forProfit ? ' to sell (worth more than its ingredients)' : '') + '.', 'good');
      C.craft.at = 0; // colours change with the skill: read the recipes again
      reloadPage('refresh the bag after crafting');
      return true;
    }
    return false;
  }

  // The daily login bonus (XP, nuggets or items), once a day.
  async function collectLoginBonus() {
    if (!S().loginBonus || S().dryRun) return false;
    const today = localDate(new Date());
    if (state.loginBonusDay === today) return false;
    state.loginBonusDay = today;
    let r;
    try {
      r = await ajax('call', 'loginbonus', 'collect', {});
    } catch (e) {
      return false;
    }
    if (!r || r.error) return false; // already collected today, or none
    const rw = r.rewards || (r.msg && r.msg.rewards) || {};
    const bits = [];
    if (rw.xp) bits.push('+' + rw.xp + ' XP');
    if (rw.nuggets) bits.push(rw.nuggets + ' nuggets');
    log('Collected the daily login bonus' + (bits.length ? ': ' + bits.join(', ') : '') + '.', 'good');
    return true;
  }

  // ---------------------------------------------------------------- using items: product bags, recipes
  async function useItem(itemId, box) {
    if (!box && keepItem(G.item(itemId))) return { error: 'kept: the bot never uses automation, premium or currency items' };
    let r;
    try {
      r = await ajax('call', 'itemuse', 'use_item', { item_id: Number(itemId), item_count: 1, lastInvId: G.lastInvId() });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (r.error) return { error: errText(r) };
    const msg = r.msg && typeof r.msg === 'object' ? r.msg : {};
    try {
      if (msg.changes && typeof Bag.updateChanges === 'function') Bag.updateChanges(msg.changes);
    } catch (e) {
      /* the bag catches up on the next reload */
    }
    const got = [];
    (msg.effects || []).forEach((ef) => (ef.items || []).forEach((x) => got.push((x.count > 1 ? x.count + '× ' : '') + G.itemName(x.item_id))));
    return { got, msg };
  }
  // Opens product bags ("Bag with a common product") one at a time, and learns Field cook recipes you can learn.
  async function maybeUseItems() {
    const s = S();
    if (s.dryRun || now() < (C.useWait || 0)) return false;
    C.useWait = now() + 20000;
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it) continue;
      if (s.learnRecipes && it.type === 'recipe' && G.professionId() && Number(it.profession_id) === G.professionId() && (Number(it.min_level) || 0) <= G.professionSkill()) {
        if (C.craft && C.craft.recipes.some((r) => r.id === Number(x.itemId) && r.learned)) continue;
        const r = await useItem(x.itemId);
        if (r.error) {
          C.useWait = now() + 3600000;
          log('Could not learn ' + strip(it.name) + ': ' + r.error, 'warn');
          return false;
        }
        log('Learned the recipe ' + strip(it.name) + '.', 'good');
        if (C.craft) C.craft.at = 0;
        return true;
      }
      if (s.openBags && /^bag (with|of) .*product/i.test(strip(it.name))) {
        const r = await useItem(x.itemId);
        if (r.error) {
          C.useWait = now() + 3600000;
          log('Could not open ' + strip(it.name) + ': ' + r.error, 'warn');
          return false;
        }
        log('Opened ' + strip(it.name) + (r.got.length ? ': ' + r.got.join(', ') : '') + '.', 'good');
        return true;
      }
      // v1.9.2: boxes, chests, crates, parcels (bonds, nuggets, items). Never one that needs a key or a quest wants.
      if (s.openBoxes && isBox(it) && !(Number(it.level) > G.level()) && !(questReserve()[baseId(x.itemId)] > 0) && now() - ((state.boxFail || {})[baseId(x.itemId)] || 0) > 24 * 3600000) {
        const nm = strip(it.name);
        const r = await useItem(x.itemId, true);
        if (r.error) {
          if (!state.boxFail || typeof state.boxFail !== 'object') state.boxFail = {};
          state.boxFail[baseId(x.itemId)] = now();
          log('Could not open ' + nm + ': ' + r.error + ' (not tried again today).', 'warn');
          return false;
        }
        log('Opened ' + nm + (r.got.length ? ': ' + r.got.join(', ') : '') + '.', 'good');
        noteExtra('items', 'Opened ' + nm);
        return true;
      }
    }
    return false;
  }
  // A box to open: a usable bag item named like a container. Premium / automation / reset things and anything that
  // says it needs a key are left alone; bonds and nuggets inside are fine (that is what they are opened for).
  const BOX_NAME = /\b(chest|box|boxes|crate|case|casket|coffer|trunk|bag|sack|satchel|pouch|purse|parcel|package|present|gift|basket|bundle|hamper|strongbox)\b/i;
  const BOX_KEEP = /automat|premium|\bvip\b|reskill|reset|character|lottery|ticket/i;
  function isBox(it) {
    if (!it || it.usetype !== 'use') return false;
    const name = strip(it.name || '');
    if (!BOX_NAME.test(name) || BOX_KEEP.test(name)) return false;
    if (/^bag (with|of) .*product/i.test(name)) return false; // product bags: openBags
    const text = itemText(it);
    if (BOX_KEEP.test(text) || /\bkeys?\b|lock ?pick/i.test(text) || /\bkey\b/i.test(name)) return false;
    return true;
  }

  // ---------------------------------------------------------------- materials: crafting + your stock list
  // Fills in the stock list you asked for (corn, granite, bricks, berries, sugar, flour, jug, wood) by item name.
  function seedStock() {
    if (!Array.isArray(state.stockSeed) || !state.stockSeed.length || !C.jobs) return;
    const names = {};
    for (const j of Object.values(C.jobs.byId)) for (const d of j.durs) for (const it of d.items) names[it.base] = G.itemName(it.base);
    if (!Array.isArray(state.materials)) state.materials = [];
    const added = [];
    const missing = [];
    for (const word of state.stockSeed) {
      const hits = Object.keys(names).filter((b) => names[b].toLowerCase().indexOf(word) >= 0);
      if (!hits.length) {
        missing.push(word);
        continue;
      }
      hits.sort((a, b) => (names[a].toLowerCase() === word ? -1 : 0) - (names[b].toLowerCase() === word ? -1 : 0) || names[a].length - names[b].length);
      const base = Number(hits[0]);
      if (!state.materials.some((m) => baseId(m.id) === base)) {
        state.materials.push({ id: base, count: 10 });
        added.push(names[base]);
      }
    }
    state.stockSeed = null;
    if (added.length) log('Stock list (Items tab): keeping 10 each of ' + added.join(', ') + '. Change the numbers there.', 'good');
    if (missing.length) log('No job you can do drops anything called ' + missing.join(', ') + ' yet; add those on the Items tab when you can.', 'warn');
  }

  // What to keep in stock beyond what your quests need: your stock list, and the materials for the recipes you
  // are levelling (enough for "craftBatch" crafts each).
  function materialNeeds(q) {
    const s = S();
    const reserve = questReserve();
    const want = {};
    const why = {};
    if (s.autoCraft) {
      const craft = {};
      const batch = Math.max(1, Number(s.craftBatch) || 1);
      for (const r of craftFocus()) {
        for (const x of r.resources) {
          bump(craft, x.base, x.count * batch);
          (why[x.base] = why[x.base] || []).push(r.productName);
        }
      }
      // Materials for the in-between products those recipes need (granite blocks + tomato for tomato puree).
      for (const f of feederRecipes()) {
        for (const x of f.resources) {
          bump(craft, x.base, x.count * batch);
          (why[x.base] = why[x.base] || []).push(f.productName);
        }
      }
      Object.keys(craft).forEach((b) => (want[b] = craft[b]));
    }
    for (const m of state.materials || []) {
      const b = baseId(m.id);
      if (!(Number(m.count) > 0)) continue;
      if (Number(m.count) > (want[b] || 0)) want[b] = Number(m.count);
      (why[b] = why[b] || []).push('stock');
    }
    const out = [];
    for (const k of Object.keys(want)) {
      const base = Number(k);
      const have = G.bagCount(base) - (reserve[base] || 0);
      const need = want[k] - have;
      if (need <= 0) continue;
      const pend = pendingYield(base, q);
      out.push({ base, itemId: fullId(base), name: G.itemName(base), total: want[k], have: Math.max(0, have), need, left: need - pend.sum, why: why[k] || [] });
    }
    return out;
  }

  // During the XP grind: a job that brings materials you still need and good XP at the same time. Among jobs that
  // are at least half as good for the materials as the best one, the best mix of items and XP per energy wins;
  // walking costs a point per hour.
  function planMaterials(q, from, force) {
    const s = S();
    if ((!s.farmMaterials && !force) || !C.jobs || !from) return null;
    const needs = materialNeeds(q).filter((e) => e.left > 1e-9);
    if (!needs.length) return null;
    const opts = [];
    for (const j of Object.values(C.jobs.byId)) {
      if (!j.doable || isBlacklisted(j.id)) continue;
      const read = motFactor(j.motivation);
      const ratio = read > 0 ? motFactor(estMot(j)) / read : 0;
      for (const d of j.durs) {
        if (!(d.cost > 0)) continue;
        let value = 0;
        const covers = [];
        for (const e of needs) {
          const it = d.items.find((x) => x.base === e.base);
          if (it && it.expected > 0) {
            value += Math.min(it.expected, wantOf(e));
            covers.push(e);
          }
        }
        if (covers.length) opts.push({ job: j, d, covers, value, item: value / d.cost, xp: (d.xp * ratio) / d.cost });
      }
    }
    if (!opts.length) return null;
    const topItem = Math.max.apply(null, opts.map((o) => o.item));
    const topXp = Math.max(1e-9, Math.max.apply(null, opts.map((o) => o.xp)));
    const maxSecs = s.maxTravelMin * 60;
    let best = null;
    for (const o of opts) {
      if (o.item < topItem * 0.5 - 1e-9) continue;
      const spot = nearestSpot(o.job, from);
      if (!spot) continue;
      if (maxSecs > 0 && isFinite(spot.secs) && spot.secs > maxSecs) continue;
      o.spot = spot;
      o.rank = o.item / topItem + o.xp / topXp - (isFinite(spot.secs) ? spot.secs / 3600 : 1);
      if (!best || o.rank > best.rank + 1e-9) best = o;
    }
    if (!best) return null;
    return {
      kind: 'job',
      jobId: best.job.id,
      x: best.spot.x,
      y: best.spot.y,
      duration: best.d.duration,
      durKey: best.d.key,
      cost: best.d.cost,
      travel: best.spot.secs,
      material: true,
      why:
        'materials ' + best.covers.map((e) => e.name + ' ' + e.have + '/' + e.total).join(' + ') + ' → ' + best.job.name + ' ' + fmtDur(best.d.duration) +
        ' (~' + best.value.toFixed(2) + ' per run, ' + Math.round(best.d.xp) + ' XP)',
    };
  }

  // Crafting next to quests: while quests have work, up to craftSharePct % of the queue (2 of 8 slots, 1 of 4)
  // goes to crafting materials, as long as that job is not much farther away than the quest work (nearest and
  // easiest first). Quest turn-ins and walks are never delayed for it.
  const isMaterialTask = (t) => !!t && (!!t.__mat || (Array.isArray(state.matQ) && state.matQ.indexOf(tQueueId(t)) >= 0 && !!tQueueId(t)));
  function mixCrafting(q, from, qp) {
    const s = S();
    if (!qp || qp.kind !== 'job' || !s.farmMaterials || !(Number(s.craftSharePct) > 0)) return qp;
    const share = Math.max(1, Math.round((queueSlots() * Number(s.craftSharePct)) / 100));
    const have = q.filter(isMaterialTask).length;
    if (have >= share) return qp;
    const m = planMaterials(q, from);
    if (!m) return qp;
    const qt = isFinite(qp.travel) ? qp.travel : 0;
    const mt = isFinite(m.travel) ? m.travel : 1e9;
    if (mt > qt + Math.max(120, (Number(s.nearWalkMin) || 0) * 60)) return qp; // much farther than the quest work
    m.why += ' · crafting share ' + (have + 1) + '/' + share;
    return m;
  }

  // ---------------------------------------------------------------- work on the way to a far stop
  // The spot of a job that lies on the way from `from` to `dest`: least detour, and it must get you closer.
  function routeSpot(job, from, dest, direct, allow) {
    const g = C.map && C.map.groups && C.map.groups[job.groupid];
    if (!g || !g.length) return null;
    let best = null;
    for (const pt of g) {
      const sp = { x: Number(pt[0]), y: Number(pt[1]) };
      const a = wayTime(from, sp);
      const b = wayTime(sp, dest);
      if (!isFinite(a) || !isFinite(b)) continue;
      const detour = a + b - direct;
      if (detour > allow || b > direct - 60) continue;
      if (!best || detour < best.detour) best = Object.assign(sp, { detour, secs: a });
    }
    return best;
  }

  // Before a long walk (a quest giver far away, a far job): one job that is roughly on the way, if it brings quest
  // items, a quest step, crafting materials or XP. Up to "wayWorkMin" minutes of work per trip.
  function wayStop(q, from, p) {
    const s = S();
    if (!s.workOnTheWay || !p || !C.jobs || !from || p.onWay) return null;
    if (['giver', 'town', 'goto', 'visit', 'job'].indexOf(p.kind) < 0) return null;
    // Trips to a person ("Go to", a quest to accept in person) may stop for XP too; a turn-in or a far quest job
    // only for quest items, quest steps or materials, and a far job only when it really is far (10 min+).
    const trip = p.kind === 'goto' || p.kind === 'visit';
    const dest = { x: p.x, y: p.y };
    const direct = wayTime(from, dest);
    const near = (Number(s.nearWalkMin) || 0) * 60;
    if (!isFinite(direct) || direct < (p.kind === 'job' ? Math.max(600, 2 * near) : Math.max(300, near))) return null;
    const key = dest.x + ',' + dest.y;
    if (!state.wayTrip || state.wayTrip.key !== key || now() - state.wayTrip.at > 6 * 3600000) state.wayTrip = { key, used: 0, at: now() };
    const budget = (Number(s.wayWorkMin) || 0) * 60 - state.wayTrip.used;
    if (budget <= 0) return null;
    const allow = Math.max(120, direct * 0.15);
    const quests = orderedQuests();
    const qNeeds = itemNeeds(q, quests).filter((e) => e.left > 1e-9);
    const mNeeds = s.farmMaterials ? materialNeeds(q).filter((e) => e.left > 1e-9) : [];
    const steps = new Map(); // job id -> its quest step's next run (timed steps keep their run length)
    quests.forEach((quest) => {
      if (state.excludedQuests[quest.id]) return;
      quest.reqs.forEach((r) => {
        if (r.kind !== 'job' || r.solved) return;
        const j = C.jobs.byId[r.jobId];
        const sp = j && stepPlan(j, r, q, s.questDuration, 600 / Math.max(1, G.maxEnergy() || 150));
        if (sp && sp.left > 0 && sp.d) steps.set(r.jobId, sp);
      });
    });
    let topXp = 1e-9;
    for (const j of Object.values(C.jobs.byId)) if (j.doable) for (const d of j.durs) if (d.cost > 0) topXp = Math.max(topXp, d.xp / d.cost);
    let best = null;
    for (const j of Object.values(C.jobs.byId)) {
      if (!j.doable || isBlacklisted(j.id) || (p.kind === 'job' && j.id === p.jobId)) continue;
      const spot = routeSpot(j, from, dest, direct, allow);
      if (!spot) continue;
      const st = steps.get(j.id);
      for (const d of j.durs) {
        if (!(d.cost > 0) || d.duration + spot.detour > budget || G.energy() < d.cost) continue;
        if (st && st.step.kind === 'time' && d.duration !== st.d.duration) continue; // 10 min runs for "(30 minutes)"
        let qv = st ? 1 : 0;
        let mv = 0;
        const names = [];
        for (const e of qNeeds) {
          const it = d.items.find((x) => x.base === e.base);
          if (it && it.expected > 0) {
            qv += Math.min(it.expected, wantOf(e));
            names.push(e.name);
          }
        }
        for (const e of mNeeds) {
          const it = d.items.find((x) => x.base === e.base);
          if (it && it.expected > 0) {
            mv += Math.min(it.expected, wantOf(e));
            names.push(e.name);
          }
        }
        if (!trip && qv + mv <= 0) continue;
        // Quest work counts most, then materials, then XP; per energy, so a cheap run isn't beaten by a long one.
        const score = (100 * qv + 10 * mv) / d.cost + d.xp / d.cost / topXp;
        if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && d.duration < best.d.duration)) best = { j, d, spot, score, names, qv, mv };
      }
    }
    if (!best) return null;
    const to = p.placeName || (p.quest && p.quest.title) || (p.kind === 'job' ? G.jobName(p.jobId) : 'the next stop');
    return {
      kind: 'job',
      jobId: best.j.id,
      x: best.spot.x,
      y: best.spot.y,
      duration: best.d.duration,
      durKey: best.d.key,
      cost: best.d.cost,
      travel: best.spot.secs,
      onWay: true,
      wayCost: best.d.duration + best.spot.detour,
      why: 'on the way to ' + to + ': ' + best.j.name + ' ' + fmtDur(best.d.duration) + (best.names.length ? ' (' + Array.from(new Set(best.names)).join(', ') + ')' : ' (' + Math.round(best.d.xp) + ' XP)'),
    };
  }

  // ---------------------------------------------------------------- selling products nothing needs
  function sellCandidates() {
    const s = S();
    const keep = state.keepItems || {};
    const needed = new Set(Object.keys(questReserve()).map(Number));
    (state.materials || []).forEach((m) => needed.add(baseId(m.id)));
    if (C.craft) C.craft.recipes.forEach((r) => {
      r.resources.forEach((x) => needed.add(x.base));
      needed.add(baseId(r.product));
    });
    const out = [];
    for (const x of G.bagItems()) {
      const it = x.item;
      const base = baseId(x.itemId);
      if (!it || it.type !== 'yield') continue; // products only: never clothes, weapons, horses or recipes
      if (it.usetype && it.usetype !== 'none') continue; // usable things (food, buffs, boxes) are kept
      if (needed.has(base) || keep[base]) continue;
      const lst = state.listed && state.listed[base];
      if (lst && lst.ok && now() - lst.at < (lst.days || 2) * 86400000 + 3600000) continue; // on the market now
      const price = Number(it.sell_price) || 0;
      if (!(price > 0)) continue; // no shop price: quest items and the like
      const qi = state.questItems && state.questItems[base];
      const n = x.count - Math.max(0, Number(s.sellKeep) || 0, qi ? qi.n : 0); // quests asked for it: keep that many
      if (n <= 0) continue;
      out.push({ base, itemId: x.itemId, name: strip(it.name), count: n, price, inv: x.inv });
    }
    return out.sort((a, b) => b.price * b.count - a.price * a.count);
  }

  // Sells at the general store of your home town while standing there (like banking), at most every 30 minutes.
  async function maybeSell(q) {
    const s = S();
    if (!s.autoSell) return false;
    const town = G.homeTown();
    if (!town || !G.inHomeTown()) return false;
    const head = q[0];
    if (head && !isSleepTask(head)) return false;
    if (now() - (state.lastSellAt || 0) < 30 * 60000) return false;
    state.lastSellAt = now();
    const list = sellCandidates().concat(gearSellCandidates().filter(gearForShop).slice(0, 10), recipeSellCandidates().filter(gearForShop).slice(0, 10));
    if (!list.length) return false;
    if (s.dryRun) {
      logOnce('dry', '[dry run] would sell ' + list.map((x) => x.count + '× ' + x.name).join(', '));
      return false;
    }
    const rep = R();
    let sold = 0;
    for (const x of list.slice(0, 25)) {
      const invId = G.invId(x.inv || G.bagItem(x.itemId));
      if (!invId) {
        logOnce('sellid', "Can't sell: the game didn't give me the item's inventory id. Send me Copy diagnostics.", 'warn');
        break;
      }
      let r;
      const shops = x.gear ? Array.from(new Set([shopOf(x.type), 'building_general'])) : ['building_general'];
      for (const shop of shops) {
        try {
          r = await ajax('call', shop, 'sell', { inv_id: invId, town_id: town.id, item_id: x.itemId, count: x.count, last_inv_id: G.lastInvId() });
        } catch (e) {
          r = { error: true, msg: e.message };
        }
        if (!r.error) break;
      }
      if (r.error) {
        log('Could not sell ' + x.name + ': ' + errText(r), 'warn');
        if (x.gear) {
          if (!state.keepItems) state.keepItems = {};
          state.keepItems[x.base] = true; // not asked again
          continue;
        }
        break;
      }
      try {
        if (r.changes && typeof Bag.updateChanges === 'function') Bag.updateChanges(r.changes);
        const cash = r.money && typeof r.money === 'object' ? r.money.money : r.money;
        if (cash != null && isFinite(Number(cash)) && typeof Character.setMoney === 'function') Character.setMoney(Number(cash));
      } catch (e) {
        /* the top bar catches up on the next reload */
      }
      sold++;
      bump(rep.sold, x.name, x.count);
      rep.soldMoney += x.count * x.price;
      if (rep.bagSeen[x.base] != null) rep.bagSeen[x.base] = Math.max(0, rep.bagSeen[x.base] - x.count);
      log('Sold ' + x.count + '× ' + x.name + ' (~$' + num(x.count * x.price) + ')' + (x.gear ? ' to the ' + shopOf(x.type).replace('building_', '') + ' (' + x.why + ')' : '') + '.', 'good');
    }
    return sold > 0;
  }

  // ---------------------------------------------------------------- clothes for the job
  // The game's own "best items" calculator (the same one the job window and TW-Calc use).
  function bestGear(jobId) {
    const j = G.jobDef(jobId);
    const skills = j && (j.skills || (typeof j.getSkills === 'function' && j.getSkills()));
    return skills ? bestSetFor(skills, jobId) : null;
  }
  // Best clothes you own for skill weights ({aim: 1, dodge: 1, …}), from the game's calculator; null if unavailable.
  function bestSetFor(skills, jobId) {
    if (!skills || !Object.keys(skills).length || typeof west === 'undefined' || !west.item || !west.item.Calculator) return null;
    try {
      const set = jobId ? west.item.Calculator.getBestSet(skills, Number(jobId)) : west.item.Calculator.getBestSet(skills);
      const ids = (set && (typeof set.getItems === 'function' ? set.getItems() : set.items)) || [];
      return ids.map(Number).filter(Boolean);
    } catch (e) {
      return null;
    }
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
  // Slot -> item id of a set: 'saved' (your normal clothes), 'duel' or 'adventure' (best for those skills; slots
  // the set leaves empty keep your saved clothes).
  // Your fastest animal (the lowest speed factor: 0.8 = 20 % faster), for walks.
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
  // Item ids your quests want worn ("Equip Black headband"): never taken off by the sets while the quest is open.
  function questWearIds() {
    const out = new Set();
    if (C.quests) C.quests.list.forEach((qq) => qq.reqs.forEach((r) => r.kind === 'wear' && r.itemId && out.add(Number(r.itemId))));
    return out;
  }
  const slotFree = (slot) => {
    const worn = G.wornId(slot);
    if (!worn) return true;
    for (const id of questWearIds()) if (sameItem(id, worn)) return false; // v2.1.5: whichever id the game reports
    return true;
  };
  function setWear(kind) {
    if (kind === 'travel') {
      const fa = fastestAnimal();
      return Object.assign({}, state.defaultWear || {}, fa ? { animal: fa.id } : {});
    }
    if (String(kind).indexOf('preset:') === 0) return presetWear(String(kind).slice(7)) || state.defaultWear || null;
    if (kind !== 'duel' && kind !== 'adventure' && kind !== 'build') return state.defaultWear || null;
    if (!C.sets || C.sets.at < now() - 30 * 60000) C.sets = { at: now() };
    if (!C.sets[kind]) C.sets[kind] = bestSetFor(kind === 'duel' ? duelWeights() : parseSkills(kind === 'build' ? S().buildSkills : S().adventureSkills)) || [];
    const out = Object.assign({}, state.defaultWear || {});
    for (const id of C.sets[kind]) {
      const it = G.item(id);
      if (it && it.type) out[it.type] = id;
    }
    if (kind === 'duel') {
      // A melee duelist fights with a melee weapon, a shooter with a gun: the best one you have for your style.
      const cur = G.item(out.right_arm);
      const want = duelStyle() === 'shooter' ? 'shot' : 'hand';
      if (!cur || (cur.sub_type && cur.sub_type !== want)) {
        const w = duelWeapon(duelStyle());
        if (w) out.right_arm = w;
      }
    }
    return out;
  }
  async function wearSet(kind) {
    const w = setWear(kind);
    if (!w) return false;
    let n = 0;
    for (const slot of Object.keys(w)) if (Number(w[slot]) && !sameItem(G.wornId(slot), w[slot]) && slotFree(slot) && (await wearItem(w[slot]))) n++;
    return n;
  }
  // Clothes a quest asks for, once they are in the bag: put on (and kept on until the quest is done).
  async function wearQuestItems() {
    if (!S().wearQuestItems || S().dryRun || !C.quests) return false;
    for (const quest of C.quests.list) {
      if (state.excludedQuests[quest.id]) continue;
      for (const r of quest.reqs) {
        if (r.kind !== 'wear' || r.solved || !r.itemId || !G.bagItem(r.itemId)) continue;
        if (await wearItem(r.itemId)) {
          log('Put on ' + G.itemName(r.itemId) + ' for quest "' + quest.title + '".', 'good');
          if (C.quests) C.quests.at = 0;
          return true;
        }
      }
    }
    return false;
  }
  // Clothes in the bag that no set uses: not your normal clothes, not the duel or adventure set, and not the best
  // set for any job you did or have queued. Yours to sell or upgrade; the bot never sells clothes.
  function unusedClothes() {
    const used = new Set();
    const add = (ids) => (ids || []).forEach((id) => used.add(baseId(id)));
    add(Object.values(state.defaultWear || {}));
    add(Object.values(G.wearNow()));
    add(bestSetFor(duelWeights()));
    add(bestSetFor(parseSkills(S().adventureSkills)));
    const jobIds = new Set(Object.values(R().jobs).map((e) => e.j));
    G.queue().forEach((t) => tJobId(t) && jobIds.add(tJobId(t)));
    Array.from(jobIds).slice(0, 15).forEach((id) => add(bestGear(id)));
    return G.bagItems().filter((x) => x.item && x.item.type && x.item.type !== 'yield' && WEAR_SLOTS.indexOf(x.item.type) >= 0 && !used.has(baseId(x.itemId)));
  }
  // Spare clothes and weapons in the bag, for a one-time transfer: what no set uses, plus extra copies of what one
  // does (one is kept; none is kept of what you are wearing). Quest clothes and your presets are kept.
  function spareGear() {
    const used = new Set();
    const add = (ids) => (ids || []).forEach((id) => used.add(baseId(id)));
    add(Object.values(state.defaultWear || {}));
    add(bestSetFor(duelWeights()));
    add(bestSetFor(parseSkills(S().adventureSkills)));
    add(bestSetFor(parseSkills(S().buildSkills)));
    for (const n of Object.keys(state.presets || {})) add(Object.values(state.presets[n] || {}));
    if (C.quests) for (const q of C.quests.list) for (const r of q.reqs) if (r.kind === 'wear' && r.itemId) add([r.itemId]);
    const jobIds = new Set(Object.values(R().jobs).map((e) => e.j));
    G.queue().forEach((t) => tJobId(t) && jobIds.add(tJobId(t)));
    Array.from(jobIds).slice(0, 15).forEach((id) => add(bestGear(id)));
    const worn = new Set(Object.values(G.wearNow()).map(baseId));
    const out = [];
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it || !it.type || it.type === 'yield' || WEAR_SLOTS.indexOf(it.type) < 0) continue;
      const b = baseId(x.itemId);
      const n = worn.has(b) ? x.count : used.has(b) ? x.count - 1 : x.count;
      if (n > 0) out.push({ base: b, itemId: x.itemId, name: strip(it.name), count: n, level: Number(it.level) || 0, type: it.type });
    }
    return out.sort((a, b) => (a.type === 'right_arm' || a.type === 'left_arm' ? 0 : 1) - (b.type === 'right_arm' || b.type === 'left_arm' ? 0 : 1) || b.level - a.level);
  }
  function bagGear() {
    const spare = {};
    for (const g of spareGear()) spare[g.base] = g.count;
    const out = [];
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it || !it.type || it.type === 'yield' || WEAR_SLOTS.indexOf(it.type) < 0) continue;
      const b = baseId(x.itemId);
      out.push({ base: b, itemId: x.itemId, name: strip(it.name), count: x.count, spare: spare[b] || 0, level: Number(it.level) || 0, type: it.type, weapon: it.type === 'right_arm' || it.type === 'left_arm' });
    }
    return out.sort((a, b) => (b.weapon ? 1 : 0) - (a.weapon ? 1 : 0) || (b.spare ? 1 : 0) - (a.spare ? 1 : 0) || b.level - a.level);
  }
  const gearListText = (list) => list.map((g) => g.count + '× ' + g.name + (g.level ? ' (level ' + g.level + ')' : '') + ' #' + fullId(g.base)).join('\n');
  // "2× Precise crossbow (level 18) #106000" lines -> [{base, count}]
  function parseGearList(text) {
    const out = [];
    for (const line of String(text || '').split(/\n|;/)) {
      const id = line.match(/#\s*(\d+)/);
      if (!id) continue;
      const c = line.match(/^\s*(\d+)\s*[×x]/i);
      out.push({ base: baseId(Number(id[1])), count: c ? Math.max(1, Number(c[1])) : 1 });
    }
    return out;
  }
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
  // Before queueing a job: put on the best clothes you own for it. Your normal clothes are remembered first.
  async function dressFor(jobId) {
    const s = S();
    if (!s.autoEquip || s.dryRun) return;
    const ids = bestGear(jobId);
    if (!ids) {
      logOnce('gearna', "Can't pick clothes for jobs: the game's item calculator isn't available here.", 'warn');
      return;
    }
    const change = ids.filter((id) => {
      const it = G.item(id);
      return it && it.type && !sameItem(G.wornId(it.type), id) && G.bagItem(id) && slotFree(it.type);
    });
    if (!change.length) return;
    if (!state.dressed || !state.defaultWear) state.defaultWear = state.defaultWear || G.wearNow();
    const done = [];
    for (const id of change) if (await wearItem(id)) done.push(G.itemName(id));
    if (done.length) {
      state.dressed = true;
      log('Wearing the best clothes for ' + G.jobName(jobId) + ': ' + done.join(', ') + '.');
    }
  }
  // v2.0.3: the game reads your clothes when a task STARTS (the wiki); changing them while it runs changes nothing for
  // it. Before, the clothes followed the running job (and the next one only in its last 20 s), so a job usually
  // started in the previous job's clothes. Now the clothes for the NEXT task go on as soon as the running one has
  // started, and a task added to an empty queue is dressed for before it is added (addJob / queueTask).
  const taskStarted = (t) => {
    const d = (t && t.data) || {};
    const ds = Number(d.date_start) || 0;
    return !ds || (ds < 1e12 ? ds * 1000 : ds) <= now() + 1000;
  };
  async function dressForQueue(q) {
    const s = S();
    if (!s.autoEquip || s.dryRun) return;
    // v2.0.9: the game refuses any clothes change while a duel is queued; a duel session dresses itself.
    if (q.some((t) => /duel/.test(tType(t))) || (state.duelSess && state.duelSess.phase !== 'drain')) return;
    if (!q.length) {
      if (state.dressed) {
        await dressDefault();
        state.dressedJob = 0;
      }
      return;
    }
    const next = taskStarted(q[0]) ? q[1] : q[0];
    if (!next) return; // only the running task: its clothes stay on until something else is queued
    await dressForTask(next);
  }
  async function dressForTask(head, jobHint) {
    const s = S();
    if (!s.autoEquip || s.dryRun || !head) return;
    const target = tType(head) === 'job' ? tJobId(head) || Number(jobHint) || 0 : 0;
    if (target) {
      if (state.dressedJob === target) return; // same job: same clothes (no swapping between equal items)
      C.dressCheck = now();
      await dressFor(target);
      state.dressedJob = target;
      state.dressed = true;
    } else if (tType(head) === 'build' || /duel/.test(tType(head))) {
      // Construction: the best clothes for construction labor points. A player duel: the duel set.
      const kind = tType(head) === 'build' ? 'build' : 'duel';
      const mark = kind === 'build' ? -2 : -3;
      if (state.dressedJob === mark) return;
      if (!state.defaultWear) state.defaultWear = G.wearNow();
      const n = await wearSet(kind);
      state.dressedJob = mark;
      state.dressed = true;
      if (n) log((kind === 'build' ? 'Construction' : 'Duel') + ' clothes on (' + n + ' items).');
    } else if (tType(head) === 'walk' && s.travelGear) {
      // A walk (a trip, a quest giver, the bank): your fastest horse.
      if (state.dressedJob === -1) return;
      if (!state.defaultWear) state.defaultWear = G.wearNow();
      const n = await wearSet('travel');
      state.dressedJob = -1;
      state.dressed = true;
      if (n) log('Fastest horse on for the walk.');
    } else if (state.dressed) {
      await dressDefault(); // sleep and the rest: your normal clothes
      state.dressedJob = 0;
    }
  }
  // v2.5.1: puts back what you wore ({slot: item id} from G.wearNow()); a slot that was empty stays as it is.
  async function wearBack(worn) {
    let ok = true;
    for (const slot of Object.keys(worn || {})) {
      const id = Number(worn[slot]);
      if (id && !sameItem(G.wornId(slot), id) && slotFree(slot) && !(await wearItem(id))) ok = false;
    }
    return ok;
  }
  // Back into your normal clothes (your saved ones, or the duel / adventure set: Items tab).
  async function dressDefault() {
    const w = setWear(S().gearNormal);
    if (!state.dressed || !w) return;
    let ok = true;
    for (const slot of Object.keys(w)) {
      const id = Number(w[slot]);
      if (id && !sameItem(G.wornId(slot), id) && slotFree(slot) && !(await wearItem(id))) ok = false;
    }
    state.dressed = !ok;
    if (ok) logOnce('undress', 'Back in your normal clothes.');
  }

  // ---------------------------------------------------------------- v1.3: extras (skills, market, items, duels, town, away)
  // A line for the report's "Extras" section (skill points, market, items used, player duels, invites).
  function noteExtra(cat, text) {
    const rep = R();
    if (!rep.extra || typeof rep.extra !== 'object') rep.extra = {};
    const list = rep.extra[cat] || (rep.extra[cat] = []);
    list.push({ t: now(), text });
    if (list.length > 60) list.splice(0, list.length - 60);
  }
  const today = () => localDate(new Date());
  // A per-day counter in state (resets at local midnight).
  function dayCount(key) {
    if (!state.days || typeof state.days !== 'object') state.days = {};
    let d = state.days[key];
    if (!d || d.day !== today()) d = state.days[key] = { day: today(), n: 0 };
    return d;
  }

  // ---- away mode: you are away for N hours; far quests and planned trips may start (nothing is cancelled)
  const awayLeft = () => (state.away && state.away.until > now() ? state.away.until - now() : 0);
  function setAway(hours) {
    if (!hours) {
      if (state.away) log('Away mode off.');
      state.away = null;
      return;
    }
    state.away = { at: now(), until: now() + hours * 3600000, hours };
    log('Away mode for ' + hours + ' h (until ' + fmtWhen(state.away.until) + '): the current tasks finish first, then far quests and planned trips that fit in the time.', 'good');
  }
  function checkAway() {
    if (state.away && state.away.until <= now()) {
      log('Away time is over (' + state.away.hours + ' h): back to normal work.', 'good');
      state.away = null;
    }
  }

  // ---- skill points: construction first, but a few points unlock a job a quest or crafting is blocked on
  const SKILL_ATTR = { build: 'strength', punch: 'strength', tough: 'strength', endurance: 'strength', health: 'strength', ride: 'flexibility', reflex: 'flexibility', dodge: 'flexibility', hide: 'flexibility', swim: 'flexibility', aim: 'dexterity', shot: 'dexterity', pitfall: 'dexterity', finger_dexterity: 'dexterity', repair: 'dexterity', leadership: 'charisma', tactic: 'charisma', trade: 'charisma', animal: 'charisma', appearance: 'charisma' };
  const SKILL_NAME = { build: 'Construction', punch: 'Vigor', tough: 'Toughness', endurance: 'Stamina', health: 'Health points', ride: 'Riding', reflex: 'Reflex', dodge: 'Dodging', hide: 'Hiding', swim: 'Swimming', aim: 'Aiming', shot: 'Shooting', pitfall: 'Setting traps', finger_dexterity: 'Fine motor skills', repair: 'Repairing', leadership: 'Leadership', tactic: 'Tactics', trade: 'Trading', animal: 'Animal instinct', appearance: 'Appearance', strength: 'Strength', flexibility: 'Mobility', dexterity: 'Dexterity', charisma: 'Charisma' };
  // Jobs you can't do yet that a quest or your crafting waits for: [{job, short, why}], fewest points first.
  function blockedJobs() {
    if (!C.jobs) return [];
    const out = new Map();
    const add = (j, why) => {
      if (!j || j.doable || out.has(j.id)) return;
      out.set(j.id, { job: j, short: Math.max(1, 1 - (Number(j.lp) || 0)), why });
    };
    if (C.quests) {
      for (const quest of C.quests.list) {
        if (state.excludedQuests[quest.id]) continue;
        for (const r of quest.reqs) {
          if (r.kind === 'job' && !r.solved) add(C.jobs.byId[r.jobId], 'quest "' + quest.title + '"');
          if (r.kind === 'item' && G.bagCount(r.itemId) < (r.count || 1) && !jobSources(baseId(r.itemId)).length) {
            const ls = lockedSources(baseId(r.itemId))[0];
            if (ls) add(ls.job, G.itemName(r.itemId) + ' for "' + quest.title + '"');
          }
        }
      }
    }
    if (C.craft) {
      for (const r of craftTargets()) {
        for (const x of r.resources) {
          if (jobSources(x.base).length) continue;
          const ls = lockedSources(x.base)[0];
          if (ls) add(ls.job, G.itemName(x.base) + ' for crafting');
        }
      }
    }
    return Array.from(out.values()).sort((a, b) => a.short - b.short);
  }
  // XP per energy of a job's best run length (locked jobs too: the game lists their rewards).
  function jobXpPE(j) {
    let best = 0;
    for (const d of j.durs || []) if (d.cost > 0 && d.xp > 0) best = Math.max(best, d.xp / d.cost);
    if (!best) {
      const def = G.jobDef(j.id);
      if (def && Number(def.experience) > 0 && Number(def.energy) > 0) best = Number(def.experience) / Number(def.energy);
    }
    return best;
  }
  // The locked job worth opening for XP: more XP per energy than the best job you can do now (by 10 %+),
  // the most extra XP per skill point needed. {job, xp, best, short, skill, weights} or null.
  function xpUnlockTarget() {
    if (!C.jobs) return null;
    const all = Object.values(C.jobs.byId);
    const bestNow = all.filter((j) => j.doable).reduce((m, j) => Math.max(m, jobXpPE(j)), 0);
    let pick = null;
    for (const j of all) {
      if (j.doable) continue;
      const xp = jobXpPE(j);
      if (!(xp > bestNow * 1.1)) continue;
      const def = G.jobDef(j.id);
      const w = (def && def.skills) || {};
      const skill = Object.keys(w).filter((k) => SKILL_ATTR[k]).sort((x, y) => Number(w[y]) - Number(w[x]))[0];
      if (!skill) continue;
      const short = Math.max(1, 1 - (Number(j.lp) || 0));
      const pts = Math.ceil(short / Math.max(1, Number(w[skill]) || 1));
      const value = (xp - bestNow) / pts;
      if (!pick || value > pick.value) pick = { job: j, xp, best: bestNow, short, pts, skill, weights: w, value };
    }
    return pick;
  }
  // Where the free points go: {attrs: {strength: n}, skills: {build: n, ...}, notes: [...]}.
  function skillPlanFor(freeA, freeS) {
    const s = S();
    const attrs = {};
    const skills = {};
    const notes = [];
    const attrTarget = SKILL_NAME[s.attrTarget] && !SKILL_ATTR[s.attrTarget] ? s.attrTarget : 'strength';
    const skillTarget = SKILL_ATTR[s.skillTarget] ? s.skillTarget : 'build';
    const focus = skillFocusNow();
    const xpT = focus === 'xp' ? xpUnlockTarget() : null;
    // XP focus: attribute points into the attribute whose skills that job weighs most (each point raises all 5).
    let aTarget = attrTarget;
    if (xpT) {
      const byAttr = {};
      for (const k of Object.keys(xpT.weights)) if (SKILL_ATTR[k]) byAttr[SKILL_ATTR[k]] = (byAttr[SKILL_ATTR[k]] || 0) + Number(xpT.weights[k]);
      aTarget = Object.keys(byAttr).sort((x, y) => byAttr[y] - byAttr[x])[0] || attrTarget;
    }
    if (focus === 'duel') aTarget = duelAttr();
    if (focus === 'xp' && !xpT) aTarget = duelAttr();
    if (focus === 'jobs') aTarget = jobsAttr();
    // v2.3.0: the balanced and jobs builds: attribute points to the attribute furthest below its share (gear counted half)
    if ((focus === 'balanced' || focus === 'jobs') && freeA > 0 && C.skillOv) Object.assign(attrs, goalAttrs(freeA, focus === 'jobs' ? jobsWeights() : balancedWeights()));
    else if (focus === 'balanced' && freeA > 0) Object.assign(attrs, balancedAttrs(freeA));
    else if (freeA > 0) attrs[aTarget] = freeA;
    let leftS = freeS;
    // v2.5.0: a share of every batch to Health (you: "skills need to go to health"): more HP, fewer jobs too dangerous
    const hPct = Math.max(0, Math.min(100, Number(s.skillHealthPct) || 0));
    if (leftS > 0 && hPct > 0 && (focus === 'jobs' || focus === 'balanced')) {
      const hp = Math.min(leftS, Math.round((leftS * hPct) / 100));
      if (hp > 0) {
        skills.health = (skills.health || 0) + hp;
        leftS -= hp;
        notes.push(hp + ' to Health (' + hPct + '% of new points)');
      }
    }
    const maxUnlock = Math.max(0, Number(s.skillUnlockMax) || 0);
    let towards = null; // v2.5.0: the quest job too far to open in one go
    for (const b of blockedJobs()) {
      if (leftS <= 0 || !maxUnlock) break;
      const def = G.jobDef(b.job.id);
      const w = (def && def.skills) || {};
      // the attribute points already planned raise every skill of that attribute by one
      let short = b.short;
      for (const k of Object.keys(w)) if (SKILL_ATTR[k] && attrs[SKILL_ATTR[k]]) short -= attrs[SKILL_ATTR[k]] * Number(w[k]);
      if (short <= 0) {
        notes.push(b.job.name + ' (' + b.why + ') opens with the attribute points');
        continue;
      }
      const best = Object.keys(w).filter((k) => SKILL_ATTR[k]).sort((x, y) => Number(w[y]) - Number(w[x]))[0];
      if (!best) continue;
      const pts = Math.ceil(short / Math.max(1, Number(w[best]) || 1));
      if (pts > Math.min(leftS, maxUnlock)) {
        if (!towards && /quest "|for "/.test(b.why)) towards = { b, best, short, w };
        continue;
      }
      skills[best] = (skills[best] || 0) + pts;
      leftS -= pts;
      notes.push(pts + ' to ' + SKILL_NAME[best] + ' to open ' + b.job.name + ' (' + b.why + ')');
    }
    // v2.5.0: a quest job too far to open in one go still gets half the batch, towards it (you: "labor points, since I
    // need to get more jobs"), spread over its skills by their weight
    if (leftS > 0 && towards && maxUnlock && focus !== 'build' && focus !== 'duel') {
      const n = Math.ceil(leftS / 2);
      const ks = Object.keys(towards.w).filter((k) => SKILL_ATTR[k]).sort((x, y) => Number(towards.w[y]) - Number(towards.w[x]));
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const k = ks[i % Math.min(2, ks.length)];
        skills[k] = (skills[k] || 0) + 1;
        lp += Number(towards.w[k]) || 1;
      }
      leftS -= n;
      notes.push(n + ' towards ' + towards.b.job.name + ' (' + towards.b.why + '): ' + Math.max(0, Math.ceil(towards.short - lp)) + ' labor points to go');
    }
    if (leftS > 0 && xpT) {
      skills[xpT.skill] = (skills[xpT.skill] || 0) + leftS;
      let short = xpT.short - leftS * Number(xpT.weights[xpT.skill] || 1);
      for (const k of Object.keys(xpT.weights)) if (SKILL_ATTR[k] && attrs[SKILL_ATTR[k]]) short -= attrs[SKILL_ATTR[k]] * Number(xpT.weights[k]);
      notes.push('working towards ' + xpT.job.name + ' (' + xpT.xp.toFixed(1) + ' XP per energy, your best now ' + xpT.best.toFixed(1) + ')' + (short <= 0 ? ': it opens now' : ': ' + Math.ceil(short) + ' labor points to go'));
      leftS = 0;
    }
    if (leftS > 0 && (focus === 'balanced' || focus === 'jobs') && C.skillOv) {
      // v2.3.0: to the skills furthest below their share, counting what you have (gear half) and what is planned above
      const have = skillHave();
      for (const k of Object.keys(skills)) have[k] = (Number(have[k]) || 0) + skills[k];
      for (const k of Object.keys(attrs)) for (const sk of Object.keys(SKILL_ATTR)) if (SKILL_ATTR[sk] === k) have[sk] = (Number(have[sk]) || 0) + attrs[k];
      const add = goalPoints(leftS, focus === 'jobs' ? jobsWeights() : balancedWeights(), have, {});
      for (const k of Object.keys(add)) skills[k] = (skills[k] || 0) + add[k];
      const top = Object.keys(add).sort((a, b) => add[b] - add[a]).map((k) => SKILL_NAME[k]);
      notes.push((focus === 'jobs' ? 'jobs & quests build' : 'balanced build') + ': to what is furthest below its share (' + top.join(', ') + '; gear counted half)');
      leftS = 0;
    }
    if (leftS > 0 && focus === 'balanced') {
      const have = Object.assign({}, balGiven('s'));
      for (const k of Object.keys(skills)) have[k] = (Number(have[k]) || 0) + skills[k];
      const add = sharePoints(leftS, balancedWeights(), have, {});
      for (const k of Object.keys(add)) skills[k] = (skills[k] || 0) + add[k];
      notes.push(noDuels() ? 'balanced build: your best XP jobs\' skills, health (no duels)' : 'balanced build: ' + duelStyle() + ' duel skills, your best XP jobs\' skills, health');
      leftS = 0;
    }
    if (leftS > 0 && focus === 'jobs') {
      // v2.0.6: each point to the skill furthest below its share of the jobs build (the same target the reskill uses).
      const have = Object.assign({}, (C.skillOv && C.skillOv.skills) || {});
      for (const k of Object.keys(skills)) have[k] = (Number(have[k]) || 0) + skills[k];
      for (const k of Object.keys(attrs)) for (const sk of Object.keys(SKILL_ATTR)) if (SKILL_ATTR[sk] === k) have[sk] = (Number(have[sk]) || 0) + attrs[k];
      const add = sharePoints(leftS, jobsWeights(), have, {});
      for (const k of Object.keys(add)) skills[k] = (skills[k] || 0) + add[k];
      notes.push('jobs & quests build: job, quest and crafting skills, health, riding' + (noDuels() ? '' : ', duels after'));
      leftS = 0;
    }
    if (leftS > 0 && focus !== 'build') {
      // Duel build (or XP with no job worth opening): your duel skills, each towards its share.
      const have = Object.assign({}, (C.skillOv && C.skillOv.skills) || {});
      for (const k of Object.keys(skills)) have[k] = (Number(have[k]) || 0) + skills[k];
      for (const k of Object.keys(attrs)) for (const sk of Object.keys(SKILL_ATTR)) if (SKILL_ATTR[sk] === k) have[sk] = (Number(have[sk]) || 0) + attrs[k];
      const add = duelPoints(leftS, have, {});
      for (const k of Object.keys(add)) skills[k] = (skills[k] || 0) + add[k];
      notes.push(duelStyle() + ' duel build' + (focus === 'xp' ? ' (no locked job gives clearly more XP)' : ''));
      leftS = 0;
    }
    if (leftS > 0) skills[skillTarget] = (skills[skillTarget] || 0) + leftS;
    return { attrs, skills, notes };
  }
  async function maybeSkills() {
    const s = S();
    if (!s.autoSkills || s.dryRun || now() < (C.skillWait || 0)) return false;
    C.skillWait = now() + 20 * 60000;
    let r;
    try {
      r = await ajax('mode', 'skill', 'overview', {});
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (!r || r.error) {
      logOnce('skillerr', 'Could not read your skill points: ' + errText(r), 'warn');
      C.skillWait = now() + 3600000;
      return false;
    }
    const freeA = Math.max(0, Number(r.open_attrPoints) || 0);
    const freeS = Math.max(0, Number(r.open_skillPoints) || 0);
    state.skillSeen = { a: freeA, s: freeS, at: now(), build: Number(r.skills && r.skills.build) || 0 };
    C.skillOv = skillOvFrom(r); // v2.3.0: with what your gear adds
    if (!freeA && !freeS) return false;
    // v1.9.7: points freed at the shaman for a queued shift go where the shift says first.
    const shTo = shiftTargets(freeS);
    const plan = skillPlanFor(freeA, freeS - sumObj(shTo));
    for (const k of Object.keys(shTo)) plan.skills[k] = (plan.skills[k] || 0) + shTo[k];
    if (sumObj(shTo)) plan.notes.unshift('skill shift: ' + sumObj(shTo) + ' freed at the shaman');
    const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
    const data = JSON.stringify({ attribute_modifications: plan.attrs, skill_modifications: plan.skills, attribute_points_used: sum(plan.attrs), skill_points_used: sum(plan.skills) });
    let res;
    try {
      res = await ajax('call', 'skill', 'save_skill_changes', { modifier: 'add', data });
    } catch (e) {
      res = { error: true, msg: e.message };
    }
    if (!res || res.error) {
      C.skillWait = now() + 6 * 3600000;
      log('Could not spend skill points: ' + errText(res), 'warn');
      return false;
    }
    const text = Object.keys(plan.attrs).map((k) => plan.attrs[k] + ' → ' + SKILL_NAME[k]).concat(Object.keys(plan.skills).map((k) => plan.skills[k] + ' → ' + SKILL_NAME[k])).join(', ');
    if (skillFocusNow() === 'balanced') {
      for (const k of Object.keys(plan.attrs)) bump(balGiven('a'), k, plan.attrs[k]);
      for (const k of Object.keys(plan.skills)) bump(balGiven('s'), k, plan.skills[k]);
    }
    log('Skill points spent: ' + text + (plan.notes.length ? ' (' + plan.notes.join('; ') + ')' : '') + '.', 'good');
    if (sumObj(shTo)) shiftSpent(shTo);
    C.skillOv = null; // re-read for the Skills tab
    noteExtra('skills', text);
    if (C.jobs) C.jobs.at = 0; // labor points changed
    if (C.quests) C.quests.at = 0; // "Skill points distributed" steps
    if (C.build) C.build.at = 0;
    return true;
  }

  // ---- "Window: Daily tasks opened" and similar quest steps: open that window once
  // The game's window whose name fits the words ("fort battle overview" -> FortOverviewWindow). Returns its name.
  function openGameWindow(name) {
    const words = String(name).toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && w !== 'window' && w !== 'tab');
    if (!words.length) return '';
    const known = { daily: ['DailyActivitiesWindow'], fort: ['FortOverviewWindow', 'FortBattleOverviewWindow', 'FortWindow'] };
    const cands = [];
    for (const w of words) for (const k of known[w] || []) cands.push({ k, score: 99 });
    let keys = [];
    try {
      keys = Object.keys(window).filter((k) => /Window$/.test(k));
    } catch (e) {
      keys = [];
    }
    for (const k of keys) {
      const lk = k.toLowerCase();
      const score = words.filter((w) => lk.includes(w)).length;
      if (score) cands.push({ k, score });
    }
    cands.sort((a, b) => b.score - a.score || a.k.length - b.k.length);
    for (const c of cands) {
      try {
        const w = window[c.k];
        if (w && typeof w.open === 'function') {
          w.open();
          return c.k;
        }
      } catch (e) {
        /* try the next one */
      }
    }
    return '';
  }
  async function openQuestWindows() {
    if (!C.quests || S().dryRun || now() < (C.winWait || 0)) return false;
    C.winWait = now() + 10 * 60000;
    for (const quest of C.quests.list) {
      for (const r of quest.reqs) {
        if (r.solved || r.kind === 'item' || r.kind === 'job') continue;
        const m = String(r.info || '').match(/^Window:\s*(.+?)\s+opened$/i);
        if (!m) continue;
        const name = m[1].toLowerCase();
        const key = 'win' + quest.id + ':' + name;
        if (!state.winTried || typeof state.winTried !== 'object') state.winTried = {};
        if (now() - (state.winTried[key] || 0) < 2 * 3600000) continue; // tried lately: the quest log may not have caught up
        state.winTried[key] = now();
        const opened = openGameWindow(name);
        if (!opened && /daily/.test(name)) {
          try {
            await ajax('mode', 'daily', 'get_data', {});
          } catch (e) {
            /* no daily window here */
          }
        }
        if (opened) log('Opened the game\'s ' + opened + ' for quest "' + quest.title + '" (' + r.info + ').');
        else logOnce('nowin' + key, 'Quest "' + quest.title + '": ' + r.info + ': I could not find that window. Open it yourself once (the step ticks then).', 'warn');
        if (C.quests) C.quests.at = 0;
        return true;
      }
    }
    return false;
  }

  // ---- using items that help: XP and money items at once; energy items when out of energy with work waiting;
  // health items instead of a long sleep. Buffs, fort battle items and anything on the "never use" list are kept.
  function itemUseKind(it) {
    if (!it || it.usetype !== 'use' || it.type !== 'yield' || keepItem(it)) return '';
    const name = strip(it.name);
    if (/fort|battle|weightstone|nugget|lottery|ticket|key\b/i.test(name)) return '';
    const bonus = strip([].concat(it.usebonus || [], it.description || '').join(' '));
    if (/experience|\bxp\b/i.test(bonus)) return 'xp';
    if (/\$\s*\d|dollar|\bmoney\b/i.test(bonus)) return 'money';
    if (/energy/i.test(bonus)) return 'energy';
    if (/health|hit ?points|\bhp\b/i.test(bonus)) return 'hp';
    return '';
  }
  function usableHelpers() {
    const never = state.neverUse || {};
    return G.bagItems()
      .map((x) => ({ x, kind: itemUseKind(x.item) }))
      .filter((o) => o.kind && !never[baseId(o.x.itemId)]);
  }
  async function maybeUseHelpers(q) {
    const s = S();
    if (!s.useItems || s.dryRun || now() < (C.helperWait || 0)) return false;
    C.helperWait = now() + 60000;
    const e = pct(G.energy(), G.maxEnergy());
    const h = pct(G.health(), G.maxHealth());
    const busyJob = q.some((t) => tType(t) === 'job');
    for (const o of usableHelpers()) {
      const want =
        o.kind === 'xp' || o.kind === 'money' ||
        (o.kind === 'energy' && !s.energyFirst && e < 15 && !busyJob) || // energyFirst: eaten when a job needs it
        (o.kind === 'hp' && h < Math.max(15, (Number(s.hpSleepPct) || 10) + 10));
      if (!want) continue;
      const nm = G.itemName(o.x.itemId);
      const r = await useItem(o.x.itemId);
      if (r.error) {
        C.helperWait = now() + 3600000;
        logOnce('useerr' + baseId(o.x.itemId), 'Could not use ' + nm + ': ' + r.error, 'warn');
        return false;
      }
      const amt = o.kind === 'energy' ? energyAmt(o.x.item) : o.kind === 'hp' ? hpAmt(o.x.item) : 0;
      if (amt > 0) setBar(o.kind, (o.kind === 'energy' ? G.energy() : G.health()) + amt);
      log('Used ' + nm + ' (' + o.kind + ')' + (r.got.length ? ': ' + r.got.join(', ') : '') + '.', 'good');
      noteExtra('items', 'Used ' + nm);
      return true;
    }
    return false;
  }

  // ---- v1.9.3 job items: "+50 labor points towards Transporting prisoners" (Strengthening Handcuffs and the like).
  // Used when one opens a job a quest (or crafting) is blocked on: the labor points it gives cover what is missing.
  // Not used for jobs you can already do, so none are wasted.
  function jobBoosts(it) {
    const t = itemText(it);
    const out = [];
    const re = /\+?\s*(\d+)\s*labou?r points?\s*(?:towards|for|on|to)\s+(.+?)(?=\s*\+\s*\d|\s*\buses?\b|\s*$)/gi;
    let m;
    while ((m = re.exec(t))) out.push({ lp: Number(m[1]), job: strip(m[2]).replace(/[.,;:]+$/, '').trim().toLowerCase() });
    return out;
  }
  // v2.1.4: an item in the bag that adds at least `short` labor points for this job: {itemId, name, lp} or null.
  function boostFor(job, short) {
    if (!S().jobBoostItems || !job) return null;
    const name = strip(job.name || '').toLowerCase();
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it || it.usetype !== 'use' || keepItem(it)) continue;
      const hit = jobBoosts(it).find((o) => o.job === name && o.lp >= short);
      if (hit) return { itemId: x.itemId, name: strip(it.name), lp: hit.lp };
    }
    return null;
  }
  async function maybeJobBoost() {
    const s = S();
    if (!s.jobBoostItems || s.dryRun || !C.jobs || now() < (C.boostWait || 0)) return false;
    C.boostWait = now() + 5 * 60000;
    const blocked = blockedJobs();
    if (!blocked.length) return false;
    if (!state.boostTried || typeof state.boostTried !== 'object') state.boostTried = {};
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it || it.usetype !== 'use' || keepItem(it)) continue;
      const boosts = jobBoosts(it);
      if (!boosts.length) continue;
      for (const b of blocked) {
        const name = strip(b.job.name || '').toLowerCase();
        const hit = boosts.find((o) => o.job === name);
        if (!hit) continue;
        const nm = strip(it.name);
        if (hit.lp < b.short) {
          logOnce('boostshort' + b.job.id + ':' + baseId(x.itemId), nm + ' gives +' + hit.lp + ' labor points for ' + b.job.name + ', but ' + b.short + ' are missing (' + b.why + '): kept.');
          continue;
        }
        const key = b.job.id + ':' + baseId(x.itemId);
        if (now() - (state.boostTried[key] || 0) < 12 * 3600000) continue; // used lately: the job list catches up
        state.boostTried[key] = now();
        const r = await useItem(x.itemId);
        if (r.error) {
          log('Could not use ' + nm + ': ' + r.error, 'warn');
          return false;
        }
        log('Used ' + nm + ': +' + hit.lp + ' labor points for ' + b.job.name + ', which was ' + b.short + ' short (' + b.why + ').', 'good');
        noteExtra('items', 'Used ' + nm + ' for ' + b.job.name);
        C.jobs.at = 0; // read the labor points again
        return true;
      }
    }
    return false;
  }

  // ---- market and shops (home town): buy what a quest needs and no job gives, sell surplus for more than the
  // general store pays, and pick up what finished. Every price is checked against your limits first.
  const SHOP_WINDOWS = ['building_tailor', 'building_general', 'building_gunsmith'];
  function marketBudget() {
    const d = dayCount('market');
    return Math.max(0, (Number(S().marketDayMax) || 0) - d.n);
  }
  function spend(n) {
    dayCount('market').n += Math.max(0, Number(n) || 0);
  }
  function parseOffer(o) {
    return {
      id: Number(o.market_offer_id),
      itemId: Number(o.item_id),
      base: baseId(o.item_id),
      count: Number(o.item_count) || 1,
      buyNow: o.max_price === null || o.max_price === undefined || o.max_price === '' ? 0 : Number(o.max_price) || 0,
      ends: Number(o.auction_ends_in) || 0,
      seller: Number(o.seller_player_id) || 0,
      town: strip(o.market_town_name || ''),
      x: Number(o.market_town_x) || 0,
      y: Number(o.market_town_y) || 0,
      direction: o.direction === 'BUY' ? 'BUY' : 'SELL',
    };
  }
  async function marketSearch(pattern, buyOrders, type) {
    let r;
    try {
      r = await ajax('call', 'building_market', 'search', { pattern: pattern || '', nav: 'first', page: 1, sort: 'bid', order: 'asc', type: type || '', level_range_min: '0', level_range_max: '', usable: false, has_effect: false, visibility: 2, direction_sell: !buyOrders, direction_buy: !!buyOrders });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (!r || r.error) {
      logOnce('mkterr', 'Market search failed: ' + errText(r), 'warn');
      return null;
    }
    const list = (r.msg && r.msg.search_result) || [];
    return list.map(parseOffer).filter((o) => o.ends > 0 && o.seller !== Number(Character.playerId));
  }
  const atHomeMarket = (o) => {
    const h = G.homeTown();
    return !!h && ((o.x === h.x && o.y === h.y) || (!!o.town && o.town === h.name));
  };
  async function fetchAllMarket() {
    const h = G.homeTown();
    if (!h) return;
    let r;
    try {
      r = await ajax('call', 'building_market', 'fetch_all', { townId: h.id });
    } catch (e) {
      return;
    }
    const got = Number(r && r.msg && r.msg.money) || 0;
    if (got > 0) {
      log('Picked up $' + num(got) + ' from the market in ' + h.name + '.', 'good');
      noteExtra('market', 'Picked up $' + num(got));
    }
  }
  // Items your quests need that no job you can do gives (Black headband, Roll of cloth, …).
  function questBuyList() {
    if (!C.quests) return [];
    const out = new Map();
    for (const quest of C.quests.list) {
      if (state.excludedQuests[quest.id]) continue;
      for (const r of quest.reqs) {
        if (!r.itemId || (r.kind !== 'item' && r.kind !== 'wear') || r.solved) continue;
        const base = baseId(r.itemId);
        if (eventItem(base)) continue; // v2.5.0: an event item: the market can't trade it
        const need = r.kind === 'wear' ? 1 : r.count || 1;
        // v2.1.4: bought and waiting at another town's market counts as had (live: Cigars bought for $1,500, then again
        // for $3,000 before the first one was picked up, and a third planned at $9,900).
        const waiting = (Array.isArray(state.pickups) ? state.pickups : []).filter((p) => p && p.base === base && now() - p.at < 14 * 86400000).reduce((a, p) => a + (Number(p.count) || 1), 0);
        const have = G.bagCount(r.itemId) + waiting + (r.kind === 'wear' && G.wornId((G.item(r.itemId) || {}).type) === fullId(base) ? 1 : 0);
        if (have >= need) continue;
        if (jobSources(base).length) continue; // a job you can do drops it: farmed, not bought
        if (questRecipeFor(base)) continue; // v1.9.5: one of your recipes makes it: crafted, not bought
        if (C.jobs && fallbackJobs(base, 'auto').length) continue; // the game lists a job for it: farmed
        if (quest.reqs.some((x) => x.kind === 'job' && C.jobs && C.jobs.byId[x.jobId] && C.jobs.byId[x.jobId].doable)) continue; // quest-only drop of its own job
        const e = out.get(base) || { base, itemId: fullId(base), need: 0, quests: [] };
        e.need += need - have;
        e.quests.push(quest.title);
        out.set(base, e);
      }
    }
    return Array.from(out.values());
  }
  async function buyFromShop(e, h) {
    for (const win of SHOP_WINDOWS) {
      let r;
      try {
        r = await ajax('mode', win + '&town_id=' + h.id, '', {});
      } catch (err) {
        continue;
      }
      if (!r || r.error) continue;
      const inv = (r.trader_inv || []).map((x) => Number(x && x.item_id));
      const hit = inv.find((id) => baseId(id) === e.base);
      if (!hit) continue;
      const it = G.item(hit) || {};
      const price = Math.ceil((Number(it.price) || 0) * (r.charge != null ? Number(r.charge) || 1 : 1));
      const cap = Math.min(Number(S().marketBuyMax) || 0, marketBudget());
      if (!(price > 0) || price > cap) {
        logOnce('shopcap' + e.base, G.itemName(hit) + ' is sold at the ' + win.replace('building_', '') + ' for $' + num(price) + ', over your limit ($' + num(cap) + ').', 'warn');
        return false;
      }
      let b;
      try {
        b = await ajax('call', win, 'buy', { item_id: hit, town_id: h.id, last_inv_id: G.lastInvId() });
      } catch (err) {
        b = { error: true, msg: err.message };
      }
      if (!b || b.error || b.expressoffer) {
        log('Could not buy ' + G.itemName(hit) + ': ' + (b && b.expressoffer ? 'not standing in the town' : errText(b)), 'warn');
        if (state.wanted && state.wanted[e.base]) state.wanted[e.base].failAt = now(); // the cash kept for it is free again
        return false;
      }
      try {
        if (b.changes && typeof Bag.updateChanges === 'function') Bag.updateChanges(b.changes);
      } catch (err) {
        /* the bag catches up on the next reload */
      }
      spend(price);
      if (state.wanted) delete state.wanted[e.base];
      try {
        if (typeof Character.setMoney === 'function' && b.money != null && isFinite(Number(b.money))) Character.setMoney(Number(b.money));
      } catch (err) {
        /* the top bar catches up on the next reload */
      }
      log('Bought ' + G.itemName(hit) + ' at the ' + win.replace('building_', '') + ' for $' + num(price) + ' (for "' + e.quests[0] + '").', 'good');
      noteExtra('market', 'Bought ' + G.itemName(hit) + ' $' + num(price) + ' (shop)');
      return true;
    }
    return false;
  }
  async function buyFromMarket(e) {
    const name = G.itemName(e.itemId);
    const offers = await marketSearch(name, false);
    if (!offers) return false;
    const cap = Math.min(e.cap != null ? Number(e.cap) || 0 : Number(S().marketBuyMax) || 0, marketBudget()); // v2.4.0: e.cap (upgrade copies)
    const h = G.homeTown();
    const pickupSecs = (Number(S().marketPickupMin) || 0) * 60;
    const reach = (o) => atHomeMarket(o) || (pickupSecs > 0 && h && o.x && wayTime(h, o) <= pickupSecs && !!marketTownAt(o.x, o.y));
    const ok = offers.filter((o) => o.base === e.base && o.buyNow > 0 && o.buyNow / o.count <= cap && o.buyNow <= cap * Math.max(1, e.need) && reach(o)).sort((a, b) => a.buyNow / a.count - b.buyNow / b.count || (atHomeMarket(b) ? 1 : 0) - (atHomeMarket(a) ? 1 : 0));
    const pick = ok[0];
    if (!pick) {
      const any = offers.filter((o) => o.base === e.base && o.buyNow > 0).sort((a, b) => a.buyNow - b.buyNow)[0];
      if (any) logOnce('mktfar' + e.base, name + ' is on the market for $' + num(any.buyNow) + ' in ' + (any.town || 'another town') + (any.buyNow / any.count > cap ? ' (over your limit $' + num(cap) + ')' : ' (too far from home to pick up: more than ' + (Number(S().marketPickupMin) || 0) + ' min)') + '.', 'warn');
      return false;
    }
    let r;
    try {
      r = await ajax('call', 'building_market', 'bid', { bidtype: G.cash() >= pick.buyNow ? 0 : 1, bid: pick.buyNow, market_offer_id: pick.id, direction: 'SELL' });
    } catch (err) {
      r = { error: true, msg: err.message };
    }
    if (!r || r.error) {
      log('Could not buy ' + name + ' on the market: ' + errText(r), 'warn');
      if (state.wanted && state.wanted[e.base]) state.wanted[e.base].failAt = now();
      return false;
    }
    spend(pick.buyNow);
    const home = atHomeMarket(pick);
    log('Bought ' + pick.count + '× ' + name + ' on the market for $' + num(pick.buyNow) + ' (for "' + e.quests[0] + '")' + (home ? '.' : ': it waits at the ' + (pick.town || 'other') + ' market; I\'ll walk there and pick it up.'), 'good');
    noteExtra('market', 'Bought ' + pick.count + '× ' + name + ' $' + num(pick.buyNow) + ' (market' + (home ? '' : ', ' + pick.town) + ')');
    if (home) await fetchAllMarket();
    else {
      if (!Array.isArray(state.pickups)) state.pickups = [];
      state.pickups.push({ town: marketTownAt(pick.x, pick.y), name: pick.count + '× ' + name, at: now(), base: e.base, count: Number(pick.count) || 1 });
    }
    if (state.wanted) delete state.wanted[e.base];
    return true;
  }
  // Nobody sells it now: a "wanted" order at your home market, so a seller can fill it while you farm.
  async function placeBuyOrder(e, h) {
    if (!state.buyOrders || typeof state.buyOrders !== 'object') state.buyOrders = {};
    const days = 3;
    const prev = state.buyOrders[e.base];
    if (prev && now() - prev.at < days * 86400000) return false;
    const it = G.item(e.itemId) || {};
    const floor = Math.max(1, Number(it.sell_price) || 0);
    const cap = Math.min(e.cap != null ? Number(e.cap) || 0 : Number(S().marketBuyMax) || 0, marketBudget()); // v2.4.0: e.cap (upgrade copies)
    const unit = Math.min(cap, Math.max(floor, Number(it.price) || 0 || Math.min(cap, 50)));
    if (!(unit >= floor) || unit > cap) return false;
    const count = Math.max(1, e.need);
    let r;
    try {
      r = await ajax('call', 'building_market', 'putup', { town_id: h.id, item_id: e.itemId, itemcount: count, auctioncount: 1, sellrights: 2, auctionlength: days, description: '', direction: 'BUY', bidtype: 1, maxprice: unit * count });
    } catch (err) {
      r = { error: true, msg: err.message };
    }
    state.buyOrders[e.base] = { at: now(), price: unit * count, ok: !(r && r.error) };
    if (r && r.error && /can.?t be sold|cannot be sold|not be sold|not tradeable|not tradable/i.test(errText(r))) {
      (state.eventItems || (state.eventItems = {}))[e.base] = now();
      log(G.itemName(e.itemId) + " can't be traded on the market: an event item. It only comes from the event itself (its tasks, boxes or quest line), so the bot no longer looks for it on the market or orders it. The quest that needs it waits for you.", 'warn');
      save();
      return false;
    }
    if (!r || r.error) {
      logOnce('order' + e.base, 'Could not place a buy order for ' + G.itemName(e.itemId) + ': ' + errText(r), 'warn');
      return false;
    }
    spend(unit * count);
    log('Buy order at the ' + h.name + ' market: ' + count + '× ' + G.itemName(e.itemId) + ' for $' + num(unit * count) + ' (' + days + ' days; for "' + e.quests[0] + '").', 'good');
    noteExtra('market', 'Wanted ' + count + '× ' + G.itemName(e.itemId) + ' $' + num(unit * count));
    return true;
  }
  // Surplus products into buy orders that pay more than the store (sold at once), else listed for a little
  // under the shop price (only when that clears the market fee by your minimum profit). Unsold items come back.
  async function sellOnMarket(h) {
    const s = S();
    if (!state.listed || typeof state.listed !== 'object') state.listed = {};
    let did = 0;
    const gearList = (s.sellSpareGear === 'market' ? gearSellCandidates().filter((g) => !gearForShop(g)).slice(0, 4) : []).concat(recipeSellCandidates().filter((g) => !gearForShop(g)).slice(0, 4)); // v2.4.0: recipes too
    // v1.9.9: spare gear is listed even with "sell products on the market" off (the helper character keeps that off)
    for (const x of (s.marketSell ? sellCandidates().slice(0, 6) : []).concat(gearList)) {
      const it = G.item(x.itemId) || {};
      const shopTotal = x.count * x.price;
      const minProfit = Math.max(1, Number(s.marketMinProfit) || 0);
      // v1.9.9: the helper character sells into no one's buy orders but its owner's (its helper script fills those)
      const orders = isHelperChar() ? [] : await marketSearch(x.name, true);
      const fill = (orders || []).filter((o) => o.base === x.base && o.count <= x.count && o.buyNow > 0 && atHomeMarket(o) && o.buyNow - o.count * x.price >= minProfit).sort((a, b) => b.buyNow / b.count - a.buyNow / a.count)[0];
      if (fill) {
        let r;
        try {
          r = await ajax('call', 'building_market', 'bid', { bidtype: 0, bid: fill.buyNow, market_offer_id: fill.id, direction: 'BUY' });
        } catch (err) {
          r = { error: true, msg: err.message };
        }
        if (r && !r.error) {
          log('Sold ' + fill.count + '× ' + x.name + ' into a buy order for $' + num(fill.buyNow) + ' (the store pays $' + num(fill.count * x.price) + ').', 'good');
          noteExtra('market', 'Sold ' + fill.count + '× ' + x.name + ' $' + num(fill.buyNow) + ' (buy order)');
          bump(R().sold, x.name, fill.count);
          R().soldMoney += fill.buyNow;
          did++;
          continue;
        }
      }
      const prev = state.listed[x.base];
      if (prev && (now() - prev.at < (prev.days || 2) * 86400000 + 3600000 || prev.tries >= 1)) continue; // listed, or tried once: the store gets it
      const offers = await marketSearch(x.name, false);
      const rival = (offers || []).filter((o) => o.base === x.base && o.buyNow > 0).map((o) => o.buyNow / o.count).sort((a, b) => a - b)[0];
      let unit = Math.floor((Number(it.price) || x.price * 2) * 0.9);
      if (rival) unit = Math.min(unit, Math.floor(rival) - 1);
      const days = Math.max(1, Math.min(7, Number(s.listDays) || 5)); // v2.4.0
      const start = x.count * x.price + 10; // v2.4.0: the auction starts at the shop value + $10 ("auction price not high enough" below that)
      const total = Math.max(unit * x.count, start + 1);
      const fee = Math.ceil(Math.trunc(total * 0.02 * 10 + days * 3) / 10);
      if (!(unit > x.price) || total - fee - shopTotal < minProfit) {
        if (x.gear) state.listed[x.base] = { at: now(), days: 0, tries: 1, ok: false, shop: true }; // not worth it: the shop
        continue;
      }
      let r;
      if (x.gear) setSellPermit(x, x.count, total);
      try {
        r = await ajax('call', 'building_market', 'putup', { town_id: h.id, item_id: x.itemId, itemcount: x.count, auctioncount: 1, sellrights: 2, auctionlength: days, description: '', direction: 'SELL', bidtype: 0, auctionprice: start, maxprice: total });
      } catch (err) {
        r = { error: true, msg: err.message };
      }
      state.listed[x.base] = { at: now(), days, tries: ((prev && prev.tries) || 0) + (prev ? 1 : 0), ok: !(r && r.error) };
      if (!r || r.error) {
        logOnce('list' + x.base, 'Could not list ' + x.name + ' on the market: ' + errText(r), 'warn');
        continue;
      }
      log('Listed ' + x.count + '× ' + x.name + ' at the ' + h.name + ' market for $' + num(total) + ' (fee ~$' + fee + '; the store pays $' + num(shopTotal) + ').', 'good');
      noteExtra('market', 'Listed ' + x.count + '× ' + x.name + ' $' + num(total));
      did++;
    }
    return did;
  }
  // Offers at your home market priced under what the general store pays for them: bought and sold to the store
  // at once (a sure profit; nothing else is ever bought to resell).
  async function flipMarket(h) {
    const s = S();
    const offers = await marketSearch('', false, 'yield');
    if (!offers) return 0;
    let n = 0;
    for (const o of offers) {
      if (n >= 3 || !(o.buyNow > 0) || !atHomeMarket(o)) continue;
      const it = G.item(o.itemId) || {};
      const sp = Number(it.sell_price) || 0;
      const gain = sp * o.count - o.buyNow;
      if (!(sp > 0) || gain < Math.max(Number(s.marketMinProfit) || 0, o.buyNow * 0.15) || o.buyNow > Math.min(Number(s.marketBuyMax) || 0, marketBudget())) continue;
      let r;
      try {
        r = await ajax('call', 'building_market', 'bid', { bidtype: G.cash() >= o.buyNow ? 0 : 1, bid: o.buyNow, market_offer_id: o.id, direction: 'SELL' });
      } catch (err) {
        r = { error: true, msg: err.message };
      }
      if (!r || r.error) continue;
      spend(o.buyNow);
      await fetchAllMarket();
      const bi = G.bagItem(o.itemId);
      const invId = G.invId(bi);
      let sold = null;
      if (invId) {
        try {
          sold = await ajax('call', 'building_general', 'sell', { inv_id: invId, town_id: h.id, item_id: o.itemId, count: o.count, last_inv_id: G.lastInvId() });
        } catch (err) {
          sold = { error: true, msg: err.message };
        }
      }
      const name = G.itemName(o.itemId);
      if (sold && !sold.error) {
        log('Market deal: bought ' + o.count + '× ' + name + ' for $' + num(o.buyNow) + ' and sold it to the store for $' + num(sp * o.count) + ' (+$' + num(gain) + ').', 'good');
        noteExtra('market', 'Deal ' + o.count + '× ' + name + ' +$' + num(gain));
        n++;
      } else log('Market deal: bought ' + o.count + '× ' + name + ' for $' + num(o.buyNow) + '; selling it to the store waits for the next visit.', 'warn');
    }
    return n;
  }
  async function maybeMarket(q) {
    const s = S();
    const h = G.homeTown();
    const wait = questCashNeed() > 0 ? 3 * 60000 : 30 * 60000; // v1.9.4: something to buy: don't make it wait
    if (s.dryRun || !h || !G.inHomeTown() || now() - (state.lastMarketAt || 0) < wait) return false;
    const spareMarket = s.sellSpareGear === 'market';
    if (!s.marketBuyQuest && !s.marketSell && !spareMarket && !s.marketFlip && !s.helperAsk) return false;
    state.lastMarketAt = now();
    await pickupAndNote();
    let did = false;
    if (s.marketBuyQuest) {
      for (const e of questBuyList().slice(0, 3)) {
        if (marketBudget() <= 0) break;
        if ((await buyFromShop(e, h)) || (await buyFromMarket(e)) || (await placeBuyOrder(e, h))) did = true;
      }
    }
    if (s.helperAsk && (await askHelper(h))) did = true;
    if ((s.marketSell || spareMarket) && s.autoSell && (await sellOnMarket(h))) did = true;
    if (s.marketFlip && marketBudget() > 0 && (await flipMarket(h))) did = true;
    return did;
  }

  // ---- shopping list: items a quest needs that no job gives (Black headband, …). Hourly, from anywhere (reading
  // only): do you have one, is it sold in your home town's shops, is it on the market and where. Buying happens in
  // your home town (shops, home market, or a market offer in a town near home that is then picked up there).
  const DIRS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  const compass = (from, to) => (from && to ? DIRS[(Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) + 8) % 8] : '');
  function marketTownAt(x, y) {
    const h = G.homeTown();
    if (h && h.x === x && h.y === y) return { id: h.id, x, y, name: h.name };
    const towns = (C.map && C.map.towns) || {};
    for (const k in towns) {
      const t = towns[k];
      if (t && Number(t.x) === x && Number(t.y) === y) return { id: Number(t.town_id || k), x, y, name: strip(t.name) || 'town' };
    }
    return null;
  }
  function homeShopStage(key) {
    const b = C.build && C.build.list && C.build.list.find((x) => x.key === key);
    return b ? b.stage : 0;
  }
  const itemShopLevel = (it) => {
    const v = Number(it.traderlevel != null ? it.traderlevel : it.trader_level != null ? it.trader_level : it.shop_level);
    return isFinite(v) && v > 0 ? v : 0;
  };
  function buyCap() {
    return Math.min(Number(S().marketBuyMax) || 0, marketBudget());
  }
  // v1.9.4: cash the shopping list will spend in the home town (shop or home-market price within your limits): it is
  // kept out of the bank and doesn't count for the walk home to bank. An item that could not be bought frees it for 6 h.
  function questCashNeed() {
    const s = S();
    if (!s.marketBuyQuest) return 0;
    let sum = 0;
    for (const w of Object.values(state.wanted || {})) {
      if (!w || now() - (w.failAt || 0) < 6 * 3600000 || !wantedPlan(w).home) continue;
      const cap = buyCap();
      const price = w.shop && w.shop.price > 0 && w.shop.price <= cap ? w.shop.price : w.home && w.home.unit <= cap ? w.home.buyNow : w.near && w.near.unit <= cap ? w.near.buyNow : 0;
      sum += price;
    }
    return Math.min(sum, marketBudget());
  }
  // What the bot will do about it, in words (also decides the walk home).
  function wantedPlan(w) {
    const cap = buyCap();
    if (w.shop && w.shop.price > 0 && w.shop.price <= cap) return { home: true, text: 'buys it at the ' + w.shop.win + ' for $' + num(w.shop.price) + ' when home' };
    if (w.home && w.home.unit <= cap) return { home: true, text: 'buys it at your home market for $' + num(w.home.buyNow) + ' when home' };
    if (w.near && w.near.unit <= cap) return { home: true, text: 'buys it (at the home market) for $' + num(w.near.buyNow) + ', then picks it up in ' + (w.near.town || 'that town') + ' (' + fmtDur(Math.round(w.near.walk)) + ' from home)' };
    const over = (w.shop && w.shop.price > cap && w.shop.price) || (w.market && w.market.unit > cap && Math.round(w.market.unit));
    if (over) return { home: false, text: 'costs $' + num(over) + (w.shop && w.shop.price > cap ? '' : ' each') + ', over your limit of $' + num(cap) + ' (Settings → Money)' };
    if (!S().marketBuyQuest) return { home: false, text: 'buying is off (Settings → Money)' };
    return { home: false, text: 'a "wanted" order at your home market waits for a seller (placed next time home)' };
  }
  function wantedText(w) {
    const shop = w.shop
      ? 'sold at your ' + w.shop.win + ' ($' + num(w.shop.price) + ')'
      : w.shopUnread
        ? 'shops not readable from here (checked when home)'
        : 'not sold in your home shops' + (w.traderLevel > Math.max(homeShopStage('tailor'), homeShopStage('general')) ? ' (needs a level ' + w.traderLevel + ' shop; your tailor is ' + homeShopStage('tailor') + ', general store ' + homeShopStage('general') + ')' : '');
    const mk = w.marketErr
      ? 'market not readable from here'
      : w.market
        ? w.offers + ' on the market, cheapest $' + num(w.market.buyNow) + (w.market.count > 1 ? ' for ' + w.market.count : '') + ' in ' + (w.market.home ? 'your town' : (w.market.town || '?') + (isFinite(w.market.walk) ? ' (' + fmtDur(Math.round(w.market.walk)) + ' from home)' : ''))
        : 'none on the market' + (w.auctions ? ' with a buy-now price (' + w.auctions + ' auction' + (w.auctions > 1 ? 's' : '') + ' only)' : '');
    return w.name + ' (for "' + w.quests[0] + '"): you don\'t have one. ' + shop + '; ' + mk + '. Plan: ' + wantedPlan(w).text + '.';
  }
  async function checkWanted(force) {
    if (!S().marketBuyQuest && !force) return false;
    if (!force && now() < (C.wantWait || 0)) return false;
    if (!C.quests || !C.jobs) return false;
    C.wantWait = now() + 3600000;
    if (!state.wanted || typeof state.wanted !== 'object') state.wanted = {};
    const h = G.homeTown();
    const list = questBuyList();
    for (const k of Object.keys(state.wanted)) if (!list.some((e) => String(e.base) === k)) delete state.wanted[k];
    const pickupSecs = (Number(S().marketPickupMin) || 0) * 60;
    for (const e of list.slice(0, 4)) {
      const it = G.item(e.itemId) || {};
      const name = G.itemName(e.itemId);
      const w = { at: now(), base: e.base, name, need: e.need, quests: e.quests, traderLevel: itemShopLevel(it), level: Number(it.level) || 0, shop: null, shopUnread: false, market: null, home: null, near: null, offers: 0, auctions: 0, marketErr: false };
      if (h) {
        let unread = 0;
        for (const win of SHOP_WINDOWS) {
          let r;
          try {
            r = await ajax('mode', win + '&town_id=' + h.id, '', {});
          } catch (err) {
            r = null;
          }
          if (!r || r.error) {
            unread++;
            continue;
          }
          const hit = (r.trader_inv || []).map((x) => Number(x && x.item_id)).find((id) => baseId(id) === e.base);
          if (hit) {
            w.shop = { win: win.replace('building_', '').replace('general', 'general store'), price: Math.ceil((Number(it.price) || 0) * (r.charge != null ? Number(r.charge) || 1 : 1)) };
            break;
          }
        }
        w.shopUnread = !w.shop && unread === SHOP_WINDOWS.length;
      }
      const offers = await marketSearch(name, false);
      if (!offers) w.marketErr = true;
      else {
        const mine = offers.filter((o) => o.base === e.base);
        w.auctions = mine.filter((o) => !(o.buyNow > 0)).length;
        const buy = mine
          .filter((o) => o.buyNow > 0)
          .map((o) => Object.assign({}, o, { unit: o.buyNow / o.count, home: atHomeMarket(o), walk: h && o.x ? wayTime(h, o) : NaN }))
          .sort((a, b) => a.unit - b.unit);
        w.offers = buy.length;
        w.market = buy[0] || null;
        w.home = buy.find((o) => o.home) || null;
        w.near = (pickupSecs > 0 && buy.find((o) => !o.home && isFinite(o.walk) && o.walk <= pickupSecs && marketTownAt(o.x, o.y))) || null;
      }
      const prev = state.wanted[e.base];
      state.wanted[e.base] = w;
      const line = wantedText(w);
      if (!prev || wantedText(prev) !== line || force) log(line, wantedPlan(w).home ? 'good' : 'info');
    }
    return true;
  }
  // Something on the shopping list can be bought at home and home is near: walk home for it (every 3 h at most).
  async function shopWalk(q) {
    const s = S();
    const h = G.homeTown();
    if (!s.marketBuyQuest || s.dryRun || !h || G.inHomeTown() || typeof TaskWalk === 'undefined' || q.length > 1 || state.trip) return false;
    const w = Object.values(state.wanted || {}).find((x) => x && wantedPlan(x).home);
    if (!w || now() - (state.shopWalkAt || 0) < 3 * 3600000) return false;
    const from = queueEndPos(q);
    const secs = from ? wayTime(from, h) : NaN;
    if (!isFinite(secs) || secs > (Number(s.shopWalkMin) || 30) * 60) return false;
    state.shopWalkAt = now();
    let ok;
    try {
      ok = await queueTask(new TaskWalk(h.id, 'town'));
    } catch (e) {
      ok = false;
    }
    if (!ok) return false;
    state.lastMarketAt = 0; // shop as soon as it gets there
    log('Walking home to buy ' + w.name + ' (' + wantedPlan(w).text + ').', 'good');
    return true;
  }
  // Bought in another town's market: walk there and pick it up (the game keeps it at that market).
  async function pickupStep(q) {
    if (!Array.isArray(state.pickups) || !state.pickups.length || S().dryRun || typeof TaskWalk === 'undefined') return false;
    state.pickups = state.pickups.filter((p) => p && p.town && now() - p.at < 14 * 86400000);
    const p = state.pickups[0];
    if (!p) return false;
    const here = G.position();
    if (here && here.x === p.town.x && here.y === p.town.y) {
      let r;
      try {
        r = await ajax('call', 'building_market', 'fetch_all', { townId: p.town.id });
      } catch (e) {
        r = { error: true, msg: e.message };
      }
      if (r && r.error) {
        logOnce('pick' + p.town.id, 'Could not pick up ' + p.name + ' in ' + p.town.name + ': ' + errText(r), 'warn');
        p.at = 0; // dropped next time: you can pick it up yourself
        return false;
      }
      state.pickups.shift();
      log('Picked up ' + p.name + ' at the ' + p.town.name + ' market.', 'good');
      noteExtra('market', 'Picked up ' + p.name + ' in ' + p.town.name);
      reloadPage('show the item you picked up');
      return true;
    }
    if (q.length > 1 || state.trip || now() - (p.walkAt || 0) < 30 * 60000) return false;
    p.walkAt = now();
    let ok;
    try {
      ok = await queueTask(new TaskWalk(p.town.id, 'town'));
    } catch (e) {
      ok = false;
    }
    if (ok) log('Walking to ' + p.town.name + ' to pick up ' + p.name + ' (bought on the market).');
    return !!ok;
  }
  // Show a spot on the game map (the game's own map: hover the icon there to see who it is).
  function showOnMap(x, y) {
    for (const m of [window.GameMap, window.WMap, window.Map]) {
      try {
        if (m && typeof m.center === 'function') {
          m.center(x, y);
          return true;
        }
      } catch (e) {
        /* try the next one */
      }
    }
    return false;
  }

  // ---- items from your helper character (the helper character): it fills YOUR buy orders at your home market and nobody
  // else's, so nothing is ever listed where other players could buy it first. AutoFarm decides what to ask for:
  // quest items that take long to farm (or that no job gives), wearables only up to your level, and your wish list.
  // The price is the store's sell price (at least $1): the money goes to the helper's bank and comes back to you.
  function helperWishes() {
    if (!state.helperWishes || typeof state.helperWishes !== 'object') state.helperWishes = {};
    return state.helperWishes;
  }
  // Energy you'd spend farming `need` of an item at the best job for it (Infinity: no job you can do drops it).
  function farmEnergy(base, need) {
    let best = 0;
    for (const j of jobSources(base)) for (const d of j.durs) for (const i of d.items) if (i.base === base && d.cost > 0) best = Math.max(best, (i.expected * motFactor(estMot(j))) / d.cost);
    return best > 0 ? need / best : Infinity;
  }
  // What to ask the helper for now: [{base, name, want, have, why}].
  function helperWants() {
    const s = S();
    const out = new Map();
    const lv = G.level();
    const add = (base, want, why) => {
      const it = G.item(base) || {};
      if (Number(it.level) > lv) return; // a wearable you can't use yet
      const e = out.get(base) || { base, name: G.itemName(base), want: 0, have: G.bagCount(base), why: [] };
      e.want = Math.max(e.want, want);
      e.why.push(why);
      out.set(base, e);
    };
    if (C.quests && s.helperQuests) {
      const asked = new Set(questBuyList().map((e) => e.base)); // these already get a "wanted" order of their own
      for (const quest of C.quests.list) {
        if (state.excludedQuests[quest.id]) continue;
        for (const r of quest.reqs) {
          if (r.solved || !r.itemId || (r.kind !== 'item' && r.kind !== 'wear')) continue;
          const base = baseId(r.itemId);
          if (asked.has(base)) continue;
          const need = (r.kind === 'wear' ? 1 : r.count || 1) - G.bagCount(r.itemId);
          if (need <= 0) continue;
          const e = farmEnergy(base, need);
          if (e >= (Number(s.helperAskEnergy) || 30)) add(base, (questReserve()[base] || need), 'quest "' + quest.title + '"' + (isFinite(e) ? ' (~' + Math.round(e) + ' energy to farm)' : ''));
        }
      }
    }
    for (const k of Object.keys(helperWishes())) {
      const w = helperWishes()[k];
      if (w && Number(w.count) > 0) add(Number(k), Number(w.count), 'your wish list');
    }
    return Array.from(out.values()).filter((e) => e.want > e.have);
  }
  const isHelperChar = () => {
    const role = S().helperRole; // helper edition: you say which character this is
    if (role === 'helper') return true;
    if (role === 'main') return false;
    const me = typeof Character !== 'undefined' && typeof Character.name === 'string' ? strip(Character.name).toLowerCase() : '';
    if (me) return me === String(S().helperName || '').toLowerCase();
    return !!(window.TWH && window.TWH.version); // name not shown: the helper script only runs on the helper character
  };
  const helperRunning = () => !!(window.TWR && window.TWR.version && window.TWR !== window.TWAF);
  // The orders askHelper would post now, with their prices (also used to keep that much cash out of the bank:
  // a buy order is paid from the cash you carry when it goes up).
  function helperOrderPlan() {
    const s = S();
    if (!s.helperAsk || !s.helperName || isHelperChar()) return [];
    if (!state.helperPosted || typeof state.helperPosted !== 'object') state.helperPosted = {};
    if (!state.helperNoTrade || typeof state.helperNoTrade !== 'object') state.helperNoTrade = {};
    if (!state.helperUnit || typeof state.helperUnit !== 'object') state.helperUnit = {};
    const days = Math.max(1, Number(s.helperDays) || 3);
    const out = [];
    for (const w of helperWants().slice(0, 12)) {
      const prev = state.helperPosted[w.base];
      // An order from the last few days still counts as on its way (less what already arrived): never two orders.
      const pending = prev && now() - prev.at < days * 86400000 ? Math.max(0, prev.count - Math.max(0, w.have - (prev.had || 0))) : 0;
      const need = w.want - w.have - pending;
      if (need <= 0 || state.helperNoTrade[w.base]) continue;
      const it = G.item(w.base) || {};
      const floor = Math.max(1, Math.round(Number(it.sell_price) || 0));
      const full = Math.max(floor, Math.round(Number(it.price) || 0));
      // v1.9.2: the game refuses orders under an item's lowest price, and orders at the sell value were refused
      // live ("The item's auction price is too low"); one at the shop price went through. So orders start at the
      // shop price and double on "too low", up to 4× it. The money goes to your own helper, which sends it back.
      const top = full * 4;
      let unit = Math.max(full, Number(state.helperUnit[w.base]) || 0);
      if (unit > top) unit = top;
      const wish = helperWishes()[w.base];
      out.push({ w, pending, need, floor, full, top, unit, total: unit * need, gear: !!(wish && wish.gear) });
    }
    return out;
  }
  // Cash to keep out of the bank for the helper orders still to go up. v2.0.1: at most "helperSaveMax" (0 = none),
  // the cheapest orders first. Before, every order counted: live, the main character kept $107,000+ for Captain's gear it never
  // had on hand, so it carried its cash for days, never banked, and player duels (cash ≤ $100) never ran.
  function helperCashNeed() {
    const cap = Math.max(0, Number(S().helperSaveMax) || 0);
    if (!cap) return 0;
    const plan = helperOrderPlan().slice().sort((a, b) => a.total - b.total);
    if (!plan.length) return 0;
    const left = Math.max(0, (Number(S().helperDayMax) || 0) - dayCount('helper').n);
    let sum = 0;
    let day = 0;
    for (const p of plan) {
      if (sum + p.total > cap) break;
      if (!p.gear && day + p.total > left) continue; // gear you pasted from the helper has no daily limit
      sum += p.total;
      if (!p.gear) day += p.total;
    }
    return sum;
  }
  async function askHelper(h) {
    const s = S();
    if (!s.helperAsk || !s.helperName) return 0;
    if (isHelperChar()) return 0; // AutoFarm on the helper itself: it never orders from itself
    if (helperRunning()) {
      logOnce('twr', 'The separate receiver script is installed too: it posts the orders for ' + s.helperName + ', so AutoFarm leaves that to it (remove one of the two).');
      return 0;
    }
    const days = Math.max(1, Number(s.helperDays) || 3);
    let n = 0;
    // v2.0.1: the cheapest first, so the cash on hand moves as many pieces as it can.
    for (const { w, pending, need, top, unit, total, gear } of helperOrderPlan().slice().sort((a, b) => a.total - b.total)) {
      const d = dayCount('helper');
      if (G.cash() < total) {
        const cap = Math.max(0, Number(s.helperSaveMax) || 0);
        logOnce(
          'helpcash' + w.base + ':' + utcDay(),
          'Asking ' + s.helperName + ' for ' + need + '× ' + w.name + ' ($' + num(total) + ') waits: you carry $' + num(G.cash()) + ' (a buy order is paid from the cash you carry, not the bank). ' +
            (total > cap
              ? 'Orders go up from the cash you have at a bank stop; to save up for this one, set Trades → "Save cash for orders" to $' + num(total) + ' or more (player duels wait while that cash is carried).'
              : 'Saving up for it (up to $' + num(cap) + ').'),
          'warn'
        );
        continue;
      }
      if (!gear && d.n + total > (Number(s.helperDayMax) || 0)) {
        logOnce('helpcap' + w.base, 'Asking ' + s.helperName + ' for ' + need + '× ' + w.name + ' ($' + num(total) + ') waits: over today\'s limit ($' + num(s.helperDayMax) + ').', 'warn');
        continue;
      }
      let r;
      try {
        r = await ajax('call', 'building_market', 'putup', { town_id: h.id, item_id: fullId(w.base), itemcount: need, auctioncount: 1, sellrights: 2, auctionlength: days, description: '', direction: 'BUY', bidtype: 1, maxprice: total });
      } catch (e) {
        r = { error: true, msg: e.message };
      }
      if (!r || r.error) {
        const et = errText(r);
        if (/can.?t be sold|cannot be sold|not.*(tradable|sellable)/i.test(et)) {
          state.helperNoTrade[w.base] = now();
          if (helperWishes()[w.base]) delete helperWishes()[w.base];
          log(w.name + " can't go through the market at all (the game says: " + et + '): taken off the list. It has to stay with ' + s.helperName + '.', 'warn');
        } else if (/too low/i.test(et) && unit < top) {
          state.helperUnit[w.base] = Math.min(top, unit * 2);
          logOnce('helperr' + w.base, 'Order for ' + w.name + ' at $' + num(unit) + ' was too low for the game: next time $' + num(state.helperUnit[w.base]) + '.', 'warn');
        } else logOnce('helperr' + w.base, 'Could not post an order for ' + w.name + ': ' + et, 'warn');
        continue;
      }
      state.helperPosted[w.base] = { at: now(), count: need + pending, had: w.have, name: w.name, price: total };
      if (!gear) d.n += total;
      n++;
      log('Asked ' + s.helperName + ' for ' + need + '× ' + w.name + ' (a buy order at the ' + h.name + ' market, $' + num(total) + '; ' + w.why[0] + ').', 'good');
      noteExtra('market', 'Asked ' + s.helperName + ': ' + need + '× ' + w.name);
    }
    return n;
  }
  // Pick up at the home market and say what arrived (from the helper or anyone filling your orders).
  async function pickupAndNote() {
    const bases = new Set(Object.keys(state.helperPosted || {}).map(Number).concat(Object.keys(state.buyOrders || {}).map(Number)));
    const before = {};
    for (const b of bases) before[b] = G.bagCount(b);
    await fetchAllMarket();
    for (const b of bases) {
      const got = G.bagCount(b) - before[b];
      if (got <= 0) continue;
      log('Received ' + got + '× ' + G.itemName(b) + ' at the market.', 'good');
      noteExtra('market', 'Received ' + got + '× ' + G.itemName(b));
      const w = helperWishes()[b];
      if (w && G.bagCount(b) >= Number(w.count)) {
        delete helperWishes()[b];
        log('Wish complete: ' + G.itemName(b) + '.', 'good');
      }
    }
  }
  // An item name (or id) to a base id: your bag, your quests, what jobs drop, your wish list.
  function findItemBase(text) {
    const t = String(text || '').trim().toLowerCase();
    if (!t) return 0;
    if (/^\d+$/.test(t)) return baseId(Number(t));
    const pool = new Set();
    for (const x of G.bagItems()) pool.add(baseId(x.itemId));
    if (C.quests) for (const q of C.quests.list) for (const r of q.reqs) if (r.itemId) pool.add(baseId(r.itemId));
    if (C.jobs) for (const j of Object.values(C.jobs.byId)) for (const d of j.durs) for (const i of d.items) pool.add(i.base);
    for (const k of Object.keys(helperWishes())) pool.add(Number(k));
    const named = Array.from(pool).map((b) => ({ b, n: G.itemName(b).toLowerCase() }));
    const hit = named.find((x) => x.n === t) || named.find((x) => x.n.startsWith(t)) || named.find((x) => x.n.includes(t));
    return hit ? hit.b : 0;
  }

  // ---- helper edition: the helper character's side. In the home town it sells into the main character's buy orders
  // (only those: the main's player id, at the home market), puts what the main ordered on its stock list so the XP
  // grind farms it, picks up the money, and (only if you tick it) sends bank money above a floor to the main character
  // by bank transfer. Its own quests keep what they need.
  const mainLabel = () => String(S().mainName || '').trim() || 'the main character';
  function ownQuestNeed(base) {
    let n = 0;
    for (const q of (C.quests && C.quests.list) || []) for (const r of q.reqs || []) if (!r.solved && (r.kind === 'item' || r.kind === 'wear') && baseId(r.itemId) === base) n += Number(r.count) || 1;
    return n;
  }
  // The main character's buy orders at the home market (null: the market could not be read).
  async function mainOrders() {
    const mainId = Number(S().mainId) || 0;
    if (!mainId) return [];
    let list = await marketSearch('', true);
    if (list == null) return null;
    if (!list.length) {
      // An empty search may list nothing: look for what it ordered before and what is in the bag.
      const names = new Set(Object.values(state.mainOrders || {}).map((o) => o && o.name).filter(Boolean));
      for (const x of sellCandidates().slice(0, 6)) names.add(x.name);
      const gear = Array.from(new Set(bagGear().map((x) => x.name).filter(Boolean)));
      if (gear.length) {
        const st = (Number(state.mainGearRot) || 0) % gear.length;
        for (let i = 0; i < Math.min(6, gear.length); i++) names.add(gear[(st + i) % gear.length]);
        state.mainGearRot = st + 6;
      }
      for (const n of Array.from(names).slice(0, 14)) list = list.concat((await marketSearch(n, true)) || []);
    }
    const seen = new Set();
    return list.filter((o) => {
      if (!o.id || seen.has(o.id)) return false;
      seen.add(o.id);
      return o.seller === mainId && atHomeMarket(o) && o.buyNow > 0;
    });
  }
  // What the main character ordered goes on the stock list (farmed during the XP grind); off again once the order is gone.
  function syncMainStock(orders) {
    if (!Array.isArray(state.materials)) state.materials = [];
    if (!state.mainStock || typeof state.mainStock !== 'object') state.mainStock = {};
    const want = {};
    for (const o of orders) want[o.base] = (want[o.base] || 0) + o.count;
    for (const b of Object.keys(want)) {
      const m = state.materials.find((x) => baseId(x.id) === Number(b));
      if (!m) {
        state.materials.push({ id: Number(b), count: want[b] });
        state.mainStock[b] = true;
        log('Farming for ' + mainLabel() + ': ' + want[b] + '× ' + G.itemName(Number(b)) + ' is on the stock list (Items tab).', 'good');
      } else if (state.mainStock[b]) m.count = want[b];
    }
    for (const b of Object.keys(state.mainStock)) {
      if (want[b]) continue;
      state.materials = state.materials.filter((x) => baseId(x.id) !== Number(b));
      delete state.mainStock[b];
    }
  }
  async function deliverToMain() {
    const s = S();
    if (!s.deliverOrders || s.dryRun || !(Number(s.mainId) > 0)) return false;
    if (now() - (C.deliverAt || 0) < 10 * 60000) return false;
    C.deliverAt = now();
    const orders = await mainOrders();
    if (orders == null) return false;
    state.mainOrders = {};
    for (const o of orders) state.mainOrders[o.id] = { name: G.itemName(o.itemId), base: o.base, count: o.count, price: o.buyNow };
    state.mainOrdersAt = now();
    syncMainStock(orders);
    let did = 0;
    for (const o of orders) {
      const have = G.bagCount(o.itemId) - ownQuestNeed(o.base);
      if (have < o.count) continue;
      const name = G.itemName(o.itemId);
      let r;
      try {
        r = await ajax('call', 'building_market', 'bid', { bidtype: 0, bid: o.buyNow, market_offer_id: o.id, direction: 'BUY' });
      } catch (e) {
        r = { error: true, msg: e.message };
      }
      if (!r || r.error) {
        log('Could not deliver ' + o.count + '× ' + name + ' to ' + mainLabel() + ': ' + errText(r), 'warn');
        continue;
      }
      did++;
      delete state.mainOrders[o.id];
      state.mainDelivered = (Number(state.mainDelivered) || 0) + o.count;
      log('Delivered ' + o.count + '× ' + name + ' to ' + mainLabel() + ' (its buy order, $' + num(o.buyNow) + ').', 'good');
      noteExtra('market', 'Delivered ' + o.count + '× ' + name + ' to ' + mainLabel());
    }
    if (did) {
      await fetchAllMarket(); // the money it paid waits at the market
      syncMainStock(Object.values(state.mainOrders));
      save();
    }
    return did > 0;
  }
  // The bank balance: the top bar's, else from the bank (field names not seen live: several are tried).
  async function bankBalance(h) {
    const d = Number(Character.deposit);
    if (Character.deposit != null && isFinite(d)) return Math.floor(d);
    let r;
    try {
      r = await ajax('mode', 'building_bank', 'get_data', { town_id: h.id });
    } catch (e) {
      return null;
    }
    for (const k of ['deposit', 'own_deposit', 'balance', 'account', 'money_deposit']) {
      const v = Number(r && r[k]);
      if (r && r[k] != null && isFinite(v)) return Math.floor(v);
    }
    return null;
  }
  async function sendToMain(h) {
    const s = S();
    const to = String(s.mainName || '').trim();
    if (!s.sendBank || !to || s.dryRun) return false;
    if (now() < (Number(state.sendNext) || 0) || now() - (C.sendAt || 0) < 15 * 60000) return false;
    C.sendAt = now();
    const dep = await bankBalance(h);
    if (dep == null) {
      logOnce('sendbal', 'Bank transfers to ' + to + ': the bank balance is not known yet (it is read after the next deposit).', 'warn');
      return false;
    }
    const avail = dep - Math.max(0, Number(s.sendKeep) || 0);
    if (avail <= 0 || avail < Math.max(1, Number(s.sendMin) || 0)) return false;
    const rate = Math.max(0, Math.min(0.5, Number(state.sendFeeRate) || 0));
    const amount = Math.floor(avail / (1 + rate)); // the fee comes on top
    if (amount <= 0) return false;
    const tries = state.sendAgree != null ? [state.sendAgree] : [true, 1];
    const errs = [];
    let r = null;
    let used = null;
    for (const agree of tries) {
      try {
        r = await ajax('call', 'building_bank', 'transfer', { town_id: h.id, player: to, dollar: amount, purpose: 'Helper', agree });
      } catch (e) {
        r = { error: true, msg: e.message };
      }
      if (r && !r.error && r.success !== false) {
        used = agree;
        break;
      }
      errs.push(errText(r));
    }
    if (used == null) {
      const msg = errs.filter((x, i) => errs.indexOf(x) === i).join(' / ');
      state.sendNext = now() + 6 * 3600000;
      if (/enough|insufficient|too little|not have/i.test(msg) && rate < 0.5) {
        state.sendFeeRate = Math.min(0.5, rate + 0.1); // not enough for the amount and the fee: assume a higher fee
        state.sendNext = now() + 15 * 60000;
      }
      state.sendError = msg;
      log('Bank transfer to ' + to + ' refused: ' + msg + '. Next try ' + fmtWhen(state.sendNext) + '.', 'warn');
      save();
      return false;
    }
    state.sendAgree = used;
    state.sendError = '';
    let fee = Number(r.fee);
    if (r.deposit != null && isFinite(Number(r.deposit))) {
      const after = Number(r.deposit);
      try {
        if (typeof Character.setDeposit === 'function') Character.setDeposit(after);
        else Character.deposit = after;
      } catch (e) {
        /* the top bar catches up on the next reload */
      }
      if (!isFinite(fee)) fee = Math.max(0, dep - after - amount);
    }
    if (!isFinite(fee)) fee = 0;
    state.sendFeeRate = Math.min(0.5, Math.max(0, fee / amount));
    state.mainSent = (Number(state.mainSent) || 0) + amount;
    log('Sent $' + num(amount) + ' from the bank to ' + to + (fee ? ' (fee $' + num(fee) + ')' : '') + '. Total sent: $' + num(state.mainSent) + '.', 'good');
    noteExtra('market', 'Sent $' + num(amount) + ' to ' + to);
    save();
    return true;
  }
  async function helperSide() {
    if (!isHelperChar() || S().helperRole !== 'helper') return false;
    const h = G.homeTown();
    if (!h || !G.inHomeTown()) return false;
    const a = await deliverToMain();
    const b = await sendToMain(h);
    return a || b;
  }

  // ---- telegram edition: commands and reports by in-game telegram, through the game's own requests
  // (messages/get_messages, get_message, reply, send). A command telegram has a subject that starts with "AF" and one
  // command per line. A helper obeys only posts whose sender is the main character's player id (the game says who
  // wrote each post), answers in the same thread, and can send a daily report. The main shows the answers.
  const TG_SUBJECT = /^\s*AF\b/i;
  const TG_READ = /^(help|\?|status|quests|log|energy|places|report|upgrades|skills)$/;
  const tgText = (t) =>
    String(t == null ? '' : t)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/\[\/?(b|i|u|del|quote|player|town|fort|url|color|size)(=[^\]]*)?\]/gi, '')
      .split('\n')
      .map((l) => strip(l))
      .join('\n')
      .trim();
  const tgClip = (t) => {
    t = String(t || '').trim();
    if (t.length < 3) t = (t + ' ...').trim();
    return t.length > 2000 ? t.slice(0, 1980) + '\n... (cut)' : t;
  };
  const tgOk = (r) => (Array.isArray(r) ? !!r[0] : !!r && !r.error);
  const tgErr = (r) => (Array.isArray(r) ? strip(String(r[1] || 'refused')) : errText(r));
  const tgKey = (p) => {
    const t = p.pid + '|' + p.date + '|' + p.text;
    let h = 0;
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
    return String(h);
  };
  const myName = () => strip(String((typeof Character !== 'undefined' && Character.name) || '')) || 'this character';
  async function tgList() {
    const r = await ajax('call', 'messages', 'get_messages', { folder_id: 'all', page: 1, visibles: [], include_blocked: 0 });
    if (!r || r.error) throw new Error('could not read the telegram list: ' + errText(r));
    const raw = Array.isArray(r.messages) ? r.messages : Object.values(r.messages || {});
    return raw
      .map((m) => ({ id: Number(m.message_id), subject: tgText(m.subject), date: String(m.last_post_date || m.date || ''), unread: Number(m.own_status) === 3 || Number(m.own_status) === 5 }))
      .filter((m) => m.id);
  }
  async function tgThread(id) {
    const r = await ajax('call', 'messages', 'get_message', { tid: id, page: 0 });
    if (!r || r.error) throw new Error('could not read telegram ' + id + ': ' + errText(r));
    const raw = Array.isArray(r.posts) ? r.posts : Object.values(r.posts || {});
    return { id, subject: tgText(r.subject), pages: Number(r.pages) || 1, posts: raw.map((x) => ({ from: x.name ? strip(String(x.name)) : 'System', pid: Number(x.player_id) || 0, date: String(x.post_date || ''), text: tgText(x.text) })) };
  }
  async function tgSend(to, subject, text) {
    const r = await ajax('call', 'messages', 'send', { to, subject: String(subject).slice(0, 60), text: tgClip(text), masstelegramm: 0 });
    if (!tgOk(r)) throw new Error(tgErr(r));
    return true;
  }
  async function tgReply(id, text) {
    const r = await ajax('call', 'messages', 'reply', { message_id: id, text: tgClip(text) });
    if (!tgOk(r)) throw new Error(tgErr(r));
    return true;
  }
  // One command line from the main character. Commands that change things only with "Obey commands that change things".
  async function tgCommand(line) {
    const t = String(line || '').replace(/^[/!]+/, '').trim();
    const cmd = (t.split(/\s+/)[0] || '').toLowerCase();
    if (!cmd) return '';
    if (!TG_READ.test(cmd) && !S().tgActions) return 'Not done: this character takes only status, quests, log, energy, places, report, upgrades and skills by telegram ("Obey commands that change things" is off on its Trades tab).';
    try {
      return String(await runCommand(t));
    } catch (e) {
      return 'Error: ' + e.message;
    }
  }
  function tgSeenThread(id) {
    if (!state.tgSeen || typeof state.tgSeen !== 'object') state.tgSeen = {};
    if (!state.tgSeen[id] || !Array.isArray(state.tgSeen[id].keys)) state.tgSeen[id] = { date: '', keys: [], at: now() };
    return state.tgSeen[id];
  }
  function tgPrune() {
    for (const k of Object.keys(state.tgSeen || {})) if (now() - (Number(state.tgSeen[k].at) || 0) > 30 * 86400000) delete state.tgSeen[k];
  }
  // A helper: run the main character's new command lines and answer in the same thread.
  async function tgHelperTick() {
    const mainId = Number(S().mainId) || 0;
    if (!mainId) {
      logOnce('tgnoid', 'Telegram commands: type the main character\'s player id first (Trades tab → Main and helper).', 'warn');
      return false;
    }
    const list = (await tgList()).filter((m) => TG_SUBJECT.test(m.subject)).slice(0, 10);
    const first = !state.tgBase; // switched on just now: commands already in the inbox are not run
    let did = 0;
    for (const m of list) {
      const seen = tgSeenThread(m.id);
      if (seen.date && seen.date === m.date) continue; // nothing new in this thread
      const th = await tgThread(m.id);
      seen.date = m.date;
      seen.at = now();
      const fresh = th.posts.filter((x) => x.pid === mainId && seen.keys.indexOf(tgKey(x)) < 0);
      fresh.forEach((x) => seen.keys.push(tgKey(x)));
      if (seen.keys.length > 40) seen.keys = seen.keys.slice(-40);
      if (first || !fresh.length) continue;
      const out = [];
      for (const x of fresh)
        for (const line of x.text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 10)) {
          const ans = await tgCommand(line);
          out.push('> ' + line + '\n' + ans);
          if (!state.tgRan || !Array.isArray(state.tgRan)) state.tgRan = [];
          state.tgRan.unshift({ at: now(), line: line.slice(0, 80) });
          state.tgRan = state.tgRan.slice(0, 15);
        }
      if (!out.length) continue;
      await tgReply(m.id, myName() + ' (' + VERSION + '):\n' + out.join('\n\n'));
      log('Telegram from ' + (S().mainName || 'the main character') + ' ("' + th.subject + '"): ' + out.length + ' command(s) run, answered in the same telegram.', 'good');
      did++;
    }
    if (first) {
      state.tgBase = now();
      log('Telegram commands on: from now on, new command telegrams from ' + (S().mainName || 'the main character') + ' are run (the ones already in the inbox are not).', 'good');
    }
    tgPrune();
    save();
    return did > 0;
  }
  // A helper's daily report to the main character, at the hour set (UTC), once a day; or now (force).
  async function tgDailyReport(force) {
    const s = S();
    const to = String(s.mainName || '').trim();
    if (!to) return false;
    if (!force) {
      const h = Number(s.tgReportHourUtc);
      if (!(h >= 0 && h <= 23) || new Date(now()).getUTCHours() !== h || state.tgReportDay === utcDay()) return false;
    }
    await tgSend(to, 'AF report: ' + myName(), statusText() + tgStatusExtra() + '\n\n' + reportText());
    state.tgReportDay = utcDay();
    log('Report sent to ' + to + ' by telegram.', 'good');
    save();
    return true;
  }
  // The main character: commands to its helpers, and their answers and reports.
  const tgHelperNames = () => String(S().tgHelpers || '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
  async function tgSendCommands(to, text) {
    const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) throw new Error('type at least one command');
    const names = to && to !== '*' ? [to] : tgHelperNames();
    if (!names.length) throw new Error('type your helpers\' names first');
    await tgSend(names.join(';'), 'AF: ' + lines[0].slice(0, 40), lines.join('\n'));
    log('Commands sent by telegram to ' + names.join(', ') + ': ' + lines.join(' · ') + '.', 'good');
    return names;
  }
  async function tgMainTick() {
    const me = Number(typeof Character !== 'undefined' && Character.playerId) || 0;
    const list = (await tgList()).filter((m) => TG_SUBJECT.test(m.subject)).slice(0, 15);
    if (!state.tgInbox || !Array.isArray(state.tgInbox)) state.tgInbox = [];
    let n = 0;
    for (const m of list) {
      const seen = tgSeenThread(m.id);
      if (seen.date && seen.date === m.date) continue;
      const th = await tgThread(m.id);
      seen.date = m.date;
      seen.at = now();
      for (const x of th.posts) {
        if (x.pid === me || seen.keys.indexOf(tgKey(x)) >= 0) continue;
        seen.keys.push(tgKey(x));
        state.tgInbox.unshift({ tid: m.id, subject: th.subject, from: x.from, date: x.date, at: now(), text: x.text.slice(0, 1500) });
        n++;
      }
      if (seen.keys.length > 40) seen.keys = seen.keys.slice(-40);
    }
    state.tgInbox = state.tgInbox.slice(0, 30);
    if (n) log(n + ' new telegram answer(s) or report(s) from your helpers (Trades tab).', 'good');
    tgPrune();
    save();
    return n > 0;
  }
  async function tgTick(force) {
    const s = S();
    if (!s.tgOn || s.dryRun) return false;
    if (!force && now() - (C.tgAt || 0) < Math.max(2, Number(s.tgCheckMin) || 5) * 60000) return false;
    C.tgAt = now();
    try {
      if (s.helperRole === 'helper') {
        const a = await tgHelperTick();
        const b = await tgDailyReport(false);
        return a || b;
      }
      if (s.helperRole === 'main') return await tgMainTick();
      logOnce('tgrole', 'Telegram commands are on, but this character is neither the main character nor a helper (Trades tab → Main and helper).', 'warn');
    } catch (e) {
      logOnce('tgerr' + String(e.message).slice(0, 40), 'Telegrams: ' + e.message, 'warn');
    }
    return false;
  }
  // "work <job> [hours]": that job for that long, before anything else (then back to the plan).
  async function workCommand(arg) {
    if (/^(stop|off|end)$/i.test(arg)) {
      const had = state.pinJob;
      state.pinJob = null;
      save();
      return had ? 'Stopped working on ' + had.name + '; back to the plan.' : 'No "work" command is running.';
    }
    const m = String(arg || '').match(/^(.+?)(?:\s+(\d+(?:\.\d+)?)\s*h(?:ours?)?)?$/i);
    if (!m) return 'Use: work <job name> [hours], or "work stop".';
    if (!C.jobs) await loadJobs();
    const want = m[1].trim().toLowerCase();
    const jobs = Object.values((C.jobs && C.jobs.byId) || {});
    const j = jobs.find((x) => String(x.name).toLowerCase() === want) || jobs.find((x) => String(x.name).toLowerCase().startsWith(want)) || jobs.find((x) => String(x.name).toLowerCase().includes(want));
    if (!j) return 'No job called "' + m[1].trim() + '".';
    if (!j.doable) return "Can't do " + j.name + ' yet (labor points).';
    const hours = Math.max(0.25, Math.min(24, Number(m[2]) || 2));
    state.pinJob = { jobId: j.id, name: j.name, until: now() + hours * 3600000 };
    C.planWait = 0;
    save();
    return 'Working on ' + j.name + ' for ' + hours + ' h (until ' + fmtWhen(state.pinJob.until) + '), then back to the plan. "work stop" ends it.';
  }
  function pinnedJob(q, from) {
    const p = state.pinJob;
    if (!p) return null;
    if (now() >= p.until) {
      log('Done working on ' + p.name + ' (the time from the "work" command is up).', 'good');
      state.pinJob = null;
      save();
      return null;
    }
    if (!C.jobs || !C.map) return null; // (not cancelled while the job list or map is still loading)
    const plan = planObjective({ id: 'work', type: 'job', jobId: p.jobId, duration: 'auto', stop: 'hours', hours: 0 }, { runs: 0, startedAt: now() }, q, from);
    if (plan.kind === 'skip') {
      log('Stopped working on ' + p.name + ': ' + plan.why + '.', 'warn');
      state.pinJob = null;
      save();
      return null;
    }
    if (plan.kind === 'job') plan.why = p.name + ' (work command, until ' + fmtWhen(p.until) + ')';
    return plan;
  }
  // "sell [count] <item> [at <$ each>]": a market listing at the home market, now or next time there.
  function sellCommand(arg) {
    const m = String(arg || '').match(/^(?:(\d+)\s*[x×]?\s+)?(.+?)(?:\s+(?:at|for|@)\s*\$?([\d,]+)(?:\s*each)?)?$/i);
    if (!m) return 'Use: sell [count] <item> [at <$ each>].';
    const want = m[2].trim().toLowerCase();
    const bag = G.bagItems().filter((x) => x.item && x.item.name);
    const nm = (x) => strip(x.item.name).toLowerCase();
    const x = bag.find((b) => nm(b) === want) || bag.find((b) => nm(b).startsWith(want)) || bag.find((b) => nm(b).includes(want));
    if (!x) return 'No "' + m[2].trim() + '" in the bag.';
    const name = strip(x.item.name);
    if (keepItem(x.item)) return name + ' is never sold by the bot.';
    const base = baseId(x.itemId);
    const need = ownQuestNeed(base);
    const free = x.count - need;
    const count = Math.min(free, Number(m[1]) || free);
    if (count <= 0) return 'Nothing to sell: ' + x.count + ' in the bag' + (need ? ', and quests need ' + need : '') + '.';
    const sp = Number(x.item.sell_price) || 0;
    let unit = Number(String(m[3] || '').replace(/,/g, '')) || Math.floor((Number(x.item.price) || sp * 2) * 0.9);
    if (!(unit > 0)) return 'Give a price: sell ' + count + ' ' + name + ' at <$ each>.';
    if (!Array.isArray(state.tgSell)) state.tgSell = [];
    state.tgSell = state.tgSell.filter((e) => e.base !== base);
    state.tgSell.push({ base, itemId: x.itemId, name, count, unit, at: now() });
    C.tgSellAt = 0;
    save();
    const h = G.homeTown();
    return 'Listing ' + count + '× ' + name + ' at $' + num(unit) + ' each on the ' + ((h && h.name) || 'home-town') + ' market ' + (G.inHomeTown() ? 'now' : 'next time it is there') + ' (' + Math.max(1, Math.min(7, Number(S().listDays) || 5)) + ' days, an auction from the shop value + $10).';
  }
  async function tgSellPending() {
    if (!Array.isArray(state.tgSell) || !state.tgSell.length || S().dryRun) return false;
    const h = G.homeTown();
    if (!h || !G.inHomeTown() || now() - (C.tgSellAt || 0) < 60000) return false;
    C.tgSellAt = now();
    let did = 0;
    for (const e of state.tgSell.slice()) {
      state.tgSell = state.tgSell.filter((x) => x !== e);
      const have = G.bagCount(e.itemId) - ownQuestNeed(e.base);
      const count = Math.min(e.count, have);
      if (count <= 0) {
        log('Not listed: ' + e.name + ' (none left to sell).', 'warn');
        continue;
      }
      let r;
      try {
        r = await ajax('call', 'building_market', 'putup', { town_id: h.id, item_id: e.itemId, itemcount: count, auctioncount: 1, sellrights: 2, auctionlength: Math.max(1, Math.min(7, Number(S().listDays) || 5)), description: '', direction: 'SELL', bidtype: 0, auctionprice: count * (Number((G.item(e.itemId) || {}).sell_price) || 0) + 10, maxprice: Math.max(e.unit * count, count * (Number((G.item(e.itemId) || {}).sell_price) || 0) + 11) });
      } catch (err) {
        r = { error: true, msg: err.message };
      }
      if (!r || r.error) {
        log('Could not list ' + count + '× ' + e.name + ': ' + errText(r), 'warn');
        continue;
      }
      did++;
      log('Listed ' + count + '× ' + e.name + ' at the ' + h.name + ' market for $' + num(e.unit * count) + ' (sell command).', 'good');
      noteExtra('market', 'Listed ' + count + '× ' + e.name + ' $' + num(e.unit * count) + ' (command)');
    }
    save();
    return did > 0;
  }
  const tgStatusExtra = () =>
    (state.pinJob ? '\nWork command: ' + state.pinJob.name + ' until ' + fmtWhen(state.pinJob.until) : '') +
    (Array.isArray(state.tgSell) && state.tgSell.length ? '\nTo list at the home market: ' + state.tgSell.map((e) => e.count + '× ' + e.name + ' at $' + num(e.unit)).join(', ') : '');

  // ---- the daily meeting: at the same hour (UTC, so both computers agree whatever their clocks say) both characters
  // walk home and wait in town for a while. Your main character posts its orders and picks up; the helper
  // character's helper script delivers into them. Buy orders also work without meeting (they wait 3 days).
  const utcDay = () => new Date(now()).toISOString().slice(0, 10);
  function meetPending() {
    if (isHelperChar()) return true; // the helper goes every day: your orders may be waiting for it
    if (Object.keys(helperWishes()).some((k) => helperWishes()[k] && helperWishes()[k].gear)) return true;
    const days = Math.max(1, Number(S().helperDays) || 3);
    return Object.values(state.helperPosted || {}).some((p) => p && now() - p.at < days * 86400000);
  }
  // Minutes until the meeting starts (<= 0: it is on now), or null when meetings are off.
  function meetIn() {
    const h = Number(S().meetHourUtc);
    if (!(h >= 0 && h <= 23)) return null;
    const d = new Date(now());
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, 0, 0);
    const mins = (start - now()) / 60000;
    const len = Math.max(10, Number(S().meetWaitMin) || 30) + 30; // the walk home + the wait
    if (mins <= 0 && -mins < len) return mins; // on now
    return mins > 0 ? mins : mins + 1440;
  }
  const meetLocal = () => {
    const h = Number(S().meetHourUtc);
    if (!(h >= 0 && h <= 23)) return 'off';
    const d = new Date(now());
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, 0, 0));
    return pad2(t.getHours()) + ':00 your time (' + pad2(h) + ':00 UTC)';
  };
  async function meetStep(q) {
    const s = S();
    const h = G.homeTown();
    const m = meetIn();
    if (m == null || m > 0 || s.dryRun || !h || !s.helperAsk) return false;
    if (state.meetDay === utcDay()) return false; // today's meeting is over
    if (!meetPending()) return false;
    const other = isHelperChar() ? 'your main character' : s.helperName;
    if (!G.inHomeTown()) {
      if (q.length > 1 || typeof TaskWalk === 'undefined') return false;
      if (q.some(isWalkTask)) return setPlanText('Meeting: walking home') || true;
      const from = queueEndPos(q);
      const secs = from ? wayTime(from, h) : NaN;
      if (!isFinite(secs) || secs > 45 * 60) {
        logOnce('meetfar' + utcDay(), 'Meeting time (' + meetLocal() + '), but home is more than 45 min away: skipped today.', 'warn');
        state.meetDay = utcDay();
        return false;
      }
      let ok;
      try {
        ok = await queueTask(new TaskWalk(h.id, 'town'));
      } catch (e) {
        ok = false;
      }
      if (ok) log('Meeting time (' + meetLocal() + '): walking home to meet ' + other + '.', 'good');
      return !!ok;
    }
    if (!state.meetUntil || state.meetUntil < now() - 3600000) {
      state.meetUntil = now() + Math.max(10, Number(s.meetWaitMin) || 30) * 60000;
      log('Meeting: in ' + h.name + ', waiting here until ' + fmtWhen(state.meetUntil) + ' for ' + other + '.', 'good');
    }
    if (now() >= state.meetUntil) {
      state.meetDay = utcDay();
      state.meetUntil = 0;
      log('Meeting over. Back to work.');
      return false;
    }
    if (now() - (C.meetTick || 0) >= 2 * 60000) {
      C.meetTick = now();
      if (isHelperChar()) {
        try {
          if (S().helperRole === 'helper') {
            C.deliverAt = 0; // helper edition: deliver now
            await deliverToMain();
          } else if (window.TWH && typeof window.TWH.cmd === 'function') await window.TWH.cmd('deliver now'); // the helper script's own, guarded delivery
        } catch (e) {
          /* it delivers on its own every 10 minutes in town */
        }
      } else {
        await pickupAndNote();
        await askHelper(h);
        const left = Object.keys(helperWishes()).filter((k) => helperWishes()[k] && helperWishes()[k].gear);
        if (C.meetHadGear && !left.length) {
          state.meetDay = utcDay();
          state.meetUntil = 0;
          C.meetHadGear = false;
          log('Meeting: all the gear arrived. Back to work.', 'good');
          return false;
        }
        if (left.length) C.meetHadGear = true;
      }
    }
    state.lastProgress = now(); // v2.0.5: waiting for the meeting is not "stuck" (live: a page reload every 3 minutes)
    if (q.length) return false; // a task of yours (or a short one) runs: the wait goes on after it
    setPlanText('Meeting ' + other + ' in ' + h.name + ' until ' + fmtWhen(state.meetUntil));
    return true;
  }

  // ---- player duels: only when the odds look good (their duel level well under yours), your cash is banked
  // (a lost duel takes cash), HP is high, and at most a few a day. Your town and alliance are never picked.
  function myDuelLevel() {
    const v = Number(Character.duelLevel || Character.duel_level || (Character.duel && Character.duel.level));
    return isFinite(v) && v > 0 ? v : 0;
  }
  // v2.0.5: the most cash on you for a player duel: Hunt allows duelHuntMaxCash, the other levels duelMaxCash.
  function playerDuelCashMax() {
    const s = S();
    const base = Number(s.duelMaxCash) || 0;
    return riskKey() === 'hunt' ? Math.max(base, Number(s.duelHuntMaxCash) || 0) : base;
  }
  async function maybeDuelPlayer(q) {
    const s = S();
    if (noDuels()) return false;
    if (!s.duelPlayers || s.duelRisk === 'off' || s.dryRun || typeof TaskDuel === 'undefined' || now() < (C.pduelWait || 0)) return false;
    C.pduelWait = now() + (riskKey() === 'hunt' ? 3 : 10) * 60000;
    const d = dayCount('pduels');
    if (d.n >= (Number(s.duelPlayersPerDay) || 0) || now() < (state.pduelPause || 0)) return false;
    if (q.length >= queueSlots() || q.some((t) => /duel/.test(tType(t)))) return false;
    if (!duelEnergyOk('player')) return false; // v2.0.7
    const hunt = riskKey() === 'hunt';
    // v2.0.5: Hunt duels with more cash on you (duelHuntMaxCash) and from a lower HP (duelHuntHpPct); it says why it waits.
    const cashMax = playerDuelCashMax();
    if (G.cash() > cashMax) {
      if (hunt) logOnce('huntwhy', 'Hunt: player duels wait while you carry $' + num(G.cash()) + ' (more than $' + num(cashMax) + ', Duels tab): banked at the next stop in your home town.');
      return false; // bank first: a lost duel takes the cash you carry
    }
    const hpMin = hunt ? Math.max(20, Math.min(100, Number(s.duelHuntHpPct) || 60)) : Number(s.duelMinHpPct) || 80;
    if (pct(G.health(), G.maxHealth()) < hpMin) {
      // A health item instead of waiting, when you have one whose amount is known.
      const need = Math.ceil((hpMin / 100) * G.maxHealth());
      if (!(await useBar('hp', need, 'HP for a duel')) || pct(G.health(), G.maxHealth()) < hpMin) {
        if (hunt) logOnce('huntwhy', 'Hunt: player duels wait for HP ' + hpMin + '%+ (now ' + pct(G.health(), G.maxHealth()) + '%).');
        return false;
      }
    }
    const mine = myDuelLevel();
    if (!mine) {
      logOnce('duellv', "Player duels: the game doesn't show your duel level here, so no player duels.", 'warn');
      return false;
    }
    let r;
    try {
      r = await ajax('call', 'duel', 'search_op', { distance: duelWalkSecs(), order_by: 'ASC', page: 1, sort: 'range', next: 0 });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (!r || r.error) {
      C.pduelWait = now() + 3600000;
      logOnce('pduelerr', 'Player duels: ' + errText(r), 'warn');
      return false;
    }
    const pcs = (r.oplist && r.oplist.pclist) || [];
    let ranked = rankOpponents(pcs, mine, false);
    let pick = ranked.find((o) => o.j.ok);
    let buff = false;
    // Duel buffs (Level up tab): "close" = only when a buff turns a near miss into a good duel; "always" = before
    // every duel worth it. At most one every 3 hours.
    if (buffReady()) {
      if (!pick && S().duelBuffs !== 'never') {
        const withBuff = rankOpponents(pcs, mine, true).find((o) => o.j.ok);
        if (withBuff) {
          pick = withBuff;
          buff = true;
        } else rankOpponents(pcs, mine, false); // the list on the tab shows the odds without a buff
      } else if (pick && S().duelBuffs === 'always') buff = true;
    }
    if (!pick) {
      if (hunt) logOnce('huntwhy', 'Hunt: no player within ' + Math.round(duelWalkSecs() / 60) + ' min with a ' + huntPct() + '%+ win chance (' + pcs.length + ' looked at). Looks again in 3 minutes.');
      return false;
    }
    // v2.0.9: a duel session only asks whether there is someone to duel (the duel goes in once the queue is empty
    // and the duel set is on).
    if (C.duelPickOnly) {
      C.duelPicked = { kind: 'player', name: pick.name, id: pick.id };
      return true;
    }
    if (buff && !(await useDuelBuff(pick.name)) && !ranked.find((o) => o.j.ok)) return false;
    const e0 = G.energy();
    let ok = false;
    try {
      ok = await queueTask(new TaskDuel(Number(pick.id)));
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      C.pduelWait = now() + 3600000;
      log('The game did not queue a duel against ' + pick.name + '.', 'warn');
      return false;
    }
    d.n++;
    const spent = Math.max(0, e0 - G.energy());
    state.pduelLast = { at: now(), hp: G.health(), xp: G.xp(), cash: G.cash(), energy: spent, name: pick.name, delta: pick.delta, dl: pick.dl, buff, p: pick.j.p, head: !q.length };
    log('Duel queued against ' + pick.name + ' (duel level ' + pick.dl + ', yours ' + mine + '; win chance ~' + Math.round(pick.j.p * 100) + '%, ' + pick.j.why + (buff ? ', with a buff' : '') + ').', 'good');
    noteExtra('duels', 'vs ' + pick.name + ' (duel level ' + pick.dl + ', ~' + Math.round(pick.j.p * 100) + '%)');
    return true;
  }
  // A player duel's result, measured from when it starts (head of the queue) to when it left the queue: XP, cash and
  // HP. HP under half and lower than before (or cash lost) = lost: duels wait as long as the risk level says.
  function watchPlayerDuel(q) {
    const l = state.pduelLast;
    if (!l || l.checked) return;
    const di = q.findIndex((t) => /duel/.test(tType(t)));
    if (di === 0 && !l.head) {
      l.head = true;
      l.hp = G.health();
      l.xp = G.xp();
      l.cash = G.cash();
    }
    if (di >= 0) return;
    if (now() - l.at < 60000) return;
    l.checked = true;
    const xp = l.xp != null && G.xp() != null ? Math.max(0, G.xp() - l.xp) : 0;
    const cash = G.cash() - (Number(l.cash) || 0);
    const lostHp = pct(G.health(), G.maxHealth()) < 50 && G.health() < l.hp;
    const lost = lostHp || cash < 0;
    const unknown = !lost && !xp && G.health() >= l.hp;
    noteDuel({ kind: 'player', name: l.name, delta: l.delta, opp: l.dl, won: unknown ? null : !lost, xp: lost ? 0 : xp, cash, energy: l.energy || 0, buff: !!l.buff, p: l.p, bounty: l.bounty || 0 });
    if (l.bounty) {
      // v1.9.8: a bounty duel
      if (!Array.isArray(state.bountyLog)) state.bountyLog = [];
      state.bountyLog.push({ at: now(), name: l.name, bounty: l.bounty, won: unknown ? null : !lost, cash, xp: lost ? 0 : xp });
      if (state.bountyLog.length > 20) state.bountyLog.splice(0, state.bountyLog.length - 20);
      if (!unknown && !lost) {
        noteExtra('bounties', 'Won against ' + l.name + ': bounty $' + num(l.bounty) + (cash > 0 ? ' (cash +$' + num(cash) + ')' : ''));
        if (state.wanted) state.wanted.at = 0; // read the list again: that bounty is gone
      } else if (lost) noteExtra('bounties', 'Lost against ' + l.name);
    }
    const rep = R();
    if (!rep.duels) rep.duels = { won: 0, lost: 0, xp: 0 };
    if (unknown) {
      log('The duel against ' + l.name + ' is over; no change in XP or HP seen (did it run?).');
      return;
    }
    rep.duels[lost ? 'lost' : 'won']++;
    if (!lost) rep.duels.xp += xp;
    if (lost) {
      const h = duelLossPause('player', l.name);
      log('The duel against ' + l.name + ' looks lost (HP ' + G.health() + (cash < 0 ? ', $' + num(-cash) + ' gone' : '') + '): no player duels for ' + h + ' hours.', 'warn');
    } else log('Duel against ' + l.name + ' won' + (xp ? ': +' + xp + ' XP' : '') + (cash > 0 ? ', +$' + num(cash) : '') + (l.bounty ? '. Bounty on them: $' + num(l.bounty) + (cash >= l.bounty ? ' (in your cash)' : ' (if it is not in your cash, the game paid it to the bank or by message)') : '') + '.', 'good');
  }

  // ---- town recruiting: invite players without a town nearby (a few a day; needs the right to invite)
  async function maybeRecruit() {
    const s = S();
    if (!s.recruitTown || s.dryRun || !G.homeTown() || now() < (C.recruitWait || 0)) return false;
    C.recruitWait = now() + 3600000;
    const d = dayCount('recruit');
    if (d.n >= (Number(s.recruitPerDay) || 0)) return false;
    let r;
    try {
      r = await ajax('call', 'duel', 'search_op', { distance: 3600, order_by: 'ASC', page: 1, sort: 'range', next: 0 });
    } catch (e) {
      return false;
    }
    if (!state.invited || typeof state.invited !== 'object') state.invited = {};
    const list = ((r && r.oplist && r.oplist.pclist) || []).filter((p) => !strip(p.town_name || '') && !state.invited[p.player_id] && Number(p.player_id) !== Number(Character.playerId));
    for (const p of list) {
      if (d.n >= (Number(s.recruitPerDay) || 0)) break;
      let a;
      try {
        a = await ajax('call', 'profile', 'invite_player', { player_id: Number(p.player_id) });
      } catch (e) {
        a = { error: true, msg: e.message };
      }
      state.invited[p.player_id] = now();
      if (!a || a.error) {
        C.recruitWait = now() + 24 * 3600000;
        logOnce('recruiterr', 'Town invites: ' + errText(a) + ' (only the town founder or councillors can invite).', 'warn');
        return false;
      }
      d.n++;
      log('Invited ' + strip(p.player_name) + ' (no town) to ' + G.homeTown().name + '.', 'good');
      noteExtra('town', 'Invited ' + strip(p.player_name));
    }
    return false;
  }

  // ---- gear presets you saved (Items tab), and the construction set
  function presetWear(name) {
    const p = state.presets && state.presets[name];
    return p ? Object.assign({}, state.defaultWear || {}, p) : null;
  }

  // ---- v2.0.8: quest chains looked ahead (from tw-db.info). The game shows the next quest of a chain only once you
  // accept it, often at a far place. With the steps known, the items the next steps there want are gathered BEFORE
  // the trip (2 planks for the sword master at Little Eagle), so one trip turns in several quests. Jobs and duels of
  // those steps count only once accepted: they are done there, after accepting. Ids are the game's quest ids.
  // Step: [id, title, place it is accepted at ('' = a town saloon), items [[image name, count]], jobs, duel].
  const QUEST_CHAINS = {
    'Save the saloon, part 2': [
      [530, 'New bandits', '', [], [], "Bad McQueen's henchman"],
      [531, 'Arming up', '', [], ['Attaching spurs (4x)']],
      [532, 'Arming up', '', [['cottonbale', 1], ['needleandthreat', 1]], ['Picking cotton (1x)']],
      [533, 'Arming up', ''],
      [534, 'Arming up', ''],
      [535, 'Trading', ''],
      [536, 'Horse', ''],
      [537, 'Arming up', '', [['tabacco', 1]]],
      [538, 'The sword master', ''],
      [539, 'The sword master', 'Little Eagle', [['planks', 2]]],
      [540, 'The sword master', 'Little Eagle', [], ['Tanning deer skin (4x)']],
      [541, 'The sword master', 'Little Eagle', [], ['Hunting turkey (4x)']],
      [542, 'The trap', '', [], ['Cowboy (4x)']],
      [543, 'Choose a weapon', ''],
      [544, 'Showdown', '', [], [], 'Bad McQueen'],
    ],
    'The avenger': [
      [1300, 'The past', '', [], ['Scare birds off the field (4x)']],
      [1301, 'Bravery', '', [], ['Guarding the fort (30 Minutes)']],
      [1302, 'The first attack', '', [], [], 'Fighter of the red hand'],
      [1303, 'Red hand', '', [['turkey', 2]]],
      [1304, 'Wisdom', "Waupee's Grandfather", [['sugar', 5], ['beans', 2], ['berrys', 2]]],
      [1305, 'Jack', '', [], ['Cowboy (6 Hours)']],
      [1306, 'William', '', [], ['Harvesting fields (30 Minutes)']],
      [1307, 'Mill', '', [['flour', 4]]],
      [1308, 'Revelation', '', [], ['Mow pasture (30 Minutes)']],
      [1309, 'Journey into the past', "Waupee's Grandfather"],
      [1310, 'Thomas', ''],
      [1397, 'Thomas', 'Thomas Herson'],
      [1398, 'Thomas', 'Thomas Herson'],
      [1399, 'Thomas', 'Thomas Herson'],
      [1311, 'Thomas', 'Thomas Herson', [['pony', 1], ['crutch_accurate', 1]]],
      [1312, 'The second attack', '', [], [], 'Fighter of the red hand'],
      [1313, 'The old fort', 'Old fort', [], ['Picking tomatoes (30 Minutes)']],
      [1314, 'A battle won', 'Corn field', [['corn', 4]], ['Picking corn (30 Minutes)']],
      [1315, 'The Chief', 'Camp of the Irkatchi', [], ['Demolishing the dam (30 Minutes)']],
      [1316, 'Burned uniform', '', [['fabric', 3]]],
      [1377, 'Tailored uniform', ''],
      [1317, 'Chivington', '', [], ["Printing newspaper 'The Western Star' (2 Hours)"]],
      [1318, 'Pastor Brahms', 'Old fort', [], ['Guarding the fort (8 Hours)']],
      [1319, "Chivington's farm", "Chivington's farm", [['dynamite', 3], ['club', 5], ['leadshot', 2]]],
      [1333, 'The missing button', ''],
      [1320, 'The Irkatchi tribe', "Chivington's farm", [], ['Selling guns to Indians (10 Hours)']],
      [1321, 'George Jackson', "Chivington's farm", [], [], 'George Jackson'],
      [1322, "Breagon's hiding place", ''],
      [1323, 'Mayor Breagon', 'Burham City', [], [], 'Deputy'],
      [1324, 'Brave fighter', '', [], ['Serving in the army (10 Hours)']],
      [1326, 'Irkatchi fighters', 'Camp of the Irkatchi', [], ['Hunting buffalo (10 Hours)']],
      [1327, 'War preparations', '', [['sledgehammer', 1], ['hammer', 3], ['toolbox', 2], ['planks', 30], ['dynamite', 4]]],
      [1328, 'Attack', 'Burham City', [], [], 'Sheriff'],
      [1329, 'Hold the ranks!', 'Burham City', [], [], 'Marshall'],
    ],
    Unforgiven: [
      [16, 'The rowdy', '', [['copper_pyrites', 1]]],
      [17, 'The right outfit', ''],
      [18, 'Gathering in the forest', '', [], ['Felling trees (4x)']],
      [19, '3 henchmen', '', [], [], 'Henchman'],
      [20, '3 henchmen', '', [['berrys', 3]]],
      [21, 'Wood', '', [['planks', 3]]],
      [22, 'Unforgiven', '', [], [], 'Unforgiven'],
    ],
    'The Dalton clan': [
      [54, 'Tool box', '', [['toolbox', 1]]],
      [55, 'Dynamite', '', [['dynamite', 2]]],
      [56, 'Ambush at the bridge', '', [['ticket', 1]]],
      [57, 'Lots of coffins', '', [['slicer', 1]]],
      [58, 'Shootout in the saloon', '', [], [], 'Grat Dalton'],
    ],
    Gemstones: [
      [33, 'Precious rocks on chains', '', [['indian_chain_blue', 1], ['indian_chain_green', 1]]],
      [34, 'Precious rocks from the water', '', [['gems', 2]]],
      [35, 'Precious rocks from the ground', '', [], [], 'Cemetery watchman'],
      [36, 'Precious rocks from the grave', '', [['spade', 1]]],
    ],
  };
  // tw-db shows items by their picture: the game's own name for some of them, in case the picture isn't found.
  const LA_NAMES = { planks: ['planks', 'boards', 'board'], turkey: ['turkey'], sugar: ['sugar'], beans: ['beans'], berrys: ['berries'], flour: ['flour'], corn: ['corn'], fabric: ['roll of cloth', 'fabric'], dynamite: ['dynamite'], toolbox: ['tool box', 'toolbox'], ticket: ['train ticket'], slicer: ['slicer'], gems: ['semi-precious stones'], spade: ['spade'], copper_pyrites: ["fool's gold", 'copper pyrites'], cottonbale: ['bale of cotton', 'cotton bale', 'cotton'], needleandthreat: ['needle and thread'], tabacco: ['tobacco'], hammer: ['hammer'], sledgehammer: ['sledge hammer', 'sledgehammer'], club: ['club'], leadshot: ['lead shot', 'leadshot'], pony: ['pony'] };
  const LA_STEPS = (() => {
    const m = {};
    for (const chain of Object.keys(QUEST_CHAINS)) QUEST_CHAINS[chain].forEach((st, i) => (m[st[0]] = { chain, i }));
    return m;
  })();
  // Items the bot can name: bag, quests, job drops, wish list (base ids).
  function itemPool() {
    const pool = new Set();
    for (const x of G.bagItems()) pool.add(baseId(x.itemId));
    if (C.quests) for (const q of C.quests.list) for (const r of q.reqs) if (r.itemId) pool.add(baseId(r.itemId));
    if (C.jobs) for (const j of Object.values(C.jobs.byId)) for (const d of j.durs) for (const i of d.items) pool.add(i.base);
    for (const k of Object.keys(helperWishes())) pool.add(Number(k));
    return pool;
  }
  // A tw-db picture name ("planks") to the game's item: its picture file first, then its English name.
  function laItem(key) {
    if (!C.laItems) C.laItems = {};
    if (key in C.laItems) return C.laItems[key];
    let hit = 0;
    const pool = Array.from(itemPool());
    const pic = new RegExp('/' + key.replace(/[^a-z0-9_]/gi, '') + '\\.png', 'i');
    for (const b of pool) {
      const it = G.item(b);
      if (it && pic.test(String(it.image || it.img || ''))) {
        hit = b;
        break;
      }
    }
    if (!hit) {
      const names = LA_NAMES[key] || [key.replace(/_/g, ' ')];
      for (const n of names) {
        const b = pool.find((x) => G.itemName(x).toLowerCase() === n);
        if (b) {
          hit = b;
          break;
        }
      }
    }
    if (hit || C.jobs) C.laItems[key] = hit; // remembered once the job drops are known
    return hit;
  }
  // The steps that come after each quest you hold, while they are accepted at a far place (up to 3): as quests to
  // gather for (items only), with what they want there (jobs, duels) for the log.
  function lookAheadQuests() {
    if (!S().questLookAhead || !C.quests) return [];
    const held = new Set(C.quests.list.map((x) => Number(x.id)));
    const out = [];
    const seen = new Set();
    for (const quest of C.quests.list) {
      const at = LA_STEPS[Number(quest.id)];
      if (!at || state.excludedQuests[quest.id]) continue;
      const steps = QUEST_CHAINS[at.chain];
      let n = 0;
      for (let i = at.i + 1; i < steps.length && n < 3; i++) {
        const st = steps[i];
        if (!st[2]) break; // given in a town saloon: no trip, nothing to look ahead for
        n++;
        if (held.has(st[0]) || seen.has(st[0])) continue;
        seen.add(st[0]);
        const reqs = [];
        const unknown = [];
        for (const [key, count] of st[3] || []) {
          const b = laItem(key);
          if (b) reqs.push({ kind: 'item', itemId: fullId(b), count, solved: false, info: G.itemName(b) + ' 0/' + count });
          else unknown.push(count + '× ' + key.replace(/_/g, ' '));
        }
        out.push({ id: 'la' + st[0], qid: st[0], title: st[1] + ' (' + at.chain + ')', place: st[2], after: quest.title, reqs, unknown, jobs: st[4] || [], duel: st[5] || '' });
      }
    }
    return out;
  }
  // The log: what comes next where, once per step.
  function noteLookAhead() {
    for (const lq of lookAheadQuests()) {
      const bits = [];
      if (lq.reqs.length) bits.push(lq.reqs.map((r) => r.count + '× ' + G.itemName(r.itemId)).join(', ') + ' gathered before the trip');
      if (lq.unknown.length) bits.push(lq.unknown.join(', ') + ' (not found in your bag or job drops yet)');
      if (lq.jobs.length) bits.push('there, after accepting: ' + lq.jobs.join(', '));
      if (lq.duel) bits.push('a duel against ' + lq.duel);
      logOnce('la' + lq.qid, 'Look-ahead (tw-db.info): after "' + lq.after + '" comes "' + lq.title + '" at ' + lq.place + (bits.length ? ': ' + bits.join('; ') : ': nothing to bring') + '.');
    }
  }

  // ---- far trips (the sword master, the Master Field Cook): only when you are away or at night
  const FAR_GOALS = [
    { id: 'sword', name: 'The sword master', match: /sword/i },
    { id: 'mfc', name: 'Master Field Cook', match: /field ?cook|master cook|\bcook\b/i },
  ];
  // Time left in the night window (Settings: far trips at night, e.g. 23:00–07:00), 0 outside it.
  function nightLeft() {
    const s = S();
    if (!s.farNight) return 0;
    const from = Math.max(0, Math.min(23, Number(s.farNightFrom) || 0));
    const to = Math.max(0, Math.min(23, Number(s.farNightTo) || 0));
    if (from === to) return 0;
    const d = new Date();
    const h = d.getHours() + d.getMinutes() / 60;
    const inside = from < to ? h >= from && h < to : h >= from || h < to;
    if (!inside) return 0;
    const end = new Date(d);
    end.setHours(to, 0, 0, 0);
    if (end <= d) end.setDate(end.getDate() + 1);
    return end - d;
  }
  // Time far trips may use now: away mode or the night window, whichever lasts longer.
  const farLeft = () => Math.max(awayLeft(), nightLeft());
  function farGoals() {
    if (!state.farGoals || typeof state.farGoals !== 'object') state.farGoals = {};
    return FAR_GOALS.map((d) => Object.assign(state.farGoals[d.id] || (state.farGoals[d.id] = {}), { id: d.id, name: d.name, match: d.match }));
  }
  // Is this goal still wanted? The sword master: while a quest of yours names it. Master Field Cook: until reached.
  function farGoalOpen(g) {
    if (g.doneAt) return false;
    if (g.id === 'sword') return !!(C.quests && C.quests.list.some((q) => !state.excludedQuests[q.id] && (/sword master/i.test(q.title) || q.reqs.some((r) => !r.solved && /sword master/i.test(r.info || '')))));
    return true;
  }
  function locLabel(key) {
    const info = state.locInfo && state.locInfo[key];
    if (info && info.name) return info.name;
    const ql = (C.map && C.map.questLocs) || {};
    const pt = Array.isArray(ql[key]) && Array.isArray(ql[key][0]) ? { x: Number(ql[key][0][0]), y: Number(ql[key][0][1]) } : null;
    if (pt) {
      const same = (o) => o && Number(o.x) === pt.x && Number(o.y) === pt.y;
      const q = C.quests && C.quests.list.find((x) => same(x.employerAt));
      if (q && q.employerName) return q.employerName;
      const v = Object.values(state.visits || {}).concat(Object.values(state.places || {})).find((x) => same(x) && x.name);
      if (v) return v.name;
    }
    return 'quest location ' + key;
  }
  // Each quest location on the minimap: who is there (asked once a day; the reply names the giver and quests).
  async function identifyLocations() {
    if (S().dryRun || now() < (C.locWait || 0) || !C.map) return false;
    C.locWait = now() + 3600000;
    if (!state.locInfo || typeof state.locInfo !== 'object') state.locInfo = {};
    const ql = C.map.questLocs || {};
    const s = S();
    // v1.9.2: with "pick up quests" on, every quest location is asked every 6 hours (nearest first) and the quests it
    // offers are taken: accepted from here when the game allows it, else walked to (state.visits).
    const pickup = s.pickupQuests && s.acquireQuests && C.quests;
    const every = pickup ? 6 * 3600000 : 24 * 3600000;
    const me = G.position();
    const keys = Object.keys(ql).sort((a, b) => {
      const pa = Array.isArray(ql[a]) && ql[a][0];
      const pb = Array.isArray(ql[b]) && ql[b][0];
      const d = (p) => (me && Array.isArray(p) ? Math.hypot(Number(p[0]) - me.x, Number(p[1]) - me.y) : 1e9);
      return d(pa) - d(pb);
    });
    let asked = 0;
    let got = 0;
    let room = C.quests ? (Number(C.quests.capacity) || 30) - C.quests.list.length - 1 : 0;
    for (const k of keys) {
      const pt = Array.isArray(ql[k]) && Array.isArray(ql[k][0]) ? ql[k][0] : null;
      if (!pt) continue;
      const old = state.locInfo[k];
      if (old && old.bad && now() - old.at < 7 * 86400000) continue; // v2.1.2: the game doesn't know this number as a giver
      if (old && now() - old.at < every && (old.ekey !== undefined || old.err)) continue; // v2.1.0: asked again once for its key
      if (asked >= (pickup ? 6 : 4)) break;
      asked++;
      let r;
      try {
        r = await ajax('call', 'quest_employer', '', { employer: k, x: Number(pt[0]), y: Number(pt[1]) });
      } catch (e) {
        r = { error: true, msg: e.message };
      }
      const e = (r && (r.employer || r.msg)) || {};
      if (!state.locRaw || typeof state.locRaw !== 'object') state.locRaw = {};
      try {
        state.locRaw[k] = JSON.stringify(r).slice(0, 500);
      } catch (err) {
        state.locRaw[k] = String(r);
      }
      const titles = (e.open || e.quests || []).map((x) => strip((x && (x.title || x.name)) || '')).filter(Boolean);
      const name = strip(e.name || e.employer_name || e.title || (r && (r.name || r.employer_name)) || '');
      // v2.1.0: the giver's own key (e.g. "tiny_eagle"): the game walks to a map giver by it (TaskWalk(key,
      // 'questgiver', x, y), like the giver window's walk button). The minimap's number is only the location's id.
      const ekey = strip(String(e.key || e.employer_key || (r && (r.key || r.employer_key)) || ''));
      if (isUnknownEmployer(r)) {
        state.locInfo[k] = Object.assign({}, old || {}, { at: now(), x: Number(pt[0]), y: Number(pt[1]), bad: true, ekey: (old && old.ekey) || '', err: errText(r) });
        logOnce('locbad' + k, 'Quest location ' + k + ': the game does not know it as a quest giver ("' + errText(r) + '"); not asked again for a week. Walks there use the giver key known for the place (tw-db), else the way round via the job next to it.');
        continue;
      }
      state.locInfo[k] = { at: now(), x: Number(pt[0]), y: Number(pt[1]), name, ekey: ekey && ekey !== String(k) ? ekey : '', quests: titles.slice(0, 15), err: r && r.error ? errText(r) : '' };
      if ((name || titles.length) && !old) log('Quest location ' + k + ': ' + (name || 'someone') + (titles.length ? ' (quests: ' + titles.slice(0, 3).join(', ') + ')' : '') + '.');
      if (!pickup || (r && r.error)) continue;
      const giver = { key: k, name: name || locLabel(k) };
      for (const raw of e.open || []) {
        if (!raw || raw.accepted || raw.acceptable === false || room <= 0) continue;
        if (!s.acquireRepeatable && /repeatable/i.test(strip(raw.groupTitle || ''))) continue;
        if (C.quests.list.some((x) => String(x.id) === String(raw.id))) continue;
        let a;
        try {
          a = await ajax('call', 'quest', 'accept_quest', { quest_id: Number(raw.id) });
        } catch (err) {
          a = { error: true, msg: err.message };
        }
        if (a && !a.error) {
          got++;
          room--;
          noteAccepted(strip(raw.title), giver.name);
          log('Picked up new quest "' + strip(raw.title) + '" from ' + giver.name + '.', 'good');
          continue;
        }
        // "You have to be there to accept it": remembered; the bot walks there (nearby first, far ones once the
        // quest area is done).
        addVisit(giver, raw, { x: Number(pt[0]), y: Number(pt[1]) });
      }
    }
    if (got) {
      C.quests.at = 0;
      reloadPage('show the ' + got + ' new quest' + (got > 1 ? 's' : ''));
    }
    // A goal without a spot gets the location whose giver or quests carry its name.
    for (const g of farGoals()) {
      if (g.key) continue;
      const hit = Object.keys(state.locInfo).find((k) => {
        const li = state.locInfo[k];
        return g.match.test(li.name || '') || (li.quests || []).some((t) => g.match.test(t));
      });
      if (hit) {
        const li = state.locInfo[hit];
        Object.assign(g, { key: hit, x: li.x, y: li.y, auto: true });
        log(g.name + ': found at ' + locLabel(hit) + ' (' + li.x + ',' + li.y + '). ' + (farTripsAnyTime() ? 'The trip runs once the quest work nearby is done.' : 'The trip runs when you are away or at night.'), 'good');
      }
    }
    return asked > 0;
  }
  // v2.0.0: far trips any time (the default), or only away / at night.
  const farTripsAnyTime = () => S().farTrips !== 'away';
  // Nothing for quests to do right now (no item to farm, no step, no turn-in): the far trips may go.
  function questsIdleNow(q, from) {
    const was = C.quiet;
    C.quiet = true;
    let r;
    try {
      r = planQuests(q, from);
    } catch (e) {
      r = { plan: null };
    } finally {
      C.quiet = was;
    }
    return !r.plan;
  }
  // Away or at night (or any time, once the quest work nearby is done): the next open far goal.
  function farGoalStep(q) {
    if (state.trip) return false;
    const left = farLeft();
    const any = farTripsAnyTime();
    if (!left && !any) return false;
    const from = queueEndPos(q) || G.position();
    let idle = null;
    for (const g of farGoals()) {
      if (!g.key || !g.x || !farGoalOpen(g)) continue;
      if (now() - (g.triedAt || 0) < 12 * 3600000) continue;
      const secs = from ? wayTime(from, g) : NaN;
      if (!left) {
        if (idle === null) idle = questsIdleNow(q, from);
        if (!idle) {
          logOnce('farwait' + g.id + utcDay(), g.name + ': the trip starts once the quest work nearby is done.');
          return false;
        }
      } else if (isFinite(secs) && secs * 1000 > left + 1800000 && !any) {
        logOnce('farfit' + g.id, g.name + ': ' + fmtDur(Math.round(secs)) + ' away, more than the ' + fmtSpan(left) + ' you are away. It waits for a longer away time.');
        continue;
      }
      g.triedAt = now();
      state.trip = { key: g.key, ekey: walkKey(g.key, g.name), x: g.x, y: g.y, name: g.name + ' (' + locLabel(g.key) + ')', when: 'now', bank: G.cash() >= 1000, phase: 'wait', walks: 0, at: now(), goal: g.id };
      log('Far trip ' + (!left ? '(the quest work nearby is done)' : 'while you are ' + (awayLeft() ? 'away' : 'asleep (night window)')) + ': ' + g.name + ', ' + (isFinite(secs) ? fmtDur(Math.round(secs)) + ' away' : 'far away') + '.', 'good');
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- quest givers you have to visit
  const PLACE_STOP = ['indian', 'village', 'town', 'grandfather', 'grandmother', 'father', 'mother', 'house', 'camp', 'ranch', 'saloon', 'sheriff', 'office', 'station', 'river', 'lake'];
  // Where a quest giver stands: from the saloon list entry, the giver's own reply, or a quest of yours they gave.
  function employerCoords(g, e) {
    const emp = e && e.employer;
    const cands = [g, g && g.coords, emp, emp && emp.coords, emp && emp.employer_coords];
    for (const c of cands) if (c && Number(c.x) && Number(c.y)) return { x: Number(c.x), y: Number(c.y) };
    const p = findPlace(g && g.name ? strip(g.name) : '') || findPlace(g && g.key);
    return p ? { x: p.x, y: p.y, loose: p.loose } : null;
  }
  // A quest you can only accept in person: remembered with what it needs, so that is gathered on the way.
  function addVisit(g, raw, at) {
    if (!state.visits || typeof state.visits !== 'object') state.visits = {};
    const key = String(g.key);
    if (state.visitFails && now() - (state.visitFails[key] || 0) < 24 * 3600000) return;
    const v = state.visits[key] || (state.visits[key] = { key, name: strip(g.name || key), x: at.x, y: at.y, quests: [], at: now() });
    v.x = at.x;
    v.y = at.y;
    v.at = now();
    const pq = parseQuest(raw);
    v.quests = v.quests.filter((x) => x.id !== pq.id).concat([{ id: pq.id, title: pq.title, reqs: pq.reqs }]);
    const items = pq.reqs.filter((r) => r.kind === 'item').map((r) => r.info);
    logOnce(
      'visit' + key + ':' + pq.id,
      'You have to be at ' + v.name + ' to accept "' + pq.title + '". I\'ll go there' + (items.length ? ' once you have ' + items.join(', ') + ', so it can be turned in on the spot' : '') + (at.loose ? ' (place guessed from a giver with a similar name)' : '') + '.',
      'good'
    );
  }

  // ---------------------------------------------------------------- building up your home town
  const parseMoney = (t) => Number(String(t == null ? '' : t).replace(/[^\d]/g, '')) || 0;
  // Town hall: which building to work on, and what one construction run gives and costs. Re-read every 30 min.
  async function loadBuild(force) {
    const town = G.homeTown();
    if (!town) return (C.build = { at: now(), list: [], target: null });
    if (!force && C.build && now() - C.build.at < 30 * 60000) return C.build;
    const ch = await ajax('call', 'building_cityhall', '', { town_id: town.id });
    if (ch.error) throw new Error('town hall: ' + errText(ch));
    const list = (ch.buildings || []).map((b) => ({
      key: String(b.key),
      name: strip(b.name || b.key),
      stage: Number(b.stage) || 0,
      maxStage: Number(b.maxStage) || 0,
      infinite: !!b.infinite || b.key === 'church',
      bp: Number(b.buildPoints) || 0,
      next: Number(b.nextStagePoints) || 0,
    }));
    const open = list.filter((b) => b.infinite || b.stage < b.maxStage);
    // Closest to its next stage first (a finished stage helps the town sooner); the never-ending church last.
    open.sort((a, b) => (a.infinite ? 1 : 0) - (b.infinite ? 1 : 0) || b.bp / Math.max(1, b.next) - a.bp / Math.max(1, a.next));
    const target = (S().buildKey && open.find((b) => b.key === S().buildKey)) || open[0] || null;
    C.build = { at: now(), list, open, target, durs: [], treasury: 0 };
    if (!target) return C.build;
    const r = await ajax('mode', 'cityhall_build', 'build', { x: town.x, y: town.y, building: target.key });
    if (r.error) throw new Error('construction: ' + errText(r));
    const jd = r.jobDurationData || {};
    C.build.durs = Object.keys(jd)
      .map((k) => {
        const v = jd[k] || {};
        const ex = v.expCalc || {};
        return { secs: Number(v.calcduration) || Number(k) || 0, cost: parseMoney((String(v.formatted || '').match(/\(([^)]*)\)/) || [])[1]), xp: ((Number(ex.min) || 0) + (Number(ex.max) || Number(ex.min) || 0)) / 2, text: strip(v.formatted) };
      })
      .filter((d) => d.secs > 0)
      .sort((a, b) => a.secs - b.secs);
    C.build.treasury = parseMoney(r.deposit);
    C.build.points = r.jobPoints == null ? 0 : Number(r.jobPoints) || 0;
    return C.build;
  }
  // Energy a construction run costs: measured the first time, until then like a job of that length.
  const buildEnergy = (secs) => Number((state.buildEnergy || {})[secs]) || (secs <= 60 ? 1 : secs <= 900 ? 5 : Math.ceil((12 * secs) / 3600));

  // Construction instead of the XP job when it gives at least buildMinPct % of that job's XP per energy (and the
  // treasury can pay, when it pays).
  function planBuild(q, from, xpPlan) {
    const s = S();
    if (!s.buildTown || !C.build || !C.build.target || typeof TaskBuild === 'undefined' || !from) return null;
    // Labor points below 0: the town gets no construction points ((LP / 10 + 5) × time), but the game still shows the
    // XP. One cheap test run tells whether that XP is paid: then construction stays in the XP grind.
    let test = false;
    if (C.build.points < 0) {
      const bx = state.buildXp || (state.buildXp = { status: '' });
      if (bx.status === 'no') {
        logOnce('buildlp', 'Town construction is off: your construction labor points are ' + C.build.points + ' and a test run gave no XP.');
        return null;
      }
      if (bx.status === 'testing') return null;
      if (bx.status !== 'ok') test = true;
    }
    if (now() - (state.buildFailAt || 0) < 3600000) return null;
    const town = G.homeTown();
    if (!town) return null;
    const travel = wayTime(from, town);
    if (s.maxTravelMin > 0 && isFinite(travel) && travel > s.maxTravelMin * 60) return null;
    const byTown = s.buildPay !== 'player';
    const queued = q.filter((t) => tType(t) === 'build').length;
    // v2.5.1: quest jobs, crafting materials and XP jobs first: construction only when no XP job can go, and at most
    // 2 runs queued, so the bot looks for XP jobs again every hour or two. Live: 8 one-hour runs queued at once.
    if (s.buildLast && xpPlan && xpPlan.kind === 'job') return null;
    if (s.buildLast && queued >= 2) return null;
    let best = null;
    for (const d of C.build.durs) {
      if (d.secs > 3600) continue; // 1 h at most, so the queue keeps moving
      if (test && d.secs !== C.build.durs[0].secs) continue; // the test: the shortest, cheapest run
      const e = buildEnergy(d.secs);
      if (G.energy() < e) continue;
      if (byTown && d.cost * (queued + 1) > C.build.treasury) continue;
      const per = d.xp / Math.max(1, e);
      if (!best || per > best.per + 1e-9 || (Math.abs(per - best.per) < 1e-9 && d.secs > best.d.secs)) best = { d, e, per };
    }
    if (!best) {
      const short = C.build.durs.filter((d) => d.secs <= 3600);
      if (byTown && short.length && short.every((d) => d.cost * (queued + 1) > C.build.treasury)) logOnce('buildmoney', 'Town construction waits: the treasury ($' + num(C.build.treasury) + ') can not pay for a run yet.');
      return null;
    }
    const jobPer = xpPlan && xpPlan.kind === 'job' && xpPlan.metric !== 'money' ? Number(xpPlan.perEnergy) || 0 : 0;
    if (jobPer > 0 && best.per < (jobPer * (Number(s.buildMinPct) || 0)) / 100) return null;
    const t = C.build.target;
    return {
      kind: 'build',
      test,
      xpExpect: best.d.xp,
      key: t.key,
      x: town.x,
      y: town.y,
      duration: best.d.secs,
      cost: best.e,
      money: best.d.cost,
      travel,
      why:
        (test ? 'test (does construction pay XP with your labor points below 0?): ' : C.build.points < 0 ? 'construction for XP: ' : 'build up ' + town.name + ': ') + t.name + ' ' + fmtDur(best.d.secs) + ' (~' + Math.round(best.d.xp) + ' XP' + (best.d.cost ? ', $' + num(best.d.cost) + (byTown ? ' from the treasury' : '') : '') +
        (t.next ? ', stage ' + (t.stage + 1) + ': ' + num(t.bp) + '/' + num(t.next) + ' points' : '') + ')',
    };
  }
  const withBuild = (q, from, xpPlan) => planBuild(q, from, xpPlan) || xpPlan;

  async function addBuild(p) {
    if (S().dryRun) {
      logOnce('dry', '[dry run] would queue: ' + p.why);
      return 'dry';
    }
    const before = G.energy();
    let ok;
    try {
      ok = await queueTask(new TaskBuild(p.x, p.y, p.key, p.duration, S().buildPay === 'player' ? 'player' : 'town'));
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      if (capRefusal()) return false;
      state.buildFailAt = now();
      log('The game did not add the construction (' + p.why + '). Trying again in an hour.', 'warn');
      return false;
    }
    const used = before - G.energy();
    if (used > 0) (state.buildEnergy || (state.buildEnergy = {}))[p.duration] = used;
    if (p.test) {
      const added = G.queue().slice(-1)[0];
      state.buildXp = { status: 'testing', qid: added && tQueueId(added), expect: Number(p.xpExpect) || 0, xp0: null, at: now() };
    }
    if (C.build && S().buildPay !== 'player') C.build.treasury = Math.max(0, C.build.treasury - (p.money || 0));
    state.lastProgress = now();
    log('Queued ' + p.why);
    return true;
  }

  // Recipes that make what a levelled recipe needs (tomato puree for tomato sauce): crafted too, even when they no
  // longer raise your skill.
  function feederRecipes() {
    const out = [];
    if (!C.craft) return out;
    for (const r of craftFocus()) {
      for (const x of r.resources) {
        const f = C.craft.recipes.find((y) => y.learned && baseId(y.product) === x.base);
        if (f && out.indexOf(f) < 0) out.push(f);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- money away from home
  // Cash on hand can be lost in duels. At home everything is banked (low fee). Far from home with $1000+, half of
  // it goes into the bank of the nearby town with the lowest deposit fee (at most 25 %), before moving on.
  const townAt = (pt) => {
    const towns = (C.map && C.map.towns) || {};
    for (const k in towns) {
      const tw = towns[k];
      if (tw && Number(tw.x) === Number(pt.x) && Number(tw.y) === Number(pt.y)) return { id: Number(tw.town_id || k), x: Number(tw.x), y: Number(tw.y), name: strip(tw.name) || 'town' };
    }
    return null;
  };
  // A town's deposit fee (%), or null when it has no bank. Cached for a day.
  async function bankFee(townId) {
    if (!state.bankFees || typeof state.bankFees !== 'object') state.bankFees = {};
    const c = state.bankFees[townId];
    if (c && now() - c.at < 24 * 3600000) return c.fee;
    let r;
    try {
      r = await ajax('mode', 'building_bank', 'get_data', { town_id: townId });
    } catch (e) {
      r = { error: true };
    }
    const fee = r && !r.error && r.deposit_fee != null && isFinite(Number(r.deposit_fee)) ? Number(r.deposit_fee) : null;
    state.bankFees[townId] = { fee, name: strip((r && r.town_name) || ''), at: now() };
    return fee;
  }
  async function depositPart(town, pct, why) {
    const s = S();
    const cash = G.cash();
    const amount = Math.floor((cash * Math.max(0, Math.min(100, pct))) / 100);
    if (amount <= 0) return false;
    if (s.dryRun) {
      logOnce('dry', '[dry run] would deposit $' + amount + ' in ' + town.name);
      return false;
    }
    let r;
    try {
      r = await ajax('call', 'building_bank', 'deposit', { town_id: town.id, amount });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    state.lastAwayDeposit = now();
    if (r.error) {
      log('Could not deposit in ' + town.name + ': ' + errText(r), 'warn');
      return false;
    }
    try {
      if (r.own_money != null && typeof Character.setMoney === 'function') Character.setMoney(Number(r.own_money));
      if (r.deposit != null && typeof Character.setDeposit === 'function') Character.setDeposit(Number(r.deposit));
    } catch (e) {
      /* the top bar catches up on the next reload */
    }
    const rep = R();
    rep.deposited += amount - (Number(r.fee) || 0);
    rep.fees += Number(r.fee) || 0;
    log('Deposited $' + amount + ' (' + pct + '% of your cash) in ' + town.name + (r.fee ? ' (fee $' + r.fee + ')' : '') + why + '.', 'good');
    return true;
  }
  // Standing in a town that is not home, with a lot of cash: bank part of it here if the fee is acceptable.
  async function maybeDepositAway() {
    const s = S();
    if (!s.bankEnabled || !s.awayBank || state.bankStop || G.inHomeTown() || G.cash() < (Number(s.awayBankAbove) || 0)) return false;
    if (now() - (state.lastAwayDeposit || 0) < 30 * 60000) return false;
    const p = G.position();
    const town = p && townAt(p);
    if (!town) return false;
    const fee = await bankFee(town.id);
    if (fee == null || fee > (Number(s.awayBankMaxFee) || 0)) {
      state.lastAwayDeposit = now(); // don't ask again for a while
      return false;
    }
    return depositPart(town, Number(s.awayBankPct) || 0, ' (fee ' + fee + '%, safer than carrying it)');
  }
  // When the queue is nearly empty, far from home, with a lot of cash: one stop at the nearby town with the lowest
  // fee. New work waits until the cash is banked (a few seconds after arriving).
  async function awayBankStop(q) {
    const s = S();
    if (!s.bankEnabled || !s.awayBank || state.bankStop || q.length > 1 || G.cash() < (Number(s.awayBankAbove) || 0)) return false;
    if (now() - (state.lastAwayDeposit || 0) < 2 * 3600000 || typeof TaskWalk === 'undefined') return false;
    const from = queueEndPos(q);
    const home = G.homeTown();
    if (!from || (home && wayTime(from, home) <= (Number(s.awayHomeMin) || 0) * 60)) return false; // home is near: bank there
    const maxSecs = (Number(s.awayBankWalkMin) || 0) * 60;
    const towns = (C.map && C.map.towns) || {};
    const near = [];
    for (const k in towns) {
      const tw = towns[k];
      if (!tw || !Number(tw.x)) continue;
      const pt = { x: Number(tw.x), y: Number(tw.y) };
      if (Math.abs(pt.x - from.x) + Math.abs(pt.y - from.y) > 8000) continue; // far away anyway
      const secs = wayTime(from, pt);
      if (isFinite(secs) && secs <= maxSecs) near.push({ id: Number(tw.town_id || k), x: pt.x, y: pt.y, name: strip(tw.name) || 'town', secs });
    }
    near.sort((a, b) => a.secs - b.secs);
    let best = null;
    for (const tw of near.slice(0, 6)) {
      const fee = await bankFee(tw.id);
      if (fee == null || fee > (Number(s.awayBankMaxFee) || 0)) continue;
      if (!best || fee < best.fee - 1e-9 || (Math.abs(fee - best.fee) < 1e-9 && tw.secs < best.secs)) best = Object.assign(tw, { fee });
    }
    if (!best) {
      state.lastAwayDeposit = now(); // nothing near with a bank and a fair fee: try again later
      logOnce('awaynone', 'Carrying $' + num(G.cash()) + ': no bank within ' + s.awayBankWalkMin + ' min with a fee of ' + s.awayBankMaxFee + '% or less. It waits for home or the next town.');
      return false;
    }
    if (s.dryRun) {
      logOnce('dry', '[dry run] would walk to ' + best.name + ' to bank (fee ' + best.fee + '%)');
      return false;
    }
    let ok = false;
    try {
      ok = await queueTask(new TaskWalk(best.id, 'town'));
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      state.lastAwayDeposit = now();
      return false;
    }
    state.bankStop = { id: best.id, x: best.x, y: best.y, name: best.name, fee: best.fee, at: now() };
    log('Carrying $' + num(G.cash()) + ' far from home: stopping in ' + best.name + ' (' + fmtDur(Math.round(best.secs)) + ', fee ' + best.fee + '%) to bank ' + s.awayBankPct + '% of it.');
    return true;
  }

  // ---------------------------------------------------------------- a long trip, when the automation bonus ends
  // You pick the place (Quests tab: the minimap's quest locations, sorted by walk from home, or a giver you know).
  // While the automation bonus lasts the bot keeps working as usual. When it ends (or right away, if you choose):
  //   1. no new work; what is queued finishes,  2. walk home and bank everything,
  //   3. walk there, doing jobs that lie on the way first (quest items, materials, XP),
  //   4. on arrival: turn in, accept the quests there; then normal work again.
  function tripPlaces() {
    const out = [];
    const home = G.homeTown();
    const ql = (C.map && C.map.questLocs) || {};
    for (const k of Object.keys(ql)) {
      for (const pt of Array.isArray(ql[k]) ? ql[k] : []) {
        if (Array.isArray(pt) && Number(pt[0]) && Number(pt[1])) out.push({ key: String(k), x: Number(pt[0]), y: Number(pt[1]), name: 'Quest location ' + k + ' (' + pt[0] + ',' + pt[1] + ')' });
      }
    }
    for (const pl of Object.values(state.places || {})) if (pl && pl.x && pl.key) out.push({ key: pl.key, x: pl.x, y: pl.y, name: pl.name });
    for (const v of Object.values(state.visits || {})) if (v && v.x) out.push({ key: v.key, x: v.x, y: v.y, name: v.name });
    out.forEach((o) => (o.secs = home ? wayTime(home, o) : NaN));
    return out.sort((a, b) => (isFinite(a.secs) ? a.secs : 1e12) - (isFinite(b.secs) ? b.secs : 1e12));
  }
  // The current trip is over (arrived, or given up): the next planned one, if any.
  function endTrip() {
    const next = Array.isArray(state.tripQueue) && state.tripQueue.length ? state.tripQueue.shift() : null;
    state.trip = next;
    if (next) {
      next.phase = 'wait';
      next.walks = 0;
      log('Next trip: ' + next.name + '.', 'good');
    }
  }
  const tripPhaseText = (t) =>
    t.phase === 'wait'
      ? t.when === 'now'
        ? 'starting now'
        : t.when === 'away'
          ? 'waits for away mode (Status tab)'
          : 'waits until the automation bonus ends (queue back to 4) or away mode'
      : t.phase === 'home'
        ? 'walking home to bank first'
        : 'on the way';
  function nearestTown(pt) {
    let best = null;
    const towns = (C.map && C.map.towns) || {};
    for (const k in towns) {
      const tw = towns[k];
      if (!tw || !Number(tw.x)) continue;
      const d = Math.hypot(Number(tw.x) - pt.x, Number(tw.y) - pt.y);
      if (!best || d < best.d) best = { id: Number(tw.town_id || k), x: Number(tw.x), y: Number(tw.y), name: strip(tw.name) || 'town', d };
    }
    return best;
  }
  // ---- v2.1.0: settings that work against each other are put right by the bot (you: "a reasoning system, less
  // settings, more defaults, hard to mess up"). Each fix is logged once with its reason; the numbers you choose
  // within sensible ranges stay yours.
  function reasonSettings() {
    const s = S();
    const fixes = [];
    const set = (k, v, why) => {
      if (s[k] === v) return;
      fixes.push(k + ': ' + JSON.stringify(s[k]) + ' → ' + JSON.stringify(v) + ' (' + why + ')');
      s[k] = v;
    };
    if (Number(s.stuckReloadMin) > 0 && Number(s.stuckReloadMin) < 10) set('stuckReloadMin', 10, 'under 10 minutes reloads the page while it is only waiting (a meeting, a duel, a long job)');
    if (!(Number(s.hpSleepPct) >= 5)) set('hpSleepPct', 10, 'it never slept for HP');
    if (Number(s.safeHpPct) < Number(s.hpSleepPct) + 10) set('safeHpPct', Number(s.hpSleepPct) + 20, 'dangerous jobs must stop before the HP sleep level, not after it');
    if (s.useItems && !s.energyFirst) set('energyFirst', true, 'an energy item (your crafted food too) before walking to the hotel: less sleeping');
    if (Number(s.wakeEnergyPct) > 90) set('wakeEnergyPct', 80, 'the last 10-20 % takes the longest to sleep back; smart wake gets you up sooner when there is work');
    if (s.duelPlayers && Number(s.duelSafeCash) > 0 && Number(s.duelSafeCash) < playerDuelCashMax()) set('duelSafeCash', Math.max(1000, playerDuelCashMax() * 2), 'the walk home to bank came before you could carry what a duel allows');
    if (s.duelRisk === 'hunt' && Number(s.duelHuntWalkMin) < 5) set('duelHuntWalkMin', 15, 'under 5 minutes no one is ever close enough');
    if (Number(s.shamanMaxCost) > 0 && Number(s.shamanMaxCost) < 100) set('shamanMaxCost', 1500, 'not even one point fits under that');
    if (!s.duelSession && (s.duelPlayers || s.duelNpc)) set('duelSession', true, 'the game won\'t change clothes while a duel is queued: duels need the queue empty and the duel set on first');
    if (fixes.length) log('Settings check: ' + fixes.join('; ') + '.', 'warn');
    return fixes;
  }

  // ---- v2.0.9: duels as their own task (you: "the jobs need to be fully cleared, duel set equipped, then duel").
  // Game rules (the-west.net forum FAQ): clothes can't be changed while a duel is queued, nor when the change leaves a
  // queued job under 0 labor points; the duel is fought in what you wear then. So a session: (1) something is due
  // (saloon NPC duels while you are in or headed to a town, a player or bounty duel with someone to duel), (2) no new
  // tasks until the queue is empty (nothing queued is touched; at most duelDrainMin), (3) the duel set on, (4) the
  // saloon NPC duels (in a town, one after the other while HP and the daily count allow), (5) the player / bounty duel
  // queued, nothing else until it is fought, (6) your normal clothes, back to work. duelGapMin between sessions.
  const isDuelTask = (t) => /duel/.test(tType(t));
  async function duelWants(q) {
    const s = S();
    const out = { npc: false, player: null };
    const end = queueEndPos(q) || G.position();
    const townThere = (!q.length && inTown()) || !!(end && townAt(end));
    if (townThere && (s.duelNpc || s.dailyTasks)) out.npc = !!(await maybeDuelNpc({ check: true }));
    // v2.1.0: quest fights to win ("Defeat X") in the duel set too
    if ((townThere || !C.fightNeedTown) && fightTargets().some((t) => !t.lose)) out.fight = !!(await questFights({ check: true }));
    C.duelPickOnly = true;
    C.duelPicked = null;
    try {
      const qq = q.filter((t) => !isDuelTask(t)).slice(0, 0); // as if the queue were empty (it will be)
      if ((await maybeBounty(qq)) || (await maybeDuelPlayer(qq))) out.player = C.duelPicked;
    } finally {
      C.duelPickOnly = false;
    }
    C.pduelWait = 0;
    C.bountyWait = 0;
    return out.npc || out.player || out.fight ? out : null;
  }
  async function endDuelSession(text, level) {
    const ds = state.duelSess;
    state.duelSess = null;
    C.duelSessWait = now() + Math.max(10, Number(S().duelGapMin) || 60) * 60000;
    if (ds && ds.dressed) {
      state.dressed = true;
      state.dressedJob = 0;
      await dressDefault();
      await wearQuestItems(); // v2.1.5: anything a quest wants worn goes back on right away
    }
    if (text) log(text, level);
  }
  async function duelStep(q) {
    const s = S();
    if (!s.duelSession || noDuels() || s.dryRun || s.duelRisk === 'off') {
      if (state.duelSess) await endDuelSession('');
      return false;
    }
    let ds = state.duelSess;
    if (ds && now() - ds.at > (Math.max(30, Number(s.duelDrainMin) || 120) + 60) * 60000) {
      await endDuelSession('Duel session given up (it took too long). Back to work; the next one in an hour.', 'warn');
      return false;
    }
    if (!ds) {
      if (now() < (C.duelSessWait || 0) || q.some(isDuelTask)) return false;
      C.duelSessWait = now() + 5 * 60000;
      const w = await duelWants(q);
      if (!w) return false;
      ds = state.duelSess = { at: now(), phase: 'drain', npc: !!w.npc, fight: !!w.fight, player: w.player || null, npcDone: 0, fightsDone: 0 };
      const what = [w.fight ? 'quest fights' : '', w.npc ? 'saloon NPC duels' : '', w.player ? (w.player.kind === 'bounty' ? 'a bounty duel against ' : 'a duel against ') + w.player.name : ''].filter(Boolean).join(' and ');
      log('Duel time: ' + what + '. No new tasks until the queue is done (nothing queued is touched); then the duel set goes on and the duels run, then back to work.', 'good');
    }
    if (ds.phase === 'drain') {
      if (q.length) {
        if (now() - ds.at > Math.max(30, Number(s.duelDrainMin) || 120) * 60000) {
          await endDuelSession('Duel session skipped: the queue did not run empty in ' + (Number(s.duelDrainMin) || 120) + ' min. Back to work; the next try in an hour.', 'warn');
          return false;
        }
        state.lastProgress = now();
        setPlanText('Duel time: letting the queue run empty (' + q.length + ' task' + (q.length > 1 ? 's' : '') + ' left), then the duel set and the duels');
        return true;
      }
      // The queue is empty: the duel set on (the game allows it now), checked piece by piece.
      if (!state.defaultWear || !state.dressed) state.defaultWear = G.wearNow();
      const w = setWear('duel') || {};
      await wearSet('duel');
      const missing = Object.keys(w).filter((slot) => Number(w[slot]) && !sameItem(G.wornId(slot), w[slot]) && slotFree(slot));
      ds.dressed = true;
      // v2.1.5: no weapon in hand at all (it would not go on, or none fits): no duels this time, rather than fists.
      if (!G.wornId('right_arm') && Number(w.right_arm)) {
        await endDuelSession('Duel session skipped: the duel weapon would not go on (' + G.itemName(w.right_arm) + '), and no weapon is in hand. Back in your normal clothes; the next try in an hour.', 'warn');
        return false;
      }
      ds.phase = 'fight';
      log('Duel set on' + (missing.length ? ' (' + missing.length + ' piece' + (missing.length > 1 ? 's' : '') + ' would not go on: ' + missing.join(', ') + ')' : '') + ', nothing queued.', missing.length ? 'warn' : 'good');
    }
    if (ds.phase === 'fight') {
      // v2.1.0: quest fights to win first (each fought at once), in the duel set.
      if (ds.fight) {
        for (let i = 0; i < 5; i++) {
          if (!(await questFights({ session: true }))) break;
          ds.fightsDone++;
        }
      }
      // Saloon NPC duels, one after the other (each is fought at once, no task).
      if (ds.npc && inTown()) {
        for (let i = 0; i < 10; i++) {
          if (!(await maybeDuelNpc({ session: true }))) break;
          ds.npcDone++;
        }
      }
      // A player or bounty duel: queued now, with the duel set on; nothing else until it is fought.
      if (ds.player) {
        C.pduelWait = 0;
        C.bountyWait = 0;
        const qq = G.queue();
        const ok = ds.player.kind === 'bounty' ? (await maybeBounty(qq)) || (await maybeDuelPlayer(qq)) : await maybeDuelPlayer(qq);
        if (ok) {
          ds.phase = 'wait';
          ds.queuedAt = now();
          return true;
        }
      }
      const did = [ds.fightsDone ? ds.fightsDone + ' quest fight' + (ds.fightsDone > 1 ? 's' : '') : '', ds.npcDone ? ds.npcDone + ' saloon NPC duel' + (ds.npcDone > 1 ? 's' : '') : ''].filter(Boolean).join(', ');
      await endDuelSession(did ? 'Duel session done: ' + did + '. Back to work.' : 'Duel session: no one worth a duel right now. Back to work.');
      return false;
    }
    if (ds.phase === 'wait') {
      if (G.queue().some(isDuelTask) && now() - (ds.queuedAt || ds.at) < 2 * 3600000) {
        state.lastProgress = now();
        setPlanText('Duel queued (duel set on): nothing else until it is fought');
        return true;
      }
      await endDuelSession('Duel session done' + (ds.npcDone ? ' (' + ds.npcDone + ' saloon NPC duel' + (ds.npcDone > 1 ? 's' : '') + ' too)' : '') + '. Back in your normal clothes, back to work.');
      return false;
    }
    return false;
  }

  // v2.1.2: giver keys for far places, from tw-db.info (its giver pictures are named by the game's giver keys, e.g.
  // "grandpa" for Waupee's grandfather, seen live). Used when the minimap number is not a giver the game knows
  // (live: "trying to get unknown quest employer id").
  const PLACE_GIVERS = { 'little eagle': 'tiny_eagle', 'the sword master': 'tiny_eagle', 'old fort': 'tomato', 'corn field': 'corn', 'camp of the irkatchi': 'irkatchen', "chivington's farm": 'chivington', 'burham city': 'breagon', "waupee's grandfather": 'grandpa', "waupee's indian village": 'grandpa', 'thomas herson': 'thomas3', 'charlie siringo': 'siringo', 'george curry': 'curry' };
  const isUnknownEmployer = (r) => !!r && !!r.error && /unknown quest employer|quest employer id/i.test(errText(r));
  function placeGiver(name) {
    const n = strip(String(name || '')).toLowerCase().replace(/\s*\(.*$/, '').trim();
    return PLACE_GIVERS[n] || '';
  }
  // v2.1.0: the key to walk to a minimap quest location with: the giver's own key from its reply, else (v2.1.2) a
  // known giver for that place, else the number.
  function walkKey(key, name) {
    const li = state.locInfo && state.locInfo[key];
    if (li && li.ekey) return String(li.ekey);
    const g = placeGiver(name) || placeGiver(li && li.name);
    return String(g || key);
  }
  // v2.0.5: the doable job whose map spot is closest to a place (its shortest run), for walking there "via" a job.
  function spotNear(pt) {
    if (!C.jobs || !pt) return null;
    let best = null;
    for (const j of Object.values(C.jobs.byId)) {
      if (!j.doable || isBlacklisted(j.id) || !j.durs.length) continue;
      const sp = nearestSpot(j, pt);
      if (!sp || (best && sp.dist >= best.dist)) continue;
      const d = j.durs.slice().sort((a, b) => a.duration - b.duration)[0];
      if (!d || !(d.cost >= 0)) continue;
      best = { jobId: j.id, x: sp.x, y: sp.y, dist: sp.dist, secs: sp.secs, duration: d.duration, durKey: d.key, cost: d.cost };
    }
    return best;
  }
  // v2.0.5: the walk target types the game's own code queues walks with (other than towns, forts and quest givers),
  // read once per page from its code: tried when a walk to a quest location is dropped.
  function walkTypesFromCode() {
    if (C.walkTypes) return C.walkTypes;
    const out = [];
    try {
      for (const hit of findGameCode(/new TaskWalk\(/, 12)) {
        const re = /new TaskWalk\(([^()]{0,120})\)/g;
        let m;
        while ((m = re.exec(hit))) {
          const lit = m[1].match(/["']([a-z_]{3,20})["']/i);
          if (lit && !/^(town|fort|questgiver)$/i.test(lit[1]) && out.indexOf(lit[1]) < 0) out.push(lit[1]);
        }
      }
    } catch (e) {
      /* none known */
    }
    C.walkTypes = out;
    state.walkTypes = out;
    return out;
  }
  // v2.0.5: the game's replies to task requests (adding a walk, a job...): the last refusal, for the log.
  function watchTasks() {
    if (typeof Ajax === 'undefined' || !Ajax) return false;
    let n = 0;
    for (const name of ['remoteCall', 'remoteCallMode']) {
      const orig = Ajax[name];
      if (typeof orig !== 'function' || wrappedBy(orig, '__twafTk')) continue;
      const w = function (win, action, params, cb) {
        try {
          if (/^task/.test(String(win)) && typeof cb === 'function') {
            const args = Array.prototype.slice.call(arguments);
            args[3] = function (resp) {
              try {
                const r = resp && typeof resp === 'object' ? resp : null;
                const bad = r && (r.error || (r.msg && typeof r.msg === 'object' && r.msg.error));
                if (bad) C.taskErr = { at: now(), msg: strip(errText(r)).slice(0, 160) };
                else if (r && Array.isArray(r.errors) && r.errors.length) C.taskErr = { at: now(), msg: strip(String(r.errors[0])).slice(0, 160) };
              } catch (e) {
                /* never in the game's way */
              }
              return cb.apply(this, arguments);
            };
            return orig.apply(this, args);
          }
        } catch (e) {
          /* pass it on as it was */
        }
        return orig.apply(this, arguments);
      };
      w.__twafTk = true;
      w.__orig = orig;
      Ajax[name] = w;
      n++;
    }
    return n > 0;
  }
  // One trip action per check. Returns true when the trip took this check (no other work is planned then).
  async function tripStep(q) {
    const t = state.trip;
    if (!t) return false;
    if (t.phase === 'wait') {
      const home0 = G.homeTown();
      const oneWay = home0 ? wayTime(home0, t) : NaN;
      const fitsAway = farLeft() > 0 && (!isFinite(oneWay) || oneWay * 1000 <= farLeft() + 1800000);
      if (t.when === 'away' && !fitsAway) return false; // waits for away mode with enough time
      if (t.when === 'auto' && G.automation() && !fitsAway) return false; // the bonus still runs: normal work
      t.phase = t.bank && G.homeTown() ? 'home' : 'go';
      t.walks = 0;
      log('Trip to ' + t.name + ' starts now' + (t.when === 'now' ? '' : fitsAway ? ' (away mode)' : ' (the automation bonus has ended)') + (t.phase === 'home' ? ': home first, to bank everything.' : '.'), 'good');
    }
    const town = G.homeTown();
    // v2.0.0: near, not exactly on the spot (the walk ends next to the map icon); the walk this trip queued counts
    // while it is in the queue (its coordinates may not be the location's). Live, 1.9.8 queued a 9 min walk, did
    // not find it 6 s later and gave the trip up ("the walk did not get there twice").
    const same = (a, b) => nearPos(a, b);
    const walkTo = (pt) => q.some((x) => isWalkTask(x) && same(tPos(x), pt));
    const ourWalk = () => !!t.walkAt && now() - t.walkAt < ((Number(t.walkSecs) || 0) + 1800) * 1000 && q.some((x) => isWalkTask(x) || (!!t.walkQ && tQueueId(x) === t.walkQ));
    if (t.phase === 'home') {
      if (!town) t.phase = 'go';
      else if (G.inHomeTown() && !q.length) {
        await maybeDeposit(q, true);
        t.phase = 'go';
        t.walks = 0;
        return true;
      } else if (walkTo(town) || (G.inHomeTown() && q.length)) {
        setPlanText('Trip to ' + t.name + ': ' + (walkTo(town) ? 'walking home to bank first' : 'banking once the queue is done'));
        return true;
      } else if (q.length >= queueSlots()) {
        setPlanText('Trip to ' + t.name + ': the walk home comes once a slot is free');
        return true;
      } else {
        if (S().dryRun) {
          logOnce('dry', '[dry run] trip: would walk home to bank, then to ' + t.name);
          return true;
        }
        let ok = false;
        try {
          ok = await queueTask(new TaskWalk(town.id, 'town'));
        } catch (e) {
          ok = false;
        }
        if (ok) log('Trip to ' + t.name + ': walking home to bank first.');
        else {
          log('Trip: the game did not add the walk home; going straight to ' + t.name + '.', 'warn');
          t.phase = 'go';
        }
        return true;
      }
    }
    // phase 'go'
    if (same(G.position(), t) && !q.length) {
      log('Trip: arrived at ' + t.name + '.', 'good');
      const goal = t.goal && state.farGoals && state.farGoals[t.goal];
      if (goal) {
        goal.reachedAt = now();
        if (t.goal !== 'sword') goal.doneAt = now(); // the sword master stays open while a quest still names him
      }
      endTrip();
      const gk = t.ekey || walkKey(t.key, t.name); // v2.1.2: the giver's key, not the minimap number
      if (gk && now() - ((state.atGiverDone || {})[gk] || 0) > 20 * 60000) await atGiver({ key: gk, x: t.x, y: t.y, name: t.name });
      return true;
    }
    if (walkTo(t) || (t.viaTown && walkTo(t.viaTown)) || ourWalk()) {
      setPlanText('Trip: on the way to ' + t.name);
      return true;
    }
    if (t.viaTown && same(G.position(), t.viaTown) && !q.length) {
      log('Trip: in ' + t.viaTown.name + ', the nearest town to ' + t.name + '. The game would not walk straight there: walk the last bit yourself (it is ' + fmtDur(Math.round(wayTime(t.viaTown, t))) + ' away).', 'warn');
      endTrip();
      return true;
    }
    if (q.length >= queueSlots()) {
      setPlanText('Trip to ' + t.name + ': the walk comes once a slot is free');
      return true;
    }
    // v2.0.4: a duel close by first (a bounty, then a player), so a long trip duels along the way: where it starts and
    // at every stop before the next leg. Same rules, safety and daily limits as always.
    if (!S().dryRun && !noDuels() && (S().duelSession ? await duelStep(q) : (await maybeBounty(q)) || (await maybeDuelPlayer(q)))) {
      setPlanText('Trip to ' + t.name + ': a duel on the way first');
      return true;
    }
    // Jobs that lie on the way first (quest items, materials, XP; up to wayWorkMin minutes).
    const from = queueEndPos(q);
    const w = from && wayStop(q, from, { kind: 'goto', x: t.x, y: t.y, placeName: t.name, travel: wayTime(from, t) });
    if (w && G.energy() >= w.cost) {
      setPlanText(w.why);
      await addJob(w);
      return true;
    }
    if (S().dryRun) {
      logOnce('dry', '[dry run] trip: would walk to ' + t.name);
      return true;
    }
    // v2.0.5: the job next to the place (queued when the game dropped the walk) runs first; the walk follows it.
    if (t.viaJob && q.some((x) => tType(x) === 'job' && same(tPos(x), t.viaJob))) {
      setPlanText('Trip: on the way to ' + t.name + ' (via ' + t.viaJob.name + ')');
      return true;
    }
    // v2.0.5: the walk we queued left the queue without getting there: the game dropped it (live: 6 s after queueing,
    // twice, for the sword master and the Master Field Cook). What the game said, then the way round it: a job right
    // next to the place (jobs always walk), then the walk from there, then the walk types the game's own code uses.
    if ((t.walks || 0) >= 1 && t.walkAt) {
      const said = C.taskErr && C.taskErr.at >= t.walkAt - 2000 ? C.taskErr.msg : '';
      if (said) t.said = said;
      if (!t.viaJob) {
        const sp = spotNear(t);
        if (sp && isFinite(sp.secs) && sp.secs <= 20 * 60 && G.energy() >= sp.cost) {
          t.viaJob = { x: sp.x, y: sp.y, name: G.jobName(sp.jobId) };
          log('Trip to ' + t.name + ': the game dropped the walk' + (said ? ' ("' + said + '")' : '') + '. Going via ' + t.viaJob.name + ', the job next to it (' + fmtDur(Math.round(sp.secs)) + ' from it), then the last bit.', 'warn');
          const ok = await addJob({ kind: 'job', jobId: sp.jobId, x: sp.x, y: sp.y, duration: sp.duration, durKey: sp.durKey, cost: sp.cost, why: G.jobName(sp.jobId) + ' ' + fmtDur(sp.duration) + ' (next to ' + t.name + ')' });
          if (ok === true) return true;
        }
      }
    }
    if ((t.walks || 0) >= 2) {
      // Walk types the game's own code uses (learned from its code), once each, before giving up.
      const alt = walkTypesFromCode().filter((w) => (t.altTried || []).indexOf(w) < 0);
      if (alt.length) {
        t.altTried = (t.altTried || []).concat([alt[0]]);
        let ok2 = false;
        try {
          ok2 = await queueTask(new TaskWalk(t.ekey || walkKey(t.key, t.name), alt[0], t.x, t.y));
        } catch (e) {
          ok2 = false;
        }
        if (ok2) {
          t.walkAt = now();
          t.walkQ = tQueueId(G.queue().slice(-1)[0]);
          log('Trip to ' + t.name + ': trying the walk the way the game\'s own "' + alt[0] + '" walk does it.');
          return true;
        }
      }
      const here = G.position();
      const left = here ? wayTime(here, t) : NaN;
      log('Trip to ' + t.name + ': the game would not walk there' + (t.said ? ' (it said: "' + t.said + '")' : '') + (isFinite(left) ? '; you are ' + fmtDur(Math.round(left)) + ' from it' : '') + '. Walk the last bit yourself (minimap → the quest location → walk); on arrival the bot turns in and accepts there.', 'warn');
      G.message('TW AutoFarm: walk to ' + t.name + ' yourself, the game would not let the bot walk there.', 'hint');
      endTrip();
      return true;
    }
    t.walks = (t.walks || 0) + 1;
    let ok = false;
    try {
      // v2.1.0: the giver's own key (the minimap number was refused); the number only when no key is known
      const wk = t.ekey || walkKey(t.key, t.name);
      if (wk !== String(t.key)) t.ekey = wk;
      ok = await queueTask(new TaskWalk(wk, 'questgiver', t.x, t.y));
    } catch (e) {
      ok = false;
    }
    if (ok) {
      state.wayTrip = null;
      const qq = G.queue();
      const added = qq[qq.length - 1];
      t.walkAt = now();
      t.walkSecs = wayTime(queueEndPos(qq.slice(0, -1)) || G.position() || t, t);
      t.walkQ = added ? tQueueId(added) : 0;
      t.walkSig = added ? taskSig(added) : '';
      log('Trip: walking to ' + t.name + ' (' + fmtDur(Math.round(t.walkSecs)) + ').');
      return true;
    }
    // The game would not walk to that spot: the nearest town instead.
    const nt = nearestTown(t);
    if (nt && typeof TaskWalk !== 'undefined') {
      try {
        ok = await queueTask(new TaskWalk(nt.id, 'town'));
      } catch (e) {
        ok = false;
      }
      if (ok) {
        t.viaTown = { x: nt.x, y: nt.y, name: nt.name };
        log('Trip: the game would not walk straight to ' + t.name + '; walking to ' + nt.name + ', the nearest town, instead.', 'warn');
        return true;
      }
    }
    log('Trip to ' + t.name + ': the game would not add the walk. Walk there yourself.', 'warn');
    endTrip();
    return true;
  }

  // ---------------------------------------------------------------- v2.0.0: quest fights
  // Quest steps "Defeat Henchman" / "Lose against Billy the blind eagle": the NPC is looked up in the saloon's duel
  // list and fought (in the duel set; for a loss in your normal clothes), at most one every 10 minutes, with HP high
  // enough. A fight that went the wrong way waits 2 hours. Never on a character that doesn't duel.
  const questFightsOn = () => !noDuels() && !!S().questFights && !S().dryRun;
  function fightTargets() {
    const out = [];
    for (const quest of (C.quests && C.quests.list) || []) {
      if (state.excludedQuests && state.excludedQuests[quest.id]) continue;
      for (const r of quest.reqs || []) {
        if (r.solved) continue;
        const m = String(r.info || '').match(/^(defeat|lose against)\s+(.+?)\.?$/i);
        if (m) out.push({ quest, name: strip(m[2]), lose: /^lose/i.test(m[1]), key: quest.id + ':' + strip(m[2]).toLowerCase() });
      }
    }
    return out;
  }
  async function questFights(opt) {
    opt = opt || {};
    const s = S();
    if (!questFightsOn() || (!opt.session && !opt.check && now() < (C.fightWait || 0))) return false;
    // v2.1.0: fights to win go in a duel session (queue empty, duel set on); a loss the quest wants goes as before
    // (your normal clothes). With sessions off, both go here as before.
    const inSess = !!S().duelSession;
    const targets = fightTargets().filter((t) => (opt.session || opt.check ? !t.lose : !inSess || t.lose));
    if (!targets.length) return false;
    if (!opt.session && !opt.check) C.fightWait = now() + 10 * 60000;
    if (C.fightNeedTown && !inTown()) return false;
    const minHp = Math.max(50, Number(s.duelMinHpPct) || 80);
    if (pct(G.health(), G.maxHealth()) < minHp) {
      if (!(await useBar('hp', Math.ceil((minHp / 100) * G.maxHealth()), 'HP for a quest fight')) || pct(G.health(), G.maxHealth()) < minHp) return false;
    }
    let data;
    try {
      data = await ajax('call', 'duel', 'get_data', {});
    } catch (e) {
      data = { error: true, msg: e.message };
    }
    if (!data || data.error) {
      C.fightWait = now() + 3600000;
      logOnce('fighterr' + utcDay(), 'Quest fights: could not read the duel list (' + errText(data) + ').', 'warn');
      return false;
    }
    const list = (data.npcs && data.npcs.npcs) || [];
    const delayS = Number(data.npcs && data.npcs.arrival_delay) || 0;
    C.fightList = { at: now(), names: list.map((n) => strip(n.npc_name || '')).slice(0, 25) };
    if (!state.fightPause || typeof state.fightPause !== 'object') state.fightPause = {};
    for (const t of targets) {
      if (now() < (state.fightPause[t.key] || 0)) continue;
      const want = t.name.toLowerCase().replace(/^the\s+/, '');
      const npc = list.find((n) => {
        const nm = strip(n.npc_name || '').toLowerCase();
        return !!nm && (nm === want || nm.indexOf(want) >= 0 || want.indexOf(nm) >= 0);
      });
      if (!npc) {
        logOnce('fightnone' + t.key + utcDay(), 'Quest "' + t.quest.title + '": ' + t.name + " isn't in the saloon's duel list " + (inTown() ? 'here' : '(not in a town right now)') + ': looked again every 10 minutes.', 'warn');
        continue;
      }
      if (delayS - (Number(npc.arrival_delta) || 0) > 0) continue; // not there yet
      if (opt.check) return true; // v2.1.0: a duel session asks whether one can be fought
      const dressed = !opt.session && !t.lose && (await wearSet('duel')) > 0;
      let r;
      try {
        r = await ajax('call', 'duel', 'duel_npc', { duelnpc_id: Number(npc.duelnpc_id) });
      } catch (e) {
        r = { error: true, msg: e.message };
      }
      const undress = async () => {
        if (!dressed) return;
        state.dressed = true;
        state.dressedJob = 0;
        await dressDefault();
      };
      if (!r || r.error) {
        const why = errText(r);
        if (/town|city|stadt|saloon/i.test(why)) C.fightNeedTown = true;
        state.fightPause[t.key] = now() + 3600000;
        log('Quest fight against ' + t.name + ': ' + why + (C.fightNeedTown ? ' (quest fights wait until you stand in a town)' : '') + '.', 'warn');
        await undress();
        return false;
      }
      try {
        if (r.health != null && typeof Character.setHealth === 'function') Character.setHealth(Number(r.health));
        if (r.energy != null && typeof Character.setEnergy === 'function') Character.setEnergy(Number(r.energy));
      } catch (e) {
        /* the top bar catches up */
      }
      await undress();
      const lost = !!r.attacker_died || /\blost\b|verloren|you were defeated|have been defeated/i.test(strip(r.data && r.data.duelResult));
      const ok = t.lose ? lost : !lost;
      state.fightPause[t.key] = now() + (ok ? 30 * 60000 : 2 * 3600000); // done: not again before the quest log shows it
      log('Quest fight for "' + t.quest.title + '": ' + (lost ? 'lost against ' : 'beat ') + t.name + (ok ? (t.lose ? ' (the quest wanted a loss).' : '.') : t.lose ? ': the quest wants a loss, trying again in 2 hours.' : ': trying again in 2 hours.'), ok ? 'good' : 'warn');
      noteExtra('fights', (lost ? 'Lost to ' : 'Beat ') + t.name + ' ("' + t.quest.title + '")');
      if (ok && C.quests) C.quests.at = 0;
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- NPC duels (experimental, off by default)
  // In a town, with HP to spare: fight one saloon NPC at most every 2 minutes, the lowest level that is ready, in
  // the duel set. A lost duel stops them for 6 hours. Never players.
  async function maybeDuelNpc(opt) {
    opt = opt || {};
    const s = S();
    if (noDuels()) return false;
    // v1.9.2: the daily order "3 NPC duels" (a bond): with NPC duels off, still 3 a day (same safety checks).
    const forDaily = !s.duelNpc && s.dailyTasks;
    if ((!s.duelNpc && !forDaily) || s.duelRisk === 'off' || s.dryRun || !inTown()) return false;
    const d = state.duels && typeof state.duels === 'object' ? state.duels : (state.duels = { day: '', n: 0, pauseUntil: 0 });
    const today = localDate(new Date());
    if (d.day !== today) {
      d.day = today;
      d.n = 0;
    }
    if (d.n >= (forDaily ? 3 : Number(s.duelNpcPerDay) || 0) || now() < (d.pauseUntil || 0) || (!opt.session && now() < (C.duelWait || 0))) return false;
    if (pct(G.health(), G.maxHealth()) < (Number(s.duelMinHpPct) || 0)) return false;
    // v2.0.9: the first duelNpcMin a day only need the win chance; after them the energy share (v2.0.7) counts too
    const underMin = d.n < Math.max(0, Number(s.duelNpcMin) || 0);
    if (!forDaily && !underMin && !duelEnergyOk('npc')) return false; // v2.0.7 (the 3 daily-order duels don't count)
    if (!opt.check) C.duelWait = now() + 2 * 60000;
    let data;
    try {
      data = await ajax('call', 'duel', 'get_data', {});
    } catch (e) {
      data = { error: true, msg: e.message };
    }
    if (data.error) {
      C.duelWait = now() + 3600000;
      logOnce('duelerr', 'NPC duels: ' + errText(data), 'warn');
      return false;
    }
    const list = (data.npcs && data.npcs.npcs) || [];
    const delay = Number(data.npcs && data.npcs.arrival_delay) || 0;
    const maxLv = G.level() + (Number(s.duelLevelOver) || 0);
    const ready = list.filter((n) => delay - (Number(n.arrival_delta) || 0) <= 0 && (Number(n.npc_level) || 0) <= maxLv).sort((a, b) => (Number(a.npc_level) || 0) - (Number(b.npc_level) || 0));
    if (!ready.length) return false;
    // Risk vs reward (Level up tab): the NPC whose duel pays the most XP per energy among those worth it.
    const judged = ready.map((n) => ({ n, j: judgeDuel('npc', G.level() - (Number(n.npc_level) || 0)) }));
    C.npcScan = { at: now(), list: judged.slice(0, 8).map((x) => ({ name: strip(x.n.npc_name || '?'), lv: Number(x.n.npc_level) || 0, j: x.j })) };
    const best = judged.filter((x) => x.j.ok || ((underMin || forDaily) && x.j.p >= riskOf().pMin)).sort((p, q) => q.j.perE - p.j.perE)[0];
    if (!best) return false;
    if (opt.check) return true; // v2.0.9: a duel session asks whether one is worth it (no fight now)
    const npc = best.n;
    const e0 = G.energy();
    const xp0 = G.xp();
    const dressedDuel = opt.session ? false : (await wearSet('duel')) > 0; // v2.0.9: a session has the set on already
    let r;
    try {
      r = await ajax('call', 'duel', 'duel_npc', { duelnpc_id: Number(npc.duelnpc_id) });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (r.error) {
      C.duelWait = now() + 30 * 60000;
      log('NPC duel against ' + strip(npc.npc_name) + ': ' + errText(r), 'warn');
      return false;
    }
    d.n++;
    try {
      if (r.health != null && typeof Character.setHealth === 'function') Character.setHealth(Number(r.health));
      if (r.energy != null && typeof Character.setEnergy === 'function') Character.setEnergy(Number(r.energy));
    } catch (e) {
      /* the top bar catches up on the next reload */
    }
    const lost = !!r.attacker_died || /lost|verloren|defeat/i.test(strip(r.data && r.data.duelResult));
    const rep = R();
    if (!rep.duels) rep.duels = { won: 0, lost: 0, xp: 0 };
    rep.duels[lost ? 'lost' : 'won']++;
    // v1.9.4: live, "experience" was your total XP (a level 30 "won, +32339 XP"): the gain is the difference.
    let xp = Number(r.experience) || 0;
    if (xp0 != null && xp >= xp0) xp -= xp0;
    if (!(xp > 0 && xp <= duelXpMax())) xp = 0;
    try {
      if (xp0 != null && xp > 0 && typeof Character.setExperience === 'function') Character.setExperience(xp0 + xp);
    } catch (e) {
      /* the top bar catches up on the next reload */
    }
    rep.duels.xp += xp;
    noteDuel({ kind: 'npc', name: strip(npc.npc_name || '?'), delta: G.level() - (Number(npc.npc_level) || 0), opp: Number(npc.npc_level) || 0, won: !lost, xp: lost ? 0 : xp, energy: r.energy != null ? Math.max(0, e0 - Number(r.energy)) : 0, p: best.j.p, daily: forDaily || undefined });
    const pauseH = lost ? duelLossPause('npc') : 0;
    if (dressedDuel) {
      state.dressed = true;
      state.dressedJob = 0;
      await dressDefault();
    }
    log('NPC duel against ' + strip(npc.npc_name) + ' (level ' + npc.npc_level + '): ' + (lost ? 'lost, no NPC duels for ' + pauseH + ' hours' : 'won') + (xp ? ', +' + xp + ' XP' : '') + '.', lost ? 'warn' : 'good');
    return true;
  }


  // ---------------------------------------------------------------- v1.8: level-up mode, duel odds, items, trades
  // Duel risk levels: the least win chance a duel needs, how its XP per energy must compare with the best job's,
  // how hard a loss counts (in won-duel XP), how long after a loss duels wait, and the daily caps it sets.
  const RISK = {
    off: { label: 'Off', pMin: 2, ratio: 99, lossW: 9, pauseH: 24, pd: 0, nd: 0 },
    safe: { label: 'Safe', pMin: 0.8, ratio: 1.3, lossW: 2, pauseH: 12, pd: 3, nd: 5 },
    balanced: { label: 'Balanced', pMin: 0.65, ratio: 1.0, lossW: 1, pauseH: 6, pd: 3, nd: 10 }, // v2.0.9: 3 player duels a day (you)
    bold: { label: 'Bold', pMin: 0.5, ratio: 0.7, lossW: 0.5, pauseH: 2, pd: 10, nd: 20 },
    hunt: { label: 'Hunt', pMin: 0.7, ratio: 0, lossW: 1, pauseH: 1, pd: 30, nd: 20 },
  };
  const riskKey = () => (RISK[S().duelRisk] ? S().duelRisk : 'balanced');
  // Hunt: every player close by whose win chance is high enough (your %), whatever the best job pays.
  const huntPct = () => Math.max(50, Math.min(99, Number(S().duelHuntPct) || 70));
  const riskOf = () => (riskKey() === 'hunt' ? Object.assign({}, RISK.hunt, { pMin: huntPct() / 100 }) : RISK[riskKey()]);
  const duelWalkSecs = () => Math.round((riskKey() === 'hunt' ? Number(S().duelHuntWalkMin) || 3 : Number(S().duelMaxWalkMin) || 10) * 60);
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));
  function duelHist() {
    if (!Array.isArray(state.duelHist)) state.duelHist = [];
    return state.duelHist;
  }
  function noteDuel(e) {
    const h = duelHist();
    h.push(Object.assign({ at: now() }, e));
    if (h.length > 80) h.splice(0, h.length - 80);
  }
  // ---- v2.0.7: the day's energy between duels and everything else (you: "balance out health and energy"). Max energy
  // is 100 whatever your skills, so what balances it is how it is spent: duels (players, bounties, saloon NPCs) may
  // use at most duelEnergyPct % of the energy spent today (jobs, construction, duels). Quest fights and the 3
  // daily-order NPC duels don't count. Energy for jobs is counted as they finish (yours too), duels as they end.
  function duelEnergyToday() {
    const t = today();
    let e = 0;
    for (const d of duelHist()) {
      if (!d.at || d.daily || localDate(new Date(d.at)) !== t) continue;
      e += Number(d.energy) > 0 ? Number(d.energy) : duelPayoff(d.kind === 'npc' ? 'npc' : 'player').energy;
    }
    return Math.round(e);
  }
  const workEnergyToday = () => Number(dayCount('ework').n) || 0;
  function duelEnergyOk(kind) {
    const cap = Math.max(0, Math.min(100, Number(S().duelEnergyPct) || 0));
    if (!cap || cap >= 100) return true;
    const duels = duelEnergyToday();
    const work = workEnergyToday();
    const next = Math.max(1, Math.round(duelPayoff(kind).energy));
    // Against at least one full energy bar: early in the day duels may use their share of it before any job ran.
    const base = Math.max(duels + work + next, G.maxEnergy() || 100);
    if ((duels + next) * 100 <= cap * base) return true;
    logOnce('duelbudget', 'Duels wait: they used ' + duels + ' of the ' + (duels + work) + ' energy spent today, and the next one (~' + next + ') would pass the ' + cap + ' % for duels (Duels tab). Jobs and quests get the energy first; duels go on as they catch up.');
    return false;
  }
  // Win chance: a guess from the level gap (duel level for players, level for saloon NPCs), the opponent's class and
  // your HP, mixed with what really happened in your duels at about the same gap (3 duels weigh as much as the guess).
  function duelOdds(kind, delta, extra) {
    extra = extra || {};
    let z = kind === 'npc' ? 0.35 * delta + 0.5 : 0.45 * delta - 0.2;
    const cls = String(extra.cls || '').toLowerCase();
    if (/duel/.test(cls)) z -= 0.5;
    else if (/soldier/.test(cls)) z -= 0.2;
    else if (/work|advent/.test(cls)) z += 0.2;
    const hp = pct(G.health(), G.maxHealth());
    if (hp < 100) z -= ((100 - hp) / 100) * 1.5;
    if (extra.buff) z += 0.4;
    if (extra.rec) z += 0.5 * Math.min(2, extra.rec.won) - 0.8 * Math.min(2, extra.rec.lost); // v1.9.6: this very opponent
    const p0 = sigmoid(z);
    const near = duelHist().filter((d) => d.kind === kind && d.won != null && Math.abs((Number(d.delta) || 0) - delta) <= 2);
    const wins = near.filter((d) => d.won).length;
    return { p: (wins + p0 * 3) / (near.length + 3), p0, n: near.length, wins };
  }
  // What a won duel pays and what a duel costs in energy: your last 20 duels, else a guess.
  // The most XP one duel can believably give (larger numbers were the total XP, not the gain).
  const duelXpMax = () => Math.max(2000, 100 * G.level());
  function duelPayoff(kind) {
    const won = duelHist().filter((d) => d.kind === kind && d.won && d.xp > 0 && d.xp <= duelXpMax()).slice(-20);
    const xp = won.length ? won.reduce((a, d) => a + d.xp, 0) / won.length : Math.max(10, 2 * G.level());
    const en = duelHist().filter((d) => d.kind === kind && d.energy > 0).slice(-20);
    const energy = en.length ? en.reduce((a, d) => a + d.energy, 0) / en.length : 12;
    // v1.9.6: the money: what a won duel brought, what a lost one cost (players only; NPC duels pay no cash).
    const wonCash = duelHist().filter((d) => d.kind === kind && d.won && Number(d.cash) > 0).slice(-20);
    const lostCash = duelHist().filter((d) => d.kind === kind && d.won === false && Number(d.cash) < 0).slice(-20);
    const cash = wonCash.length ? wonCash.reduce((a, d) => a + Number(d.cash), 0) / wonCash.length : 0;
    const cashLoss = lostCash.length ? -lostCash.reduce((a, d) => a + Number(d.cash), 0) / lostCash.length : 0;
    return { xp, energy, learned: won.length, cash, cashLoss };
  }
  // v1.9.6: what you know about one opponent: duels you won / lost against them, and the last loss.
  function oppRecord(name) {
    const n = String(name || '').toLowerCase();
    const h = duelHist().filter((d) => d.kind === 'player' && String(d.name || '').toLowerCase() === n && d.won != null);
    const lost = h.filter((d) => !d.won);
    return { won: h.length - lost.length, lost: lost.length, lastLoss: lost.length ? lost[lost.length - 1].at : 0 };
  }
  // v1.9.6: a bounty on a player, when the opponent list carries one (the field name is not confirmed live).
  function oppBounty(p) {
    for (const k of ['bounty', 'bounty_money', 'bountyMoney', 'reward', 'wanted', 'wanted_money', 'headmoney', 'price']) {
      const v = Number(p && p[k]);
      if (v > 0) return v;
    }
    return 0;
  }
  // The best job's XP per energy near you: what a duel has to beat.
  function bestJobXpPE() {
    if (C.bestXpPE && now() - C.bestXpPE.at < 10 * 60000) return C.bestXpPE.v;
    let v = 0;
    try {
      const top = C.jobs ? topJobs(queueEndPos(G.queue()) || G.position(), 'xp', 1) : [];
      v = top.length ? Number(top[0].xp) || 0 : 0;
    } catch (e) {
      v = 0;
    }
    C.bestXpPE = { at: now(), v };
    return v;
  }
  // Risk vs reward for one duel: expected XP (a win pays, a loss counts against it by the risk level) per energy,
  // against the best job. The first few duels of a kind may run on good odds alone, to learn what they pay.
  function judgeDuel(kind, delta, extra) {
    const r = riskOf();
    extra = extra || {};
    const o = duelOdds(kind, delta, extra);
    const pay = duelPayoff(kind);
    // v1.9.6: money counts too (won cash and any bounty, at "duelCashXp" XP per $), and so does the cash a loss takes.
    const w = Math.max(0, Number(S().duelCashXp) || 0);
    const bounty = Math.max(0, Number(extra.bounty) || 0);
    const ev = o.p * (pay.xp + (pay.cash + bounty) * w) - (1 - o.p) * (pay.xp * r.lossW + pay.cashLoss * w);
    const perE = ev / Math.max(1, pay.energy);
    const job = bestJobXpPE();
    const bar = job * r.ratio;
    let ok = o.p >= r.pMin && perE > 0 && perE >= bar;
    let why = ok ? 'worth it' : o.p < r.pMin ? 'odds ' + Math.round(o.p * 100) + '% (needs ' + Math.round(r.pMin * 100) + '%)' : 'pays ' + perE.toFixed(1) + ' XP/energy, the best job ' + job.toFixed(1);
    if (!ok && pay.learned < 3 && o.p >= Math.max(r.pMin, 0.75)) {
      ok = true;
      why = 'trial (learning what duels pay)';
    }
    return { ok, p: o.p, n: o.n, xp: pay.xp, energy: pay.energy, perE, bar, why, cash: pay.cash, bounty };
  }
  function duelLossPause(kind, name) {
    const r = riskOf();
    const until = now() + r.pauseH * 3600000;
    if (kind === 'npc') {
      if (!state.duels || typeof state.duels !== 'object') state.duels = { day: '', n: 0, pauseUntil: 0 };
      state.duels.pauseUntil = until;
    } else state.pduelPause = until;
    return r.pauseH;
  }

  // ---- items: amounts read from the item text ("+20 energy", "restores 30% health")
  function itemText(it) {
    return strip([].concat((it && it.usebonus) || [], (it && it.description) || '').join(' '));
  }
  function itemAmount(it, word, max) {
    const t = itemText(it);
    const re1 = new RegExp('(\\d+)\\s*(%)?\\s*(?:of\\s+)?(?:your\\s+|the\\s+)?' + word, 'i');
    const re2 = new RegExp(word + '\\D{0,20}?(\\d+)\\s*(%)?', 'i');
    const m = t.match(re1) || t.match(re2);
    if (!m) return 0;
    const n = Number(m[1]) || 0;
    return m[2] ? Math.round((n / 100) * (Number(max) || 0)) : n;
  }
  const energyAmt = (it) => itemAmount(it, 'energy', G.maxEnergy());
  const hpAmt = (it) => itemAmount(it, '(?:health|hit ?points|hp)', G.maxHealth());
  const DUEL_WORDS = /\baim|shooting|dodg|tactic|reflex|tough|punch|appearance|vigou?r|\bduel/i;
  function duelBuffOf(it) {
    if (!it || it.usetype !== 'use' || keepItem(it)) return false;
    if (/fort|battle|nugget|lottery|ticket/i.test(strip(it.name))) return false;
    const t = itemText(it);
    return DUEL_WORDS.test(t) && !/energy|experience|\bxp\b|fort/i.test(t);
  }
  function duelBuffItems() {
    const never = state.neverUse || {};
    return G.bagItems().filter((x) => duelBuffOf(x.item) && !never[baseId(x.itemId)]);
  }
  function setBar(kind, v) {
    try {
      if (kind === 'energy' && typeof Character.setEnergy === 'function') Character.setEnergy(Math.min(G.maxEnergy(), v));
      if (kind === 'hp' && typeof Character.setHealth === 'function') Character.setHealth(Math.min(G.maxHealth(), v));
    } catch (e) {
      /* the top bar catches up on the next reload */
    }
  }
  // Use the smallest item of a kind that covers the gap (else the biggest). Only items whose amount is known, so the
  // bot knows the bar went up and never eats a second one for nothing.
  async function useBar(kind, need, why) {
    const s = S();
    if (!s.useItems || s.dryRun || now() < (C['bar' + kind] || 0)) return false;
    const amt = kind === 'energy' ? energyAmt : hpAmt;
    const cur = kind === 'energy' ? G.energy() : G.health();
    const gap = Math.max(1, need - cur);
    const items = usableHelpers().filter((o) => o.kind === kind).map((o) => ({ o, n: amt(o.x.item) })).filter((i) => i.n > 0);
    if (!items.length) return false;
    const fits = items.filter((i) => i.n >= gap).sort((a, b) => a.n - b.n);
    const pick = fits[0] || items.sort((a, b) => b.n - a.n)[0];
    const nm = G.itemName(pick.o.x.itemId);
    C['bar' + kind] = now() + 3 * 60000;
    const r = await useItem(pick.o.x.itemId);
    if (r.error) {
      C['bar' + kind] = now() + 3600000;
      logOnce('baruse' + baseId(pick.o.x.itemId), 'Could not use ' + nm + ': ' + r.error, 'warn');
      return false;
    }
    const m = r.msg || {};
    const v = Number(kind === 'energy' ? m.energy : m.health);
    setBar(kind, isFinite(v) && v > 0 ? v : cur + pick.n);
    log(why + ': used ' + nm + ' (+' + pick.n + (kind === 'energy' ? ' energy' : ' HP') + ').', 'good');
    noteExtra('items', 'Used ' + nm);
    return true;
  }
  // Out of energy for the next job: an energy item instead of a sleep (Level up tab: "energy items first").
  async function energyItemFor(need) {
    if (!S().energyFirst) return false;
    return useBar('energy', need, 'Out of energy');
  }
  async function useDuelBuff(name) {
    const x = duelBuffItems()[0];
    if (!x) return false;
    const r = await useItem(x.itemId);
    if (r.error) {
      logOnce('bufferr' + baseId(x.itemId), 'Could not use ' + G.itemName(x.itemId) + ': ' + r.error, 'warn');
      return false;
    }
    state.lastDuelBuff = now();
    log('Duel buff for the duel against ' + name + ': used ' + G.itemName(x.itemId) + '.', 'good');
    noteExtra('items', 'Used ' + G.itemName(x.itemId) + ' (duel)');
    return true;
  }
  const buffReady = () => S().duelBuffs !== 'never' && now() - (state.lastDuelBuff || 0) > 3 * 3600000 && duelBuffItems().length > 0;

  // ---- XP pace: a sample every 15 minutes (7 days kept)
  function sampleXp() {
    const xp = G.xp();
    if (xp == null) return;
    if (!Array.isArray(state.xpLog)) state.xpLog = [];
    const l = state.xpLog;
    const last = l[l.length - 1];
    if (last && now() - last.t < 15 * 60000 && xp >= last.xp) return;
    l.push({ t: now(), xp, lv: G.level() });
    while (l.length && now() - l[0].t > 7 * 86400000) l.shift();
  }
  // XP an hour over the last `hours` (0 when there is not enough data).
  function xpRate(hours) {
    const l = state.xpLog || [];
    const xp = G.xp();
    if (xp == null || !l.length) return 0;
    const from = now() - hours * 3600000;
    const s0 = l.find((x) => x.t >= from - 15 * 60000) || l[0];
    const h = (now() - s0.t) / 3600000;
    return h >= Math.min(0.5, hours / 2) && xp >= s0.xp ? (xp - s0.xp) / h : 0;
  }
  function levelAt(xp) {
    let lv = Math.max(1, G.level());
    while (levelStart(lv + 1) <= xp && lv < 250) lv++;
    return lv;
  }

  // ---- level-up mode: one switch for "leave it alone and come back to level-ups"
  const LEVELUP_KEYS = ['farmMode', 'useItems', 'energyFirst', 'autoEquip', 'travelGear', 'gearNormal', 'duelNpc', 'duelPlayers', 'duelLevelMargin', 'duelPlayersPerDay', 'duelNpcPerDay', 'farmTurnIns', 'duelRisk'];
  const levelUpOn = () => !!(state.levelUp && state.levelUp.on);
  function setDuelRisk(rk) {
    const s = S();
    const r = RISK[rk] || RISK.balanced;
    s.duelRisk = RISK[rk] ? rk : 'balanced';
    const on = s.duelRisk !== 'off';
    s.duelPlayers = on;
    s.duelNpc = on;
    if (on) {
      s.duelPlayersPerDay = r.pd;
      s.duelNpcPerDay = r.nd;
      s.duelLevelMargin = 0; // the odds decide
      s.gearNormal = 'duel'; // challenged while idle or asleep: you stand in your duel set
    } else {
      const prev = levelUpOn() && state.levelUp.prev ? state.levelUp.prev.gearNormal : '';
      if (s.gearNormal === 'duel') s.gearNormal = prev && prev !== 'duel' ? prev : 'saved';
    }
    C.sets = null;
    C.pduelWait = 0;
    C.duelWait = 0;
  }
  function startLevelUp(hours, risk) {
    const s = S();
    if (!levelUpOn()) {
      const prev = {};
      for (const k of LEVELUP_KEYS) prev[k] = s[k];
      state.levelUp = { on: true, since: now(), lv0: G.level(), xp0: G.xp(), prev, prevUntil: state.farmUntil || 0 };
    }
    const lu = state.levelUp;
    lu.until = hours > 0 ? now() + hours * 3600000 : 0;
    s.farmMode = 'xp';
    state.farmUntil = lu.until;
    s.useItems = true;
    s.energyFirst = true;
    s.farmTurnIns = true;
    if (!state.defaultWear) state.defaultWear = G.wearNow();
    s.autoEquip = true;
    s.travelGear = true;
    setDuelRisk(risk || (s.duelRisk && s.duelRisk !== 'off' && RISK[s.duelRisk] ? s.duelRisk : 'balanced'));
    C.planWait = 0;
    UI.plan = null;
    log('Level up mode on' + (lu.until ? ' until ' + fmtWhen(lu.until) : ' until you stop it') + ': XP jobs, best clothes per job, energy items before sleeping, ' + (noDuels() ? 'no duels (this character doesn\'t duel)' : 'duels ' + RISK[riskKey()].label.toLowerCase()) + '. The jobs already queued finish first.', 'good');
    save();
  }
  function stopLevelUp(why) {
    const lu = state.levelUp;
    if (!lu || !lu.on) return;
    const s = S();
    const prev = lu.prev || {};
    for (const k of LEVELUP_KEYS) if (k in prev) s[k] = prev[k];
    state.farmUntil = lu.prevUntil && lu.prevUntil > now() ? lu.prevUntil : 0;
    const gained = G.level() - (lu.lv0 || G.level());
    const xp = G.xp() != null && lu.xp0 != null ? G.xp() - lu.xp0 : null;
    state.levelUp = { on: false, last: { since: lu.since, end: now(), lv0: lu.lv0, lv1: G.level(), xp } };
    C.sets = null;
    C.planWait = 0;
    UI.plan = null;
    log('Level up mode off (' + why + '): ' + (xp != null ? '+' + num(xp) + ' XP, ' : '') + (gained > 0 ? '+' + gained + ' level' + (gained > 1 ? 's' : '') : 'no new level') + ' since ' + fmtWhen(lu.since) + '. Your own settings are back.', 'good');
    save();
  }
  function levelUpTick() {
    const lu = state.levelUp;
    if (lu && lu.on && lu.until && now() >= lu.until) stopLevelUp('time is over');
  }

  // ---- your buy orders at the home market (the helper character fills them), read at most every 15 minutes
  async function readOwnOffers(force) {
    const h = G.homeTown();
    if (!h) return null;
    if (!force && C.offers && now() - C.offers.at < 15 * 60000) return C.offers;
    if (C.offersBusy) return C.offers || null;
    C.offersBusy = true;
    let r;
    try {
      r = await ajax('call', 'building_market', 'get_own_buy_offers', { town_id: h.id });
    } catch (e) {
      r = { error: true, msg: e.message };
    } finally {
      C.offersBusy = false;
    }
    if (!r || r.error) {
      C.offers = { at: now(), error: errText(r), list: [] };
      return C.offers;
    }
    const list = [];
    const seen = new Set();
    const walk = (o, d) => {
      if (!o || typeof o !== 'object' || d > 6) return;
      if (o.item_id != null && (o.market_offer_id != null || o.max_price != null)) {
        const id = Number(o.market_offer_id) || list.length + 1;
        if (seen.has(id)) return;
        seen.add(id);
        list.push({ id, base: baseId(o.item_id), count: Number(o.item_count) || 1, price: Number(o.max_price) || 0, ends: Number(o.auction_ends_in) || 0, town: Number(o.market_town_id) || 0, done: !!o.fetched_item && o.fetched_item !== '0' });
        return;
      }
      for (const k of Object.keys(o)) walk(o[k], d + 1);
    };
    walk(r.msg != null ? r.msg : r, 0);
    C.offers = { at: now(), list };
    return C.offers;
  }
  // One line per thing you asked the helper for: arrived, order up, waiting to be posted, or gone.
  function tradeRows() {
    const rows = [];
    const days = Math.max(1, Number(S().helperDays) || 3);
    const offers = C.offers && C.offers.list ? C.offers.list : null;
    const posted = state.helperPosted || {};
    const wishes = helperWishes();
    const bases = new Set(Object.keys(wishes).map(Number).concat(Object.keys(posted).map(Number)));
    for (const b of bases) {
      const w = wishes[b];
      const p = posted[b];
      const have = G.bagCount(b);
      const off = offers ? offers.filter((o) => o.base === b) : [];
      const name = (w && w.name) || (p && p.name) || G.itemName(b);
      let st;
      let cls = 'muted';
      if (w && have >= Number(w.count || 1)) {
        st = 'arrived ✓';
        cls = 'ok';
      } else if (!w && p && have > (p.had || 0)) {
        st = 'arrived ✓';
        cls = 'ok';
      } else if (off.length) {
        const o = off[0];
        st = 'order up' + (o.price ? ' ($' + num(o.price) + ')' : '') + (o.ends ? ', ends in ' + fmtSpan(o.ends * 1000) : '');
        cls = '';
      } else if (p && now() - p.at < days * 86400000) {
        st = 'posted ' + fmtWhen(p.at) + (offers ? ' · not in your order list: filled (pick up at the market) or gone' : '');
        cls = '';
      } else if (w) {
        st = 'waiting: the order goes up when you are in ' + ((G.homeTown() && G.homeTown().name) || 'the home town');
      } else continue;
      rows.push({ base: b, name, st, cls, gear: !!(w && w.gear) });
    }
    return rows;
  }
  // The duel list for the Level up tab: the last opponents checked (no duel queued by this).
  async function scanOpponents() {
    const s = S();
    const mine = myDuelLevel();
    if (!mine) return { error: "the game doesn't show your duel level here" };
    let r;
    try {
      r = await ajax('call', 'duel', 'search_op', { distance: duelWalkSecs(), order_by: 'ASC', page: 1, sort: 'range', next: 0 });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (!r || r.error) return { error: errText(r) };
    return { list: rankOpponents((r.oplist && r.oplist.pclist) || [], mine, false) };
  }
  // Opponents you may duel (not you, your town or alliance; within the duel-level margin), each judged.
  function rankOpponents(pclist, mine, buff, opt) {
    const s = S();
    opt = opt || {};
    const walkMax = opt.walk || duelWalkSecs();
    const margin = opt.margin != null ? opt.margin : Number(s.duelLevelMargin) || 0;
    const home = G.homeTown();
    const myAlliance = Number(Character.allianceId || (Character.homeTown && Character.homeTown.alliance_id)) || 0;
    const out = [];
    for (const p of pclist) {
      const dl = Number(p.duellevel) || 0;
      if (Number(p.player_id) === Number(Character.playerId) || dl <= 0) continue;
      if (home && strip(p.town_name || '') === home.name) continue;
      if (myAlliance && Number(p.alliance_id) === myAlliance) continue;
      const delta = mine - dl;
      if (delta < margin) continue;
      const cls = p.class || p.charclass || p.char_class || '';
      // The walk, when the list says it (seconds): over your limit = not this one.
      const way = Number(p.way_time != null ? p.way_time : p.distance != null ? p.distance : NaN);
      if (way > 0 && way > walkMax * 1.05) continue;
      // v1.9.6: someone who beat you lately is left alone; someone you beat counts as easier; bounties pay extra.
      const name = strip(p.player_name || '?');
      const rec = oppRecord(name);
      if (rec.lastLoss && now() - rec.lastLoss < Math.max(0, Number(s.duelAvoidDays) || 0) * 86400000) continue;
      const bounty = oppBounty(p) || wantedBounty(p); // v1.9.8: the Sheriff's wanted list too
      const j = judgeDuel('player', delta, { cls, buff, rec, bounty });
      out.push({ id: Number(p.player_id), name, dl, delta, cls, way: way > 0 ? way : 0, j, bounty, rec });
    }
    if (pclist.length && pclist[0] && typeof pclist[0] === 'object') C.opKeys = Object.keys(pclist[0]).slice(0, 40); // diagnostics: what the list carries
    out.sort((a, b) => (b.j.ok - a.j.ok) || b.j.perE - a.j.perE);
    if (!opt.noScan) C.duelScan = { at: now(), mine, list: out.slice(0, 10), bounties: out.filter((o) => o.bounty > 0).length };
    return out;
  }

  // ---------------------------------------------------------------- v1.9.8: bounty hunting
  // Players with a bounty on them (the Sheriff's wanted list) are dueled when the duel search finds them within the
  // bounty walk and the win chance is high enough: a won duel pays the bounty on top of the duel. Same safety as player
  // duels (cash banked, HP, never your town or alliance, a loss pauses duels). The wanted-list request is learned from
  // the game: your own look at the Sheriff's bounties, or the game's code; else a few likely requests are tried a day.
  const BOUNTY_WIN = /sheriff|bount|wanted|kopfgeld/i;
  const W_ID = ['player_id', 'playerid', 'playerId', 'wanted_id', 'wanted_player_id', 'target_id', 'victim_id', 'pid'];
  const W_NAME = ['player_name', 'playername', 'playerName', 'wanted_name', 'target_name', 'victim_name', 'name'];
  const W_MONEY = ['bounty', 'bounty_money', 'bountyMoney', 'reward', 'headmoney', 'money', 'amount', 'sum', 'total', 'price', 'value'];
  const moneyOf = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\s*\$?\s*[\d.,]+\s*$/.test(v) ? Number(v.replace(/[^\d]/g, '')) : 0);
  // Every player with a bounty in a reply, whatever its shape: {player id or name, an amount}. Several posters on one
  // player add up.
  function parseWanted(resp) {
    const by = {};
    const walk = (o, d) => {
      if (!o || typeof o !== 'object' || d > 7) return;
      if (!Array.isArray(o)) {
        const idK = W_ID.find((k) => Number(o[k]) > 0);
        const nmK = W_NAME.find((k) => typeof o[k] === 'string' && strip(o[k]));
        const mK = W_MONEY.find((k) => moneyOf(o[k]) > 0);
        const playerish = idK || (nmK && nmK !== 'name') || Object.keys(o).some((k) => /player|wanted|duel/i.test(k));
        if ((idK || nmK) && mK && playerish) {
          const id = idK ? Number(o[idK]) : 0;
          const name = nmK ? strip(o[nmK]) : '';
          const key = id ? 'i' + id : 'n' + name.toLowerCase();
          const x = by[key] || (by[key] = { id, name, bounty: 0, posters: 0, dl: 0, town: '' });
          x.bounty += moneyOf(o[mK]);
          x.posters++;
          x.dl = x.dl || Number(o.duellevel || o.duel_level || o.duelLevel) || 0;
          x.town = x.town || strip(o.town_name || o.townname || '');
          if (!x.name && name) x.name = name;
          return;
        }
      }
      for (const k of Object.keys(o)) walk(o[k], d + 1);
    };
    walk(resp, 0);
    return Object.values(by).filter((x) => x.bounty > 0).sort((a, b) => b.bounty - a.bounty);
  }
  // A reply that is the wanted list even with no one on it (the keys say bounty / wanted).
  const hasBountyWord = (r) => {
    let t = '';
    try {
      t = JSON.stringify(r).slice(0, 20000);
    } catch (e) {
      t = '';
    }
    return /"[^"]*(bount|wanted|kopfgeld)[^"]*"\s*:/i.test(t);
  };
  function wantedList() {
    const w = state.wanted;
    return w && Array.isArray(w.list) ? w.list : [];
  }
  function wantedOf(p) {
    const list = wantedList();
    if (!list.length || !p) return null;
    const id = Number(p.player_id || p.id) || 0;
    const nm = strip(p.player_name || p.name || '').toLowerCase();
    return list.find((w) => (id && w.id === id) || (nm && w.name && w.name.toLowerCase() === nm)) || null;
  }
  const wantedBounty = (p) => {
    const w = wantedOf(p);
    return w ? w.bounty : 0;
  };
  function noteWantedRaw(t, r) {
    let sample = '';
    try {
      sample = JSON.stringify(r).slice(0, 1500);
    } catch (e) {
      sample = String(r).slice(0, 300);
    }
    state.wantedRaw = { at: now(), req: t.fn + ' ' + t.win + '/' + t.action, sample };
  }
  // The requests the game's own code makes to a sheriff / bounty window.
  function bountyFromCode() {
    const out = [];
    const seen = new Set();
    const fnSrc = (f) => {
      try {
        return Function.prototype.toString.call(f);
      } catch (e) {
        return '';
      }
    };
    const scanSrc = (src) => {
      const re = /(remoteCallMode|remoteCall|Ajax\.get)\(\s*(['"])([^'"]*)\2\s*,\s*(['"])([^'"]*)\4/g;
      let m;
      while ((m = re.exec(src)) && out.length < 8) {
        if (!BOUNTY_WIN.test(m[3])) continue;
        const fn = m[1] === 'remoteCallMode' ? 'mode' : m[1] === 'remoteCall' ? 'call' : 'get';
        const key = fn + ' ' + m[3] + ' ' + m[5];
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ fn, win: m[3], action: m[5], by: 'code' });
      }
    };
    const scanObj = (v) => {
      if (!v) return;
      if (typeof v === 'function') scanSrc(fnSrc(v));
      for (const o of [v, v.prototype]) {
        if (!o || (typeof o !== 'object' && typeof o !== 'function')) continue;
        let ks = [];
        try {
          ks = Object.getOwnPropertyNames(o).slice(0, 200);
        } catch (e) {
          ks = [];
        }
        for (const k of ks) {
          let f;
          try {
            f = o[k];
          } catch (e) {
            continue;
          }
          if (typeof f === 'function' && k !== 'constructor') scanSrc(fnSrc(f));
        }
      }
    };
    const roots = [];
    try {
      Object.keys(window).filter((k) => /sheriff|bount|wanted/i.test(k)).forEach((k) => roots.push(window[k]));
    } catch (e) {
      /* none */
    }
    try {
      const ww = window.west && window.west.window;
      if (ww) Object.keys(ww).filter((k) => /sheriff|bount|wanted/i.test(k)).forEach((k) => roots.push(ww[k]));
    } catch (e) {
      /* none */
    }
    roots.forEach(scanObj);
    return out;
  }
  const BOUNTY_GUESS = [
    { fn: 'mode', win: 'building_sheriff', action: 'index' },
    { fn: 'call', win: 'building_sheriff', action: 'index' },
    { fn: 'mode', win: 'building_sheriff', action: '' },
  ];
  // The wanted list, read at most every 2 hours (or now, from the Duels tab button).
  async function readWanted(force) {
    const w = state.wanted;
    if (!force && w && now() - w.at < 2 * 3600000) return w;
    if (!force && now() < (C.wantedWait || 0)) return w || null;
    C.wantedWait = now() + 30 * 60000;
    const h = G.homeTown();
    const params = h ? { town_id: h.id } : {};
    const tries = [];
    if (state.bountyReq) tries.push(state.bountyReq);
    bountyFromCode().forEach((c) => tries.push(c));
    if (!state.bountyReq && (force || state.bountyGuessDay !== utcDay())) {
      state.bountyGuessDay = utcDay();
      BOUNTY_GUESS.forEach((g) => tries.push(Object.assign({ by: 'guess' }, g)));
    }
    const seen = new Set();
    const errs = [];
    for (const t of tries) {
      const key = t.fn + ' ' + t.win + '/' + t.action;
      if (seen.has(key)) continue;
      seen.add(key);
      if (seen.size > 6) break;
      let r;
      C.ownBounty = true; // (not "learned from your window")
      try {
        r = await ajax(t.fn, t.win, t.action, params, 20000);
      } catch (e) {
        r = { error: true, msg: e.message };
      } finally {
        C.ownBounty = false;
      }
      if (!r || r.error) {
        errs.push(key + ': ' + errText(r));
        continue;
      }
      noteWantedRaw(t, r);
      const list = parseWanted(r);
      if (list.length || hasBountyWord(r)) {
        const learned = !state.bountyReq || state.bountyReq.win !== t.win || state.bountyReq.action !== t.action;
        state.bountyReq = { fn: t.fn, win: t.win, action: t.action, by: t.by || 'learned', at: (state.bountyReq && !learned && state.bountyReq.at) || now() };
        state.wanted = { at: now(), list: list.slice(0, 60), by: state.bountyReq.by };
        C.wantedErr = '';
        if (learned) log('Bounty hunting: found the Sheriff\'s wanted list (' + list.length + ' player' + (list.length === 1 ? '' : 's') + ' with a bounty).', 'good');
        return state.wanted;
      }
      errs.push(key + ': no wanted list in the reply');
    }
    C.wantedErr = errs.length ? errs.slice(0, 3).join(' · ') : 'no request for the wanted list known yet';
    if (!state.bountyReq) logOnce('wantednone' + utcDay(), "Bounty hunting: couldn't read the Sheriff's wanted list yet. Open your town's Sheriff and its bounties once: the bot learns the list from that.", 'warn');
    return state.wanted || null;
  }
  // Watch the game's own requests: your look at the Sheriff's bounties teaches the wanted-list request.
  function learnWanted(fn, win, action, resp) {
    if (!resp || resp.error || C.ownBounty) return;
    noteWantedRaw({ fn, win, action }, resp);
    const list = parseWanted(resp);
    if (!list.length && !hasBountyWord(resp)) return;
    const was = state.bountyReq;
    state.bountyReq = { fn, win, action, by: was && was.win === win && was.action === action ? was.by : 'watched', at: now() };
    state.wanted = { at: now(), list: list.slice(0, 60), by: state.bountyReq.by };
    C.wantedErr = '';
    if (!was) log('Bounty hunting: learned the Sheriff\'s wanted list from your window (' + list.length + ' player' + (list.length === 1 ? '' : 's') + ' with a bounty).', 'good');
  }
  const wrappedBy = (f, mark) => {
    for (let i = 0; f && i < 8; i++, f = f.__orig) if (f[mark]) return true;
    return false;
  };
  function watchBounty() {
    if (typeof Ajax === 'undefined' || !Ajax) return false;
    let n = 0;
    for (const [name, kind] of [['remoteCall', 'call'], ['remoteCallMode', 'mode']]) {
      const orig = Ajax[name];
      if (typeof orig !== 'function' || wrappedBy(orig, '__twafBt')) continue;
      const w = function (win, action, params, cb) {
        try {
          if (BOUNTY_WIN.test(String(win)) && typeof cb === 'function') {
            const args = Array.prototype.slice.call(arguments);
            args[3] = function (resp) {
              try {
                return cb.apply(this, arguments);
              } finally {
                try {
                  learnWanted(kind, String(win), String(action), resp);
                } catch (e) {
                  /* never in the game's way */
                }
              }
            };
            return orig.apply(this, args);
          }
        } catch (e) {
          /* pass it on as it was */
        }
        return orig.apply(this, arguments);
      };
      w.__twafBt = true;
      w.__orig = orig;
      Ajax[name] = w;
      n++;
    }
    return n > 0;
  }
  const bountyWalkSecs = () => Math.max(1, Number(S().bountyWalkMin) || 30) * 60;
  const bountyPct = () => Math.max(50, Math.min(99, Number(S().bountyMinPct) || 70));
  // The wanted players the duel search finds within the bounty walk, each judged; the pick = the best bounty × odds.
  async function scanBounties(mine) {
    const s = S();
    const min = Math.max(0, Number(s.bountyMin) || 0);
    const wanted = wantedList().filter((x) => x.bounty >= min);
    const res = { at: now(), mine, wanted: wanted.length, rows: [], pick: null, error: '' };
    C.bountyScan = res;
    if (!wanted.length) return res;
    const found = [];
    const ids = new Set();
    let first = null;
    for (let page = 1; page <= 3; page++) {
      let r;
      try {
        r = await ajax('call', 'duel', 'search_op', { distance: bountyWalkSecs(), order_by: 'ASC', page, sort: 'range', next: 0 });
      } catch (e) {
        r = { error: true, msg: e.message };
      }
      if (!r || r.error) {
        res.error = errText(r);
        break;
      }
      const pcs = (r.oplist && r.oplist.pclist) || [];
      if (!pcs.length || Number(pcs[0].player_id) === first) break;
      first = Number(pcs[0].player_id);
      for (const p of pcs) {
        const w = wantedOf(p);
        if (w && w.bounty >= min && !ids.has(Number(p.player_id))) {
          ids.add(Number(p.player_id));
          found.push(p);
        }
      }
      if (found.length >= wanted.length) break;
    }
    const ranked = rankOpponents(found, mine, false, { walk: bountyWalkSecs(), margin: -999, noScan: true });
    const pMin = bountyPct() / 100;
    const recent = state.bountyDone || {};
    for (const o of ranked) {
      const lately = recent[o.id] && now() - recent[o.id] < 12 * 3600000;
      o.okB = !lately && o.bounty >= min && o.j.p >= pMin;
      o.whyB = lately ? 'dueled in the last 12 h' : o.j.p < pMin ? 'win chance ' + Math.round(o.j.p * 100) + '% (needs ' + Math.round(pMin * 100) + '%)' : 'worth it';
    }
    res.rows = wanted.slice(0, 12).map((w) => {
      const o = ranked.find((x) => (w.id && x.id === w.id) || (w.name && x.name.toLowerCase() === w.name.toLowerCase()));
      if (o) return { id: o.id, name: o.name, bounty: w.bounty, dl: o.dl, p: o.j.p, way: o.way, ok: o.okB, why: o.whyB };
      const seen = found.some((p) => (w.id && Number(p.player_id) === w.id) || (w.name && strip(p.player_name || '').toLowerCase() === w.name.toLowerCase()));
      return { id: w.id, name: w.name || '#' + w.id, bounty: w.bounty, dl: w.dl, p: null, way: 0, ok: false, why: seen ? 'not one you duel (your town or alliance, or beat you lately)' : 'not within ' + bountyWalkSecs() / 60 + ' min, or not up for duels' };
    });
    res.pick = ranked.filter((o) => o.okB).sort((a, b) => b.j.p * b.bounty - a.j.p * a.bounty)[0] || null;
    return res;
  }
  async function maybeBounty(q) {
    const s = S();
    if (noDuels() || !s.bountyHunt || !s.duelPlayers || s.duelRisk === 'off' || s.dryRun || typeof TaskDuel === 'undefined' || now() < (C.bountyWait || 0)) return false;
    C.bountyWait = now() + (riskKey() === 'hunt' ? 3 : 10) * 60000;
    const d = dayCount('bounties');
    if (d.n >= (Number(s.bountyPerDay) || 0) || now() < (state.pduelPause || 0)) return false;
    if (q.length >= queueSlots() || q.some((t) => /duel/.test(tType(t)))) return false;
    if (!duelEnergyOk('player')) return false; // v2.0.7
    if (G.cash() > playerDuelCashMax()) return false; // bank first: a lost duel takes the cash you carry
    const minHp = riskKey() === 'hunt' ? Math.max(20, Math.min(100, Number(s.duelHuntHpPct) || 60)) : Number(s.duelMinHpPct) || 80; // v2.0.5
    if (pct(G.health(), G.maxHealth()) < minHp) {
      if (!(await useBar('hp', Math.ceil((minHp / 100) * G.maxHealth()), 'HP for a bounty duel')) || pct(G.health(), G.maxHealth()) < minHp) return false;
    }
    const mine = myDuelLevel();
    if (!mine) return false;
    await readWanted(false);
    if (!wantedList().length) return false;
    const sc = await scanBounties(mine);
    const pick = sc.pick;
    if (!pick) return false;
    if (C.duelPickOnly) {
      C.duelPicked = { kind: 'bounty', name: pick.name, id: pick.id, bounty: pick.bounty };
      return true;
    }
    const e0 = G.energy();
    let ok = false;
    try {
      ok = await queueTask(new TaskDuel(Number(pick.id)));
    } catch (e) {
      ok = false;
    }
    if (!state.bountyDone || typeof state.bountyDone !== 'object') state.bountyDone = {};
    state.bountyDone[pick.id] = now();
    if (!ok) {
      log('The game did not queue a bounty duel against ' + pick.name + '.', 'warn');
      return false;
    }
    d.n++;
    const pc = Math.round(pick.j.p * 100);
    state.pduelLast = { at: now(), hp: G.health(), xp: G.xp(), cash: G.cash(), energy: Math.max(0, e0 - G.energy()), name: pick.name, delta: pick.delta, dl: pick.dl, buff: false, p: pick.j.p, head: !q.length, bounty: pick.bounty };
    log('Bounty hunt: duel queued against ' + pick.name + ' (bounty $' + num(pick.bounty) + ', duel level ' + pick.dl + ', yours ' + mine + ', win chance ~' + pc + '%' + (pick.way ? ', ' + Math.max(1, Math.round(pick.way / 60)) + ' min away' : '') + ').', 'good');
    noteExtra('bounties', 'vs ' + pick.name + ' (bounty $' + num(pick.bounty) + ', duel level ' + pick.dl + ', ~' + pc + '%)');
    return true;
  }

  // ---------------------------------------------------------------- v1.9: duel style, skill builds, the shaman
  // Duel set weights by style. Melee hits with Vigor, shooters with Shooting; everyone needs Aiming / Appearance to
  // hit, Dodging / Tactics not to be hit, HP to last, Toughness (vs melee) / Reflex (vs guns) to take less damage.
  const DUEL_W = {
    melee: 'punch:1.5, aim:1, dodge:1, tactic:1, appearance:1, health:1, tough:0.7, reflex:0.5',
    shooter: 'shot:1.5, aim:1, dodge:1, tactic:1, appearance:1, health:1, reflex:0.7, tough:0.5',
  };
  // 'melee' or 'shooter': your setting, else whichever of Vigor / Shooting is higher, else the weapon in your hand.
  function duelStyle() {
    const st = S().duelStyle;
    if (st === 'melee' || st === 'shooter') return st;
    const sk = (C.skillOv && C.skillOv.skills) || {};
    const punch = Number(sk.punch) || 0;
    const shot = Number(sk.shot) || 0;
    if (punch || shot) return shot > punch ? 'shooter' : 'melee';
    const w = G.item(G.wornId('right_arm'));
    return w && w.sub_type === 'shot' ? 'shooter' : 'melee';
  }
  function duelWeights() {
    const t = String(S().duelSkills || '').trim();
    return parseSkills(!t || t === 'auto' ? DUEL_W[duelStyle()] : t);
  }
  // The duel weapon for your style ('hand' = melee, 'shot' = firearm) that hits hardest, from the bag or your hand.
  function duelWeapon(style) {
    const want = style === 'shooter' ? 'shot' : 'hand';
    let best = null;
    const consider = (id, it) => {
      if (!it || it.type !== 'right_arm' || it.sub_type !== want) return;
      if (Number(it.level) > 0 && G.level() < Number(it.level)) return;
      const dm = it.damage || {};
      const v = (Number(dm.damage_min) || 0) + (Number(dm.damage_max) || 0) || Number(it.level) || 1;
      if (!best || v > best.v) best = { id: Number(id), v };
    };
    for (const x of G.bagItems()) consider(x.itemId, x.item);
    const worn = G.wornId('right_arm');
    if (worn) consider(worn, G.item(worn));
    return best ? best.id : 0;
  }
  // Items the bot never uses, whatever they say: automation / premium / VIP bonuses, nuggets, bonds, tickets, resets.
  const KEEP_ITEM = /automat|premium|\bvip\b|nugget|\bbonds?\b|\bupb\b|lottery|ticket|reskill|reset|character/i;
  function keepItem(it) {
    if (!it) return false;
    return KEEP_ITEM.test(strip(it.name || '')) || KEEP_ITEM.test(itemText(it));
  }

  // ---- skill builds: where free points go ('auto' = duel skills while duels are on, else XP jobs)
  // v1.9.7: the helper character never duels (and you can switch duels off for any character): no duel skills either.
  // v2.0.2: on the helper character only when its helper script says the owner switched duels on ("set duels saloon|all").
  const helperAllowsDuels = () => {
    try {
      return !!(window.TWH && typeof window.TWH.duelsAllowed === 'function' && window.TWH.duelsAllowed());
    } catch (e) {
      return false;
    }
  };
  // v2.1.4: only while the helper script runs and says no; the helper character on AutoFarm alone (you stopped using the
  // helper script) follows its own Duels settings (you, Dec 2: its duels are "just on").
  const noDuels = () => !!S().noDuels || (isHelperChar() && !!(window.TWH && window.TWH.version) && !helperAllowsDuels());
  function skillFocusNow() {
    const f = S().skillFocus;
    if (noDuels() && (f === 'duel' || f === 'auto' || !f)) return 'xp';
    if (f === 'build' || f === 'xp' || f === 'duel' || f === 'balanced' || f === 'jobs') return f;
    return (S().duelPlayers || S().duelNpc) && riskKey() !== 'off' ? 'duel' : 'xp';
  }
  // n skill points over the duel weights: each to the skill furthest below its share (weight / (skill + planned)).
  function duelPoints(n, have, planned) {
    return sharePoints(n, duelWeights(), have, planned);
  }
  // n points over any skill weights, each to the skill furthest below its share.
  function sharePoints(n, w, have, planned) {
    const out = planned || {};
    const cur = (k) => (Number(have && have[k]) || 0) + (out[k] || 0);
    for (let i = 0; i < n; i++) {
      let pick = '';
      let best = -1;
      for (const k of Object.keys(w)) {
        if (!SKILL_ATTR[k]) continue;
        const sc = w[k] / (1 + cur(k));
        if (sc > best) {
          best = sc;
          pick = k;
        }
      }
      if (!pick) break;
      out[pick] = (out[pick] || 0) + 1;
    }
    return out;
  }
  // The attribute whose five skills your duel weights value most (melee: Strength, shooters: Dexterity).
  function duelAttr() {
    const w = duelWeights();
    const by = {};
    for (const k of Object.keys(w)) if (SKILL_ATTR[k]) by[SKILL_ATTR[k]] = (by[SKILL_ATTR[k]] || 0) + w[k];
    return Object.keys(by).sort((a, b) => by[b] - by[a])[0] || 'strength';
  }
  // ---- v1.9.3 balanced build: duel skills 40 %, the skills of your best XP jobs (and the next one worth opening) 40 %,
  // health / toughness / reflex 20 %. Each point goes to the skill furthest below its share, so nothing runs away.
  const SURVIVE_W = { health: 1, tough: 0.5, reflex: 0.5 };
  function normW(w) {
    const out = {};
    let t = 0;
    for (const k of Object.keys(w || {})) if (SKILL_ATTR[k] && Number(w[k]) > 0) t += Number(w[k]);
    if (t > 0) for (const k of Object.keys(w)) if (SKILL_ATTR[k] && Number(w[k]) > 0) out[k] = Number(w[k]) / t;
    return out;
  }
  function workWeights() {
    const out = {};
    if (!C.jobs) return out;
    const add = (w, f) => {
      const n = normW(w);
      for (const k of Object.keys(n)) out[k] = (out[k] || 0) + n[k] * f;
    };
    const top = Object.values(C.jobs.byId)
      .filter((j) => j.doable)
      .map((j) => ({ j, xp: jobXpPE(j) }))
      .filter((x) => x.xp > 0)
      .sort((a, b) => b.xp - a.xp)
      .slice(0, 5);
    for (const x of top) {
      const def = G.jobDef(x.j.id);
      add((def && def.skills) || {}, 1);
    }
    const t = reachableUnlock();
    if (t) add(t.weights, 2);
    return out;
  }
  // v2.0.6: the next job worth opening, only when a few points open it (a job hundreds of labor points away would pull
  // every point into one skill for nothing).
  const UNLOCK_MAX_PTS = 20;
  function reachableUnlock() {
    const t = xpUnlockTarget();
    return t && t.pts <= UNLOCK_MAX_PTS ? t : null;
  }
  function balancedWeights() {
    const mix = {};
    const add = (w, share) => {
      const n = normW(w);
      for (const k of Object.keys(n)) mix[k] = (mix[k] || 0) + n[k] * share;
    };
    const work = workWeights();
    const hasWork = Object.keys(work).length > 0;
    const duel = noDuels() ? 0 : hasWork ? 0.4 : 0.6;
    if (duel) add(duelWeights(), duel);
    if (hasWork) add(work, 0.8 - duel);
    add(SURVIVE_W, 0.2);
    return mix;
  }
  // The balanced build hands out NEW points by share (state.balGiven counts what it gave in earlier levels), so a
  // skill that is low today doesn't soak up every point while it catches up, and each level spreads.
  function balGiven(kind) {
    if (!state.balGiven || typeof state.balGiven !== 'object') state.balGiven = { a: {}, s: {} };
    return state.balGiven[kind] || (state.balGiven[kind] = {});
  }
  // Attribute points for the balanced build: each to the attribute whose skills the mix values most.
  function balancedAttrs(n) {
    const mix = balancedWeights();
    const by = {};
    for (const k of Object.keys(mix)) by[SKILL_ATTR[k]] = (by[SKILL_ATTR[k]] || 0) + mix[k];
    const have = balGiven('a');
    const out = {};
    for (let i = 0; i < n; i++) {
      let pick = '';
      let best = -1;
      for (const a of Object.keys(by)) {
        const sc = by[a] / (1 + (Number(have[a]) || 0) + (out[a] || 0));
        if (sc > best) {
          best = sc;
          pick = a;
        }
      }
      if (!pick) break;
      out[pick] = (out[pick] || 0) + 1;
    }
    return out;
  }
  // ---- v2.3.0 goal-based points (the balanced and the jobs build). Each point goes to the skill furthest below its share
  // of the build, counting the skill as you have it: your own points plus HALF of what clothes, sets and buffs add (they
  // aren't always on). A skill your gear already lifts far over its share (Riding 350 on a good horse) gets nothing until
  // the others catch up; a skill nothing lifts gets more. Within one batch no skill takes more than 60 % (at least 2), so
  // a level's points spread. Attribute points the same way, by the share of their five skills.
  const BONUS_CREDIT = 0.5;
  // The skill overview: {attrs, skills (your points; an attribute adds to its five skills), bonus (clothes, sets and buffs,
  // per skill, attribute bonuses included), attrBonus, freeA, freeS}.
  function skillOvFrom(r) {
    const bonus = {};
    const attrBonus = {};
    for (const k of Object.keys(r.skillBonuspoints || {})) bonus[k] = (bonus[k] || 0) + (Number(r.skillBonuspoints[k]) || 0);
    for (const a of Object.keys(r.attributeBonuspoints || {})) {
      attrBonus[a] = Number(r.attributeBonuspoints[a]) || 0;
      for (const k of Object.keys(SKILL_ATTR)) if (SKILL_ATTR[k] === a) bonus[k] = (bonus[k] || 0) + attrBonus[a];
    }
    return { at: now(), attrs: r.attributes || {}, skills: r.skills || {}, bonus, attrBonus, freeA: Math.max(0, Number(r.open_attrPoints) || 0), freeS: Math.max(0, Number(r.open_skillPoints) || 0), raw: r };
  }
  // Each skill as the goal build counts it: yours + half of the gear bonus.
  function skillHave(ov) {
    ov = ov || C.skillOv;
    const out = {};
    if (!ov) return out;
    for (const k of Object.keys(SKILL_ATTR)) out[k] = (Number(ov.skills && ov.skills[k]) || 0) + BONUS_CREDIT * (Number(ov.bonus && ov.bonus[k]) || 0);
    return out;
  }
  // n points over the build's weights: each to the key furthest below its share of the total (gap = share x total - have).
  function gapPick(n, mix, cur, out) {
    const keys = Object.keys(mix).filter((k) => mix[k] > 0);
    if (!keys.length) return out;
    const cap = Math.max(2, Math.ceil(n * 0.6));
    let total = keys.reduce((a, k) => a + cur(k), 0);
    for (let i = 0; i < n; i++) {
      total += 1;
      let pick = '';
      let best = -Infinity;
      for (const pass of [true, false]) {
        for (const k of keys) {
          if (pass && keys.length > 1 && (out[k] || 0) >= cap) continue;
          const gap = mix[k] * total - cur(k);
          if (gap > best) {
            best = gap;
            pick = k;
          }
        }
        if (pick) break;
      }
      if (!pick) break;
      out[pick] = (out[pick] || 0) + 1;
    }
    return out;
  }
  function goalPoints(n, w, have, planned) {
    const mix = normW(w);
    const out = {};
    return gapPick(n, mix, (k) => (Number(have[k]) || 0) + (Number(planned && planned[k]) || 0) + (out[k] || 0), out);
  }
  function goalAttrs(n, w, ov) {
    ov = ov || C.skillOv;
    const mix = normW(w);
    const by = {};
    for (const k of Object.keys(mix)) by[SKILL_ATTR[k]] = (by[SKILL_ATTR[k]] || 0) + mix[k];
    const out = {};
    const have = (a) => (Number(ov && ov.attrs && ov.attrs[a]) || 0) + BONUS_CREDIT * (Number(ov && ov.attrBonus && ov.attrBonus[a]) || 0) + (out[a] || 0);
    return gapPick(n, by, have, out);
  }
  const buildWeightsNow = () => (skillFocusNow() === 'jobs' ? jobsWeights() : balancedWeights());
  // The Skills tab and the "skills" command: per skill of the build, yours, what gear adds, its share and how far below.
  function skillGapRows() {
    const ov = C.skillOv;
    if (!ov) return [];
    const mix = normW(buildWeightsNow());
    const have = skillHave(ov);
    const total = Object.keys(mix).reduce((a, k) => a + (have[k] || 0), 0);
    return Object.keys(mix)
      .map((k) => ({ k, name: SKILL_NAME[k], own: Number(ov.skills[k]) || 0, gear: Number(ov.bonus && ov.bonus[k]) || 0, share: mix[k], target: Math.round(mix[k] * total), gap: Math.round(mix[k] * total - (have[k] || 0)) }))
      .sort((a, b) => b.gap - a.gap);
  }
  function skillsText() {
    const rows = skillGapRows();
    if (!rows.length) return 'The skills are not read yet (open the Skills tab once).';
    const p = skillPlanFor(1, 3);
    const nx = Object.keys(p.attrs).map((k) => p.attrs[k] + ' → ' + SKILL_NAME[k]).concat(Object.keys(p.skills).map((k) => p.skills[k] + ' → ' + SKILL_NAME[k])).join(', ');
    const goals = skillGoals().map((g) => '- ' + g.text);
    return 'Build: ' + focusLabel(skillFocusNow()) + '\nNext level: ' + (nx || '—') + (p.notes.length ? ' (' + p.notes.join('; ') + ')' : '') + '\nGoals:\n' + goals.join('\n') + '\nFurthest below their share (yours + gear, gear counted half):\n' + rows.slice(0, 8).map((r) => '  ' + r.name + ' ' + r.own + (r.gear ? ' + ' + r.gear + ' gear' : '') + ' · share ' + Math.round(r.share * 100) + ' % · ' + (r.gap > 0 ? r.gap + ' below' : 'at or over its share')).join('\n') + (rows.some((r) => r.gap < -20) ? '\nOver their share (no new points): ' + rows.filter((r) => r.gap < -20).map((r) => r.name + ' ' + r.own + (r.gear ? ' + ' + r.gear + ' gear' : '')).join(', ') : '');
  }

  // ---- v2.0.6 the "jobs & quests first" build (you asked it for the secondary): the skills of your best jobs per
  // energy, of the jobs your quests and your crafting materials need and of the next job worth opening (60 %); health,
  // toughness, reflex (15 %: less HP lost at work, less sleeping); riding (10 %: the long quest walks); duel skills
  // last (15 %). No fort battle skills. No skill raises energy itself (a job costs the same energy whatever your
  // skills): the build gets more out of each energy point by opening better jobs and adding labor points to them.
  const JOBS_MIX = { work: 0.6, survive: 0.25, ride: 0.03, duel: 0.12 }; // v2.5.0: more health, less riding (gear lifts riding a lot)
  function jobsWorkWeights() {
    const out = {};
    if (!C.jobs) return out;
    const want = new Map(); // job id -> {j, f}: the highest weight a job gets from any reason
    const add = (j, f) => {
      if (!j) return;
      const was = want.get(j.id);
      if (!was || was.f < f) want.set(j.id, { j, f });
    };
    const src = (base) => jobSources(base)[0] || (lockedSources(base)[0] || {}).job;
    Object.values(C.jobs.byId)
      .filter((j) => j.doable)
      .map((j) => ({ j, xp: jobXpPE(j) }))
      .filter((x) => x.xp > 0)
      .sort((a, b) => b.xp - a.xp)
      .slice(0, 6)
      .forEach((x) => add(x.j, 1));
    if (C.quests) {
      for (const q of C.quests.list) {
        if (state.excludedQuests[q.id]) continue;
        for (const r of q.reqs) {
          // v2.5.0: a quest job you can't do yet counts double (labor points to open it)
          if (r.kind === 'job' && r.jobId && !r.solved) add(C.jobs.byId[r.jobId], C.jobs.byId[r.jobId] && !C.jobs.byId[r.jobId].doable ? 3 : 1.5);
          if (r.kind === 'item' && r.itemId && G.bagCount(r.itemId) < (r.count || 1) && !eventItem(baseId(r.itemId))) {
            const sj = src(baseId(r.itemId));
            add(sj, sj && !sj.doable ? 3 : 1.5);
          }
        }
      }
    }
    for (const r of craftTargets().slice(0, 4)) for (const x of r.resources || []) add(src(x.base), 0.75);
    const t = reachableUnlock();
    if (t) add(t.job, 2);
    for (const { j, f } of want.values()) {
      const n = normW((G.jobDef(j.id) || {}).skills || {});
      for (const k of Object.keys(n)) out[k] = (out[k] || 0) + n[k] * f;
    }
    return out;
  }
  function jobsWeights() {
    const mix = {};
    const add = (w, share) => {
      const n = normW(w);
      for (const k of Object.keys(n)) mix[k] = (mix[k] || 0) + n[k] * share;
    };
    const work = jobsWorkWeights();
    const hasWork = Object.keys(work).length > 0;
    const duel = noDuels() ? 0 : JOBS_MIX.duel;
    if (hasWork) add(work, JOBS_MIX.work + JOBS_MIX.duel - duel);
    if (duel) add(duelWeights(), hasWork ? duel : duel + JOBS_MIX.work);
    add(SURVIVE_W, JOBS_MIX.survive);
    add({ ride: 1 }, JOBS_MIX.ride);
    return mix;
  }
  // The attribute whose five skills the jobs build values most (each attribute point raises all five).
  function jobsAttr() {
    const mix = jobsWeights();
    const by = {};
    for (const k of Object.keys(mix)) by[SKILL_ATTR[k]] = (by[SKILL_ATTR[k]] || 0) + mix[k];
    return Object.keys(by).sort((a, b) => by[b] - by[a])[0] || 'strength';
  }
  const focusLabel = (f) => (f === 'jobs' ? 'jobs & quests first (job, quest and crafting skills, health, riding; duels after)' : f === 'balanced' ?(noDuels() ? 'balanced build (XP jobs, health; no duels)' : 'balanced build (duels, XP jobs, health)') : f === 'duel' ? duelStyle() + ' duel build' : f === 'xp' ? 'XP jobs' : 'construction');
  async function loadSkillOverview(force) {
    if (!force && C.skillOv && now() - C.skillOv.at < 10 * 60000) return C.skillOv;
    let r;
    try {
      r = await ajax('mode', 'skill', 'overview', {});
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (!r || r.error) return { error: errText(r) };
    C.skillOv = skillOvFrom(r);
    return C.skillOv;
  }
  // The shaman (Skills tab): how many points of a skill you put there yourself (the skill minus what its attribute
  // gives: each attribute point raises its five skills by one), and where they would go in your build.
  function shamanPlan(from, count) {
    const ov = C.skillOv;
    if (!ov) return null;
    const skill = SKILL_ATTR[from] ? from : 'build';
    const val = Number(ov.skills[skill]) || 0;
    const fromAttr = Number(ov.attrs[SKILL_ATTR[skill]]) || 0;
    const placed = Math.max(0, val - fromAttr);
    const n = Math.max(0, Math.min(placed, count == null ? placed : Number(count) || 0));
    const have = Object.assign({}, ov.skills, { [skill]: val - n });
    let to = {};
    const focus = skillFocusNow() === 'build' ? 'xp' : skillFocusNow();
    if (focus === 'duel') to = duelPoints(n, have, {});
    else if (focus === 'balanced') to = sharePoints(n, balancedWeights(), have, {});
    else if (focus === 'jobs') to = sharePoints(n, jobsWeights(), have, {});
    else {
      const t = xpUnlockTarget();
      if (t && t.skill !== skill) to[t.skill] = n;
      else to = duelPoints(n, have, {});
    }
    delete to[skill];
    return { skill, val, fromAttr, placed, n, to, focus };
  }
  // The game's own code for a feature (Copy diagnostics): short snippets around the words, so a later version can
  // call the shaman or the market's "town only" the way the game does.
  function findGameCode(re, max) {
    const out = [];
    const seen = new Set();
    const look = (name, fn) => {
      for (let i = 0; i < 8 && typeof fn === 'function' && (fn.__twafSh || fn.__twafBt || fn.__twafTk || fn.__twh) && typeof fn.__orig === 'function'; i++) fn = fn.__orig; // the game's own, not a wrapper
      if (out.length >= (max || 6) || typeof fn !== 'function' || seen.has(fn)) return;
      seen.add(fn);
      let src = '';
      try {
        src = Function.prototype.toString.call(fn);
      } catch (e) {
        return;
      }
      const m = src.search(re);
      if (m >= 0) out.push(name + ': ' + src.slice(Math.max(0, m - 160), m + 260).replace(/\s+/g, ' '));
    };
    let keys = [];
    try {
      keys = Object.keys(window);
    } catch (e) {
      keys = [];
    }
    for (const k of keys) {
      if (out.length >= (max || 6)) break;
      if (!/^[A-Z]|^west$/.test(k)) continue;
      let v;
      try {
        v = window[k];
      } catch (e) {
        continue;
      }
      if (!v || (typeof v !== 'object' && typeof v !== 'function')) continue;
      look(k, v);
      let props = [];
      try {
        props = Object.getOwnPropertyNames(v).concat(v.prototype ? Object.getOwnPropertyNames(v.prototype).map((p) => 'prototype.' + p) : []);
      } catch (e) {
        props = [];
      }
      for (const p of props.slice(0, 300)) {
        let f;
        try {
          f = p.indexOf('prototype.') === 0 ? v.prototype[p.slice(10)] : v[p];
        } catch (e) {
          continue;
        }
        look(k + '.' + p, f);
      }
    }
    return out;
  }
  function openShaman() {
    const w = openGameWindow('shaman') || openGameWindow('reskill') || openGameWindow('skill');
    return w;
  }

  // ---------------------------------------------------------------- v1.9.7: skill goals, what a point does, the shaman shift
  const sumObj = (o) => Object.values(o || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  // The jobs your points must keep doable: your best XP jobs, the jobs your quests ask for, the jobs in the queue.
  function keyJobs() {
    if (!C.jobs) return [];
    const out = new Map();
    const add = (j, why) => {
      if (j && j.doable && !out.has(j.id)) out.set(j.id, { j, why, w: (G.jobDef(j.id) || {}).skills || {} });
    };
    Object.values(C.jobs.byId)
      .filter((j) => j.doable)
      .map((j) => ({ j, xp: jobXpPE(j) }))
      .sort((a, b) => b.xp - a.xp)
      .slice(0, 6)
      .forEach((x) => add(x.j, 'one of your best XP jobs'));
    if (C.quests) for (const q of C.quests.list) for (const r of q.reqs) if (r.kind === 'job' && r.jobId) add(C.jobs.byId[r.jobId], 'quest "' + q.title + '"');
    G.queue().forEach((t) => tJobId(t) && add(C.jobs.byId[tJobId(t)], 'in the queue'));
    return Array.from(out.values());
  }
  // Max HP one Health point gives (from your max HP: 100 + (level - 1 + health) x per point).
  function hpPerPoint() {
    const ov = C.skillOv;
    const h = Number(ov && ov.skills && ov.skills.health) || 0;
    const per = (G.maxHealth() - 100) / Math.max(1, G.level() - 1 + h);
    return per > 0 && isFinite(per) ? Math.round(per) : 10;
  }
  // Locked jobs worth opening for XP (more XP per energy than your best now), cheapest in points first.
  function unlockGoals(max) {
    if (!C.jobs) return [];
    const all = Object.values(C.jobs.byId);
    const bestNow = all.filter((j) => j.doable).reduce((m, j) => Math.max(m, jobXpPE(j)), 0);
    const out = [];
    for (const j of all) {
      if (j.doable) continue;
      const xp = jobXpPE(j);
      if (!(xp > bestNow * 1.1)) continue;
      const w = (G.jobDef(j.id) || {}).skills || {};
      const skill = Object.keys(w).filter((k) => SKILL_ATTR[k]).sort((x, y) => Number(w[y]) - Number(w[x]))[0];
      if (!skill) continue;
      const short = Math.max(1, 1 - (Number(j.lp) || 0));
      const pts = Math.ceil(short / Math.max(1, Number(w[skill]) || 1));
      out.push({ job: j, xp, best: bestNow, short, pts, skill });
    }
    return out.sort((a, b) => a.pts - b.pts || b.xp - a.xp).slice(0, max || 3);
  }
  // What one more point in a skill does for you, in a few words.
  function pointText(k, noDuelBit) {
    const bits = [];
    const dw = noDuels() || noDuelBit ? {} : duelWeights();
    if (dw[k]) bits.push('duels ×' + dw[k]);
    const jobs = keyJobs().filter((x) => Number(x.w[k]) > 0);
    if (jobs.length) bits.push(jobs.length + ' of your jobs');
    const u = unlockGoals(10).find((g) => g.skill === k);
    if (u) bits.push('opens ' + u.job.name + ' in ' + u.pts);
    if (k === 'health') bits.push('+' + hpPerPoint() + ' HP');
    if (k === 'build') bits.push('town building');
    return bits.join(' · ');
  }
  // Your goals, in order: jobs a quest or crafting waits for, jobs worth opening for XP, duels, health.
  function skillGoals() {
    const out = [];
    for (const b of blockedJobs().slice(0, 3)) out.push({ kind: 'quest', text: 'Open ' + b.job.name + ' for ' + b.why + ': ' + b.short + ' labor points short' });
    for (const g of unlockGoals(3)) out.push({ kind: 'xp', text: 'Open ' + g.job.name + ' (' + g.xp.toFixed(1) + ' XP per energy, your best now ' + g.best.toFixed(1) + '): ' + g.short + ' labor points short = ' + g.pts + ' point' + (g.pts > 1 ? 's' : '') + ' in ' + SKILL_NAME[g.skill] });
    const ov = C.skillOv;
    if (ov && !noDuels()) {
      const dw = duelWeights();
      const score = Object.keys(dw).reduce((a, k) => a + dw[k] * (Number(ov.skills[k]) || 0), 0);
      if (skillFocusNow() === 'jobs') out.push({ kind: 'duel', text: 'Duels (' + duelStyle() + '): duel skills ' + Math.round(score) + ' (weighted). Jobs & quests build: duels come after jobs (15 % of the points); duel skills over that share can move at the shaman' });
      else out.push({ kind: 'duel', text: 'Duels (' + duelStyle() + '): duel skills ' + Math.round(score) + ' (weighted). They are never lowered at the shaman; new points go first where they help duels and jobs both' });
    } else if (noDuels()) out.push({ kind: 'duel', text: 'No duels on this character: duel skills count only where your jobs use them' });
    if (ov) out.push({ kind: 'hp', text: 'Health ' + (Number(ov.skills.health) || 0) + ': max HP ' + G.maxHealth() + ' (+' + hpPerPoint() + ' per point)' });
    // v2.3.0: the skills your gear lifts most (counted half for new points: gear isn't always on)
    if (ov && ov.bonus) {
      const lifted = Object.keys(ov.bonus).filter((k) => SKILL_NAME[k] && Number(ov.bonus[k]) >= 10).sort((a, b) => ov.bonus[b] - ov.bonus[a]).slice(0, 4);
      if (lifted.length) out.push({ kind: 'gear', text: 'Your gear adds: ' + lifted.map((k) => SKILL_NAME[k] + ' +' + ov.bonus[k] + ' (yours ' + (Number(ov.skills[k]) || 0) + ')').join(', ') + '. New points count it half, so these get fewer' });
    }
    return out;
  }
  // Points put into each skill by hand (the skill minus what its attribute gives).
  function placedPoints() {
    const ov = C.skillOv;
    const out = {};
    if (!ov) return out;
    for (const k of Object.keys(SKILL_ATTR)) out[k] = Math.max(0, (Number(ov.skills[k]) || 0) - (Number(ov.attrs[SKILL_ATTR[k]]) || 0));
    return out;
  }
  // What a point in each skill is worth to you: duel skills and your jobs' skills (both = more), and health.
  // v2.0.6: for a build you name ('balanced' / 'jobs'), else the build your new points follow.
  function shiftWeights(build) {
    const f = build || skillFocusNow();
    if (f === 'build') return null; // construction build: nothing to shift
    if (f === 'jobs') return jobsWeights();
    const duel = noDuels() ? {} : normW(duelWeights());
    const work = normW(workWeights());
    const surv = normW(SURVIVE_W);
    const dS = noDuels() ? 0 : 0.4;
    const wS = 0.8 - dS;
    const w = {};
    for (const k of Object.keys(SKILL_ATTR)) {
      const v = (duel[k] || 0) * dS + (work[k] || 0) * wS + (surv[k] || 0) * 0.2;
      if (v > 0) w[k] = v;
    }
    return w;
  }
  // Skills the shaman never lowers: your duel skills (they stay as good as they are), and construction on the helper
  // (town building is one of its jobs). v2.0.6: the jobs & quests build puts jobs before duels, so there duel skills
  // over their share can move too.
  function shiftProtected(build) {
    const out = new Set();
    out.add('health'); // v2.5.0: Health is never lowered (more HP, safer jobs)
    if (!noDuels() && (build || skillFocusNow()) !== 'jobs') for (const k of Object.keys(duelWeights())) if (SKILL_ATTR[k]) out.add(k);
    if (isHelperChar() && S().buildTown) out.add('build');
    return out;
  }
  // At most this many points can leave a skill without a key job dropping out of reach.
  function maxTake(k, n) {
    let m = n;
    for (const x of keyJobs()) {
      const w = Number(x.w[k]) || 0;
      if (w > 0) m = Math.min(m, Math.max(0, Math.floor((lpNoBonus(x) - 1) / w)));
    }
    return m;
  }
  // v2.1.0: a job's labor points without your clothes, sets and buffs (gear changes; the points stay).
  function lpNoBonus(x) {
    const b = (C.skillOv && C.skillOv.bonus) || {};
    let lp = Number(x.j.lp) || 0;
    for (const k of Object.keys(x.w || {})) lp -= (Number(x.w[k]) || 0) * (Number(b[k]) || 0);
    return lp;
  }
  // The shift: points out of skills worth little to you (over their share, not protected, no key job hurt) into the
  // skills worth most. {from, to, total, gap, notes} or null without your skills.
  // v2.0.6: build / weights: for the one-time reskill (its build, and the weights fixed when it started).
  function shiftPlan(maxN, build, weights) {
    const ov = C.skillOv;
    if (!ov) return null;
    const w = weights || shiftWeights(build);
    if (!w) return { from: {}, to: {}, total: 0, gap: 0, notes: ['construction build: nothing to shift'] };
    const placed = placedPoints();
    const P = sumObj(placed);
    const attrPart = {};
    for (const k of Object.keys(SKILL_ATTR)) attrPart[k] = Number(ov.attrs[SKILL_ATTR[k]]) || 0;
    const ideal = sharePoints(P, w, attrPart, {});
    const prot = shiftProtected(build);
    const worked = workedSkills();
    const kept = [];
    const cands = [];
    for (const k of Object.keys(SKILL_ATTR)) {
      if (prot.has(k)) continue;
      const over = (placed[k] || 0) - (ideal[k] || 0);
      if (over <= 0) continue;
      if (worked[k]) {
        kept.push(k); // v2.0.7: a job you work a lot uses it: fewer labor points there = more danger, more HP lost
        continue;
      }
      const can = maxTake(k, over);
      if (can > 0) cands.push({ k, n: can, v: w[k] || 0 });
    }
    cands.sort((a, b) => a.v - b.v || b.n - a.n);
    const gap = cands.reduce((a, c) => a + c.n, 0);
    const from = {};
    let left = Math.max(0, Number(maxN) || 0);
    for (const c of cands) {
      if (left <= 0) break;
      const n = Math.min(c.n, left);
      from[c.k] = n;
      left -= n;
    }
    const total = sumObj(from);
    const have = Object.assign({}, ov.skills);
    for (const k of Object.keys(from)) have[k] = (Number(have[k]) || 0) - from[k];
    const wTo = {};
    for (const k of Object.keys(w)) if (!from[k]) wTo[k] = w[k];
    const to = total ? sharePoints(total, wTo, have, {}) : {};
    const notes = [];
    if (prot.size) notes.push('never lowered: ' + Array.from(prot).map((k) => SKILL_NAME[k]).join(', '));
    if (kept.length) {
      const jobs = Array.from(new Set([].concat(...kept.map((k) => worked[k])))).slice(0, 4);
      notes.push('kept for the jobs you work most (' + jobs.join(', ') + '), so they get no more dangerous: ' + kept.map((k) => SKILL_NAME[k]).join(', '));
    }
    return { from, to, total, gap, notes, kept };
  }
  // v2.0.7: the jobs you work most (the report's runs, top 5) and the queued ones. The shaman never lowers a skill they
  // use (shiftKeepWorked): their labor points, and with them their danger, stay where they are.
  function workedJobs(max) {
    const runs = {};
    for (const e of Object.values(R().jobs || {})) if (e && e.j) runs[e.j] = (runs[e.j] || 0) + (Number(e.n) || 0);
    const ids = Object.keys(runs)
      .filter((id) => runs[id] > 0)
      .sort((a, b) => runs[b] - runs[a])
      .slice(0, max || 5)
      .map(Number);
    for (const t of G.queue()) {
      const id = Number(tJobId(t));
      if (id && ids.indexOf(id) < 0) ids.push(id);
    }
    return ids.map((id) => ({ id, name: G.jobName(id), runs: runs[id] || 0, w: (G.jobDef(id) || {}).skills || {} }));
  }
  // {skill: [job names]} for the skills those jobs use.
  function workedSkills() {
    const out = {};
    if (!S().shiftKeepWorked) return out;
    for (const x of workedJobs(5)) for (const k of Object.keys(x.w)) if (SKILL_ATTR[k] && Number(x.w[k]) > 0) (out[k] = out[k] || []).push(x.name);
    return out;
  }
  const moveText = (m) => Object.keys(m || {}).filter((k) => m[k] > 0).map((k) => m[k] + ' ' + SKILL_NAME[k]).join(', ');

  // ---- the game's shaman request: learned by watching one shaman use (yours), or read from the game's own code
  function shamanFn() {
    try {
      if (typeof SkillsWindow !== 'undefined' && SkillsWindow && typeof SkillsWindow.butShamanOkClicked === 'function') return SkillsWindow.butShamanOkClicked;
    } catch (e) {
      /* not loaded */
    }
    let keys = [];
    try {
      keys = Object.keys(window).filter((k) => /skill/i.test(k));
    } catch (e) {
      keys = [];
    }
    for (const k of keys) {
      try {
        const v = window[k];
        if (v && typeof v.butShamanOkClicked === 'function') return v.butShamanOkClicked;
        if (v && v.prototype && typeof v.prototype.butShamanOkClicked === 'function') return v.prototype.butShamanOkClicked;
      } catch (e) {
        /* next */
      }
    }
    return null;
  }
  function shamanFromCode() {
    const fn = shamanFn();
    if (!fn) return null;
    let src = '';
    try {
      src = Function.prototype.toString.call(fn);
    } catch (e) {
      return null;
    }
    const i = src.indexOf('save_skill_changes');
    const seg = i >= 0 ? src.slice(i, i + 900) : '';
    const mod = seg.match(/modifier\s*:\s*(['"])([\w-]+)\1/);
    const st = seg.match(/stringify\(\s*\{([^}]*)\}/);
    const keys = st ? Array.from(st[1].matchAll(/([A-Za-z_$][\w$]*)\s*:/g)).map((m) => m[1]) : [];
    return { modifier: mod ? mod[2] : '', keys, src: src.slice(0, 2500) };
  }
  const STD_KEYS = ['attribute_modifications', 'skill_modifications', 'attribute_points_used', 'skill_points_used'];
  // The request to use: the watched one, else the one from the game's code (tested once with a single point).
  function shamanTpl() {
    if (state.shamanTpl && !state.shamanTpl.bad) return state.shamanTpl;
    if (state.shamanCode && state.shamanCode.bad) return null;
    const c = shamanFromCode();
    if (!c || !c.modifier || c.modifier === 'add') return null;
    if (c.keys.length && !c.keys.every((k) => STD_KEYS.indexOf(k) >= 0)) return null; // a format we don't know: watch you once
    const known = state.shamanCode && state.shamanCode.modifier === c.modifier ? state.shamanCode : null;
    return known || (state.shamanCode = { modifier: c.modifier, str: true, data: { attribute_modifications: {}, skill_modifications: {}, attribute_points_used: 0, skill_points_used: 0 }, sign: -1, by: 'code', ok: false, triedSigns: [] });
  }
  const isShamanReq = (params) => {
    const p = params || {};
    if (p.modifier && String(p.modifier) !== 'add') return true;
    return /:\s*-\d/.test(typeof p.data === 'string' ? p.data : JSON.stringify(p.data || ''));
  };
  // Watch the game's own requests: a shaman use that worked teaches the request (yours, from the Skills window).
  function watchShaman() {
    if (typeof Ajax === 'undefined' || typeof Ajax.remoteCall !== 'function' || Ajax.remoteCall.__twafSh) return false;
    const orig = Ajax.remoteCall;
    const w = function (win, action, params, cb) {
      try {
        if (String(win) === 'skill' && String(action) === 'save_skill_changes' && !C.ownShaman && isShamanReq(params)) {
          const args = Array.prototype.slice.call(arguments);
          const cash0 = G.cash();
          args[3] = function (resp) {
            try {
              if (typeof cb === 'function') return cb.apply(this, arguments);
            } finally {
              try {
                learnShaman(params, resp, cash0);
              } catch (e) {
                /* never in the game's way */
              }
            }
          };
          return orig.apply(this, args);
        }
      } catch (e) {
        /* pass it on as it was */
      }
      return orig.apply(this, arguments);
    };
    w.__twafSh = true;
    w.__orig = orig;
    Ajax.remoteCall = w;
    return true;
  }
  const MONEY_ONLY = /nugget|\bbonds?\b|premium|gold|upb/i;
  function learnShaman(params, resp, cash0) {
    if (!resp || resp.error) return;
    const p = params || {};
    const str = typeof p.data === 'string';
    let obj = null;
    try {
      obj = str ? JSON.parse(p.data) : p.data;
    } catch (e) {
      obj = null;
    }
    if (!obj || typeof obj !== 'object') {
      logOnce('shamanfmt', 'Saw a shaman use but could not read its format: queued shifts stay semi-automatic. Send me Copy diagnostics.', 'warn');
      return;
    }
    if (MONEY_ONLY.test(JSON.stringify(obj) + ' ' + String(p.modifier || ''))) {
      log('That shaman use paid with nuggets or bonds: not learned (the bot only ever pays dollars).', 'warn');
      return;
    }
    let sign = 0;
    const scan = (o) => {
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (v && typeof v === 'object') scan(v);
        else if (SKILL_ATTR[k] && Number(v)) sign = sign || Math.sign(Number(v));
      }
    };
    scan(obj);
    if (!sign) return; // nothing moved
    state.shamanTpl = { modifier: String(p.modifier || ''), str, data: obj, sign, by: 'watched', at: now() };
    const paid = cash0 - G.cash();
    const moved = (() => {
      let n = 0;
      const walk = (o) => Object.keys(o).forEach((k) => (o[k] && typeof o[k] === 'object' ? walk(o[k]) : SKILL_ATTR[k] ? (n += Math.abs(Number(o[k]) || 0)) : 0));
      walk(obj);
      return n;
    })();
    if (paid > 0 && moved > 0) state.shamanCost = paid / moved;
    // v2.0.6: a one-time reskill day you did by hand: what it cost counts against your limit.
    if (paid > 0 && state.shift && state.shift.reskill && state.reskill) {
      state.reskill.spent = (Number(state.reskill.spent) || 0) + paid;
      state.shift.paid = (Number(state.shift.paid) || 0) + paid;
    }
    log('Learned how the shaman moves points (' + (p.modifier || 'no modifier') + '). From now on queued skill shifts run by themselves.', 'good');
    if (state.shift && state.shift.status === 'semi') state.shift.status = 'freed';
    save();
  }
  // The shaman request for these points, in the learned format.
  function shamanPayload(tpl, from) {
    const total = sumObj(from);
    const sign = tpl.sign || -1;
    const map = {};
    for (const k of Object.keys(from)) if (from[k] > 0) map[k] = sign * from[k];
    const attrish = (key, v) => /attr/i.test(key) || (v && typeof v === 'object' && Object.keys(v).length && Object.keys(v).every((x) => !SKILL_ATTR[x] && SKILL_NAME[x]));
    const skillish = (key, v) => (v && typeof v === 'object' && Object.keys(v).length ? Object.keys(v).every((x) => SKILL_ATTR[x]) : /skill/i.test(key));
    const walk = (o) => {
      const out = {};
      for (const key of Object.keys(o)) {
        const v = o[key];
        if (v && typeof v === 'object') out[key] = attrish(key, v) ? {} : skillish(key, v) ? map : walk(v);
        else if (typeof v === 'number') out[key] = /attr/i.test(key) ? 0 : /skill/i.test(key) ? (v < 0 || (!v && sign < 0) ? -total : total) : v;
        else out[key] = v;
      }
      return out;
    };
    const data = walk(tpl.data || {});
    return { modifier: tpl.modifier, data: tpl.str === false ? data : JSON.stringify(data) };
  }
  // The helper script lets exactly these points through (and nothing else at the shaman).
  function setShamanPermit(from, ms) {
    try {
      if (window.TWAF) window.TWAF.shamanPermit = from ? { from: Object.assign({}, from), until: now() + (ms || 60000) } : null;
    } catch (e) {
      /* fine */
    }
  }
  function queueShift(p, by) {
    if (!p || !p.total) return false;
    state.shift = { from: Object.assign({}, p.from), to: Object.assign({}, p.to), total: p.total, at: now(), by, status: 'queued' };
    log('Skill shift queued (' + (by === 'auto' ? 'planned by the bot' : 'by you') + '): ' + moveText(p.from) + ' → ' + moveText(p.to) + '.', 'good');
    C.shiftWait = 0;
    save();
    return true;
  }
  function endShift(text, kind) {
    const sh = state.shift;
    if (sh) {
      if (!Array.isArray(state.shiftLog)) state.shiftLog = [];
      state.shiftLog.unshift({ at: now(), text });
      state.shiftLog = state.shiftLog.slice(0, 8);
    }
    state.shift = null;
    state.shiftLast = now();
    setShamanPermit(null);
    if (text) log(text, kind || 'good');
    if (sh && sh.reskill) reskillDayEnded();
    save();
  }
  // Free skill points that belong to a queued shift (freed at the shaman): {skill: n}.
  function shiftTargets(freeS) {
    const sh = state.shift;
    if (!sh || !(sh.status === 'semi' || sh.status === 'freed') || !(freeS > 0)) return {};
    const out = {};
    let left = freeS;
    for (const k of Object.keys(sh.to || {})) {
      const n = Math.min(left, Number(sh.to[k]) || 0);
      if (n > 0) {
        out[k] = n;
        left -= n;
      }
    }
    return out;
  }
  function shiftSpent(put) {
    const sh = state.shift;
    if (!sh) return;
    for (const k of Object.keys(put)) sh.to[k] = Math.max(0, (Number(sh.to[k]) || 0) - put[k]);
    // v2.0.6: points you freed at the shaman for a reskill day count once they are back in (the bot's own count theirs).
    if (sh.reskill && sh.byHand && state.reskill) state.reskill.done = (Number(state.reskill.done) || 0) + sumObj(put);
    if (!sumObj(sh.to)) endShift(sh.reskill ? reskillDayText(sh, sh.byHand) : 'Skill shift done: ' + moveText(sh.from) + ' moved at the shaman' + (sh.status === 'semi' ? ' (by hand)' : '') + '.');
    else if (sh.step && sh.status === 'freed' && sumObj(sh.from) > 0) sh.status = 'queued'; // a point put back late: go on
  }
  // Semi-automatic: open the shaman and say exactly what to click; the freed points are put back by the bot.
  function semiShift(sh, why) {
    if (sh.status !== 'semi') {
      sh.status = 'semi';
      sh.semiAt = now();
      sh.byHand = true;
      setShamanPermit(sh.from, 6 * 3600000);
      const w = openShaman();
      const rs = sh.reskill && state.reskill;
      // v2.0.6: a reskill day by hand: no new tasks for a while, so the queue is empty when you get to the shaman.
      if (rs) state.shiftDrain = state.shiftDrain || now();
      const budget = rs ? ' The shaman shows the price before you press OK: your reskill limit has $' + num(Math.max(0, rs.cap - rs.spent)) + ' left. It only works with nothing queued, so the bot adds no new tasks for up to ' + (Number(S().shamanDrainH) || 3) + ' h.' : '';
      log((rs ? 'One-time reskill, day ' + sh.day + ', one step for you' : 'Skill shift, one step for you') + (why ? ' (' + why + ')' : '') + ': ' + (w ? 'the shaman is open' : 'open Skills in the game and click the shaman (Indian symbol)') + '. Lower ' + moveText(sh.from) + ' and press OK (dollars only). The bot then puts the ' + sh.total + ' points into ' + moveText(sh.to) + ' by itself.' + budget, 'warn');
      save();
    }
    return false;
  }
  // v2.5.1: can the bot make the shaman call itself? Live: "SkillsWindow.butShamanOkClicked not found", so every shift
  // it planned waited for you at the shaman, and held up the queue (no new tasks, its waiting tasks cleared) meanwhile.
  const shamanByBot = () => !state.shamanNoAuto && S().shamanRun === 'auto' && !!shamanTpl();
  // v2.5.1: a shift the bot planned that only you can do at the shaman: an idea for you, nothing waits for it (no
  // cleared tasks, no empty-queue wait). The points you free go where it says; the idea ends after 12 hours.
  function hintShift(sh) {
    sh.status = 'semi';
    sh.semiAt = now();
    sh.byHand = true;
    sh.hint = true;
    state.shiftDrain = 0;
    setShamanPermit(sh.from, 12 * 3600000);
    log('Skill shift idea, one step for you whenever you like (the bot keeps working, nothing waits for it): with nothing queued, open Skills in the game and click the shaman (Indian symbol). Lower ' + moveText(sh.from) + ' and press OK (dollars only). The bot then puts the ' + sh.total + ' points into ' + moveText(sh.to) + ' by itself. The idea ends in 12 hours.', 'warn');
    save();
  }
  async function maybeShift() {
    const s = S();
    if (!s.autoSkills || s.dryRun || now() < (C.shiftWait || 0)) return false;
    C.shiftWait = now() + 10 * 60000;
    const every = Math.max(1, Number(s.shamanEveryH) || 24) * 3600000;
    // v2.0.6: a running one-time reskill queues its next day's points (and the bot's own shifts wait until it ends).
    if (reskillOn() && !state.shift && C.jobs && now() >= (Number(state.reskill.nextAt) || 0)) {
      const ov = await loadSkillOverview(true);
      if (!ov || ov.error) return false;
      reskillQueueDay();
    }
    if (!state.shift && s.shamanAuto && !reskillOn() && C.jobs && now() - (Number(state.shiftLast) || 0) >= every) {
      const ov = await loadSkillOverview(false);
      if (!ov || ov.error) return false;
      const p = shiftPlan(Number(s.shamanMaxPoints) || 5);
      if (p && p.total > 0 && p.gap >= Math.max(1, Number(s.shamanMinGap) || 3)) queueShift(p, 'auto');
      else state.shiftLast = now() - every + 6 * 3600000; // look again in 6 hours
    }
    const sh = state.shift;
    if (!sh) return false;
    if ((sh.status === 'semi' || sh.status === 'freed') && now() - (sh.semiAt || sh.at) > 12 * 3600000) {
      if (sh.hint) endShift('Skill shift idea ended: nothing was freed at the shaman in 12 hours (no work waited for it).', 'info');
      else endShift('Skill shift dropped: nothing was freed at the shaman in 12 hours (the bot plans a new one later).', 'warn');
      return false;
    }
    // v2.5.1: planned by the bot, and only you can do it at the shaman: an idea for you (also a shift queued by 2.5.0)
    if (sh.by === 'auto' && !sh.reskill && sh.status === 'queued' && !shamanByBot()) {
      hintShift(sh);
      return false;
    }
    if (sh.status !== 'queued') return false;
    // v2.0.5: the shaman only works with nothing queued ("Skills can only be changed when no assignments are
    // active!"). A due shift lets the queue run empty: no new tasks, nothing queued is touched; the shift goes the
    // moment the queue is empty (after a sleep, too). At most shamanDrainH hours, then 6 hours of normal work.
    const q = G.queue();
    if (q.length) {
      // v2.5.1: a shift the bot planned by itself goes only when the queue is empty by itself: nothing is cleared and
      // new tasks go on being added. Not empty at any look in shamanEveryH hours: dropped (planned again later).
      if (sh.by === 'auto' && !sh.reskill) {
        state.shiftDrain = 0;
        if (now() - (Number(sh.at) || 0) > every) {
          endShift('Skill shift skipped: the queue was not empty when the bot looked (it does not stop work for a shift it planned itself).', 'info');
          return false;
        }
        C.shiftWait = now() + 15000;
        return false;
      }
      // Only when the shift can be paid (price per point learned from the last one): else no reason to wait.
      const need = shiftCost(sh);
      if (need < 0 && sh.reskill) return reskillLimit(Number(state.shamanCost) || 0);
      if (need < 0 || (need > 0 && G.cash() < need)) {
        state.shiftDrain = 0;
        return false;
      }
      // v2.1.0: you had to empty the queue by hand for the shaman. Now the bot cancels its OWN tasks that have not
      // started (the energy comes back); the running one finishes; your own tasks are never touched.
      if (!state.shiftDrainCleared || now() - state.shiftDrainCleared > 30 * 60000) {
        state.shiftDrainCleared = now();
        if (await cancelOwnWaiting(q, 'for the shaman')) return false;
      }
      if (!state.shiftDrain) {
        state.shiftDrain = now();
        log('Skill shift (' + moveText(sh.from) + ' → ' + moveText(sh.to) + ') is due: the shaman only works with nothing queued, so no new tasks until the queue is done (nothing queued is touched).');
      } else if (now() - state.shiftDrain > Math.max(0.5, Number(s.shamanDrainH) || 3) * 3600000) {
        state.shiftDrain = 0;
        C.shiftWait = now() + 6 * 3600000;
        log('Skill shift: the queue did not run empty in ' + (Number(s.shamanDrainH) || 3) + ' h. Normal work for 6 hours, then it tries again.', 'warn');
        return false;
      }
      C.shiftWait = now() + 15000;
      return false;
    }
    const r = await runShift(sh);
    const s2 = state.shift;
    if (!s2 || !(s2.status === 'queued' || (s2.reskill && s2.status === 'semi'))) state.shiftDrain = 0;
    return r;
  }
  // v2.0.6: dollars a queued shift's shaman calls need on hand: 0 while the price is unknown, -1 when even one point
  // is over the limit (a shift's "dollars per shift", or what is left of the one-time reskill's limit).
  function shiftCost(sh) {
    const per = Number(state.shamanCost) || 0;
    if (!sh || sh.status !== 'queued' || !(per > 0)) return 0;
    if (sh.reskill) {
      const rs = state.reskill;
      const money = rs ? Number(rs.cap) - Number(rs.spent) : 0;
      if (!(per * RESKILL_MARGIN <= money)) return -1;
      return Math.ceil(Math.min(money, per * RESKILL_MARGIN * sumObj(sh.from)));
    }
    const maxCost = Math.max(0, Number(S().shamanMaxCost) || 0);
    if (per > maxCost) return -1;
    return Math.ceil(per * Math.min(sumObj(sh.from), Math.floor(maxCost / per)));
  }
  // v2.1.0: cancel the bot's own queued tasks that have not started (the running one goes on; yours stay).
  async function cancelOwnWaiting(q, why) {
    if (S().dryRun) return false;
    const list = q.filter((t, i) => isOwnTask(t) && !(i === 0 && taskStarted(t)) && tQueueId(t));
    if (!list.length) return false;
    const tasks = {};
    list.forEach((t, i) => (tasks[i] = { queueId: tQueueId(t), type: tType(t) }));
    let r;
    try {
      r = await ajax('call', 'task', 'cancel', { tasks });
    } catch (e) {
      r = { error: true, msg: e.message };
    }
    if (!r || r.error) {
      log('Could not clear the queue ' + why + ': ' + errText(r) + '. It waits for the tasks to finish instead.', 'warn');
      return false;
    }
    log('Cleared ' + list.length + ' waiting task' + (list.length > 1 ? 's' : '') + ' of the bot ' + why + ' (their energy comes back; ' + (q.length > list.length ? 'the running one finishes, yours stay' : 'nothing else was queued') + ').', 'good');
    reloadPage('refresh the queue after clearing it ' + why);
    return true;
  }
  // v2.0.5: cash a queued skill shift needs (0 while its price is unknown or over the limit).
  function shiftCashNeed() {
    return Math.max(0, shiftCost(state.shift));
  }
  // v2.0.5: a due skill shift waits for an empty queue: no new tasks meanwhile (none of yours or the bot's is removed).
  function shiftDraining() {
    const sh = state.shift;
    if (!state.shiftDrain || !sh || !(sh.status === 'queued' || (sh.reskill && sh.status === 'semi')) || (sh.by === 'auto' && !sh.reskill)) {
      state.shiftDrain = 0;
      return false;
    }
    if (now() - state.shiftDrain > (Math.max(0.5, Number(S().shamanDrainH) || 3) + 0.5) * 3600000) {
      state.shiftDrain = 0;
      C.shiftWait = now() + 6 * 3600000;
      log('Skill shift: still not done after waiting ' + (Number(S().shamanDrainH) || 3) + ' h. Normal work for 6 hours, then it tries again.', 'warn');
      return false;
    }
    return true;
  }
  async function runShift(sh) {
    const s = S();
    if (state.shamanNoAuto) return semiShift(sh, state.shamanNoAuto);
    const ov = await loadSkillOverview(true);
    if (!ov || ov.error) return false;
    const placed = placedPoints();
    for (const k of Object.keys(sh.from)) sh.from[k] = Math.min(Number(sh.from[k]) || 0, placed[k] || 0);
    for (const k of Object.keys(sh.from)) if (!sh.from[k]) delete sh.from[k];
    sh.total = sumObj(sh.from);
    if (!sh.total) {
      endShift('Skill shift dropped: those points are no longer there.', 'warn');
      return false;
    }
    // Dollars only, within the limit per shift; the price per point is learned from the last shift.
    const per = Number(state.shamanCost) || 0;
    const maxCost = Math.max(0, Number(s.shamanMaxCost) || 0);
    if (sh.reskill) {
      // v2.0.6: the one-time reskill: one point a call, each checked against what is left of your limit.
      const rs = state.reskill;
      if (!rs || rs.status !== 'running') {
        endShift('One-time reskill is not running: its queued day dropped.', 'warn');
        return false;
      }
      if (per > 0 && !(per * RESKILL_MARGIN <= rs.cap - rs.spent)) return reskillLimit(per);
    } else if (per > 0 && per * sh.total > maxCost) {
      const n = Math.floor(maxCost / per);
      if (n < 1) {
        logOnce('shamancost', 'Skill shift waits: one point costs ~$' + num(Math.round(per)) + ' at the shaman, over your limit of $' + num(maxCost) + ' a shift (the price drops over the days).', 'warn');
        C.shiftWait = now() + 6 * 3600000;
        state.shiftDrain = 0;
        return false;
      }
      let cut = sh.total - n;
      for (const k of Object.keys(sh.from).reverse()) {
        const d = Math.min(cut, sh.from[k]);
        sh.from[k] -= d;
        cut -= d;
        if (!sh.from[k]) delete sh.from[k];
      }
      sh.total = sumObj(sh.from);
    }
    const cashNeed = sh.step ? per * RESKILL_MARGIN : per * sh.total;
    if (per > 0 && G.cash() < cashNeed) {
      logOnce('shamancash', 'Skill shift waits for ~$' + num(Math.round(cashNeed)) + ' cash on hand.', 'warn');
      C.shiftWait = now() + 30 * 60000;
      state.shiftDrain = 0;
      return false;
    }
    const tpl = shamanTpl();
    if (s.shamanRun !== 'auto') return semiShift(sh, '');
    if (!tpl) return semiShift(sh, "the game's shaman request isn't known yet: after this one the bot does it by itself");
    if (sh.reskill && !(per > 0)) return semiShift(sh, "the shaman's price per point isn't known yet: the bot learns it from this one");
    // Untested request from the game's code: one point first, checked. v2.0.6: a reskill day goes one point a call.
    const probe = tpl.by === 'code' && !tpl.ok;
    let from = sh.from;
    if (probe || sh.step) {
      const k = Object.keys(sh.from)[0];
      from = { [k]: 1 };
    }
    const n = sumObj(from);
    const free0 = ov.freeS;
    const cash0 = G.cash();
    const pay = shamanPayload(tpl, from);
    setShamanPermit(from, 60000);
    C.ownShaman = true;
    let r;
    try {
      r = await ajax('call', 'skill', 'save_skill_changes', pay);
    } catch (e) {
      r = { error: true, msg: e.message };
    } finally {
      C.ownShaman = false;
    }
    if (!r || r.error) {
      const msg = errText(r);
      // v2.0.5: something got queued meanwhile: not a bad request, it waits for an empty queue again.
      if (/assignment|no (task|job)s? (are|is) active|while .*(work|task)|tasks? (are|is) (active|running)/i.test(msg)) {
        if (sh.by !== 'auto' || sh.reskill) state.shiftDrain = state.shiftDrain || now(); // v2.5.1: not for the bot's own plan
        C.shiftWait = now() + 15000;
        logOnce('shamanbusy', 'Skill shift waits for an empty queue (the shaman said: ' + msg + ').');
        return false;
      }
      // v2.0.6: the helper script said no (its allowShaman is off): not a bad request, nothing learned is dropped.
      if (/allowShaman|skill shift AutoFarm announces/i.test(msg)) {
        const text = 'The helper script blocks the shaman (' + msg + '). In its command box: set allowShaman on.';
        if (sh.reskill) {
          stopReskill('the helper script blocks the shaman: in its command box, set allowShaman on, then Go on');
          return false;
        }
        endShift(text, 'warn');
        return false;
      }
      if (MONEY_ONLY.test(msg)) {
        state.shamanNoAuto = 'the shaman asked for nuggets or bonds';
        log('The shaman wants nuggets or bonds: the bot never pays those. Shifts stay semi-automatic (' + msg + ').', 'warn');
        return semiShift(sh, state.shamanNoAuto);
      }
      if (probe) {
        tpl.triedSigns = (tpl.triedSigns || []).concat([tpl.sign]);
        if (tpl.triedSigns.length < 2) {
          tpl.sign = -tpl.sign;
          C.shiftWait = now() + 60000;
          return false;
        }
        tpl.bad = true;
      } else if (state.shamanTpl === tpl) tpl.bad = true;
      log('The shaman refused the shift (' + msg + ').', 'warn');
      return semiShift(sh, msg);
    }
    const ov2 = await loadSkillOverview(true);
    const freed = ov2 && !ov2.error ? ov2.freeS - free0 : 0;
    if (freed < n) {
      if (probe) tpl.bad = true;
      else if (state.shamanTpl === tpl) tpl.bad = true;
      return semiShift(sh, 'the shaman call came back without freeing the points');
    }
    if (probe) tpl.ok = true;
    let cash1 = G.cash();
    const rm = r.money != null ? r.money : r.msg && r.msg.money;
    if (rm != null && isFinite(Number(rm)) && Number(rm) < cash0) {
      cash1 = Number(rm);
      try {
        if (typeof Character.setMoney === 'function') Character.setMoney(cash1);
      } catch (e) {
        /* the top bar catches up */
      }
    }
    const paid = Math.max(0, cash0 - cash1);
    if (paid > 0) state.shamanCost = paid / n;
    if (sh.reskill && state.reskill) {
      state.reskill.done = (Number(state.reskill.done) || 0) + n;
      state.reskill.spent = (Number(state.reskill.spent) || 0) + paid;
      sh.paid = (Number(sh.paid) || 0) + paid;
    }
    // Put the freed points where the shift says.
    const put = {};
    let left = n;
    for (const k of Object.keys(sh.to)) {
      const m = Math.min(left, Number(sh.to[k]) || 0);
      if (m > 0) {
        put[k] = m;
        left -= m;
      }
    }
    for (const k of Object.keys(from)) {
      sh.from[k] -= from[k];
      if (!sh.from[k]) delete sh.from[k];
    }
    sh.total = sumObj(sh.from);
    let res;
    try {
      res = await ajax('call', 'skill', 'save_skill_changes', { modifier: 'add', data: JSON.stringify({ attribute_modifications: {}, skill_modifications: put, attribute_points_used: 0, skill_points_used: sumObj(put) }) });
    } catch (e) {
      res = { error: true, msg: e.message };
    }
    if (!res || res.error) {
      sh.status = 'freed'; // maybeSkills puts them there on its next round
      sh.semiAt = now();
      log('Shaman: ' + moveText(from) + ' freed' + (paid ? ' for $' + num(paid) : '') + '; putting them back failed (' + errText(res) + '), the next skill round does it.', 'warn');
      return true;
    }
    for (const k of Object.keys(put)) sh.to[k] = Math.max(0, (Number(sh.to[k]) || 0) - put[k]);
    C.skillOv = null;
    if (C.jobs) C.jobs.at = 0;
    if (sh.step) {
      // v2.0.6: a reskill day: the next point in a few seconds (no new tasks meanwhile), one log line for the day.
      if (sh.total > 0) {
        C.shiftWait = now() + 3000;
        state.shiftDrain = state.shiftDrain || now();
        save();
        return true;
      }
      noteExtra('skills', 'reskill day ' + sh.day + ': ' + moveText(sh.from0 || {}) + ' → ' + moveText(sh.to0 || {}));
      endShift(reskillDayText(sh, false));
      return true;
    }
    const text = 'Shaman: moved ' + moveText(from) + ' → ' + moveText(put) + (paid ? ' for $' + num(paid) : '') + '.';
    noteExtra('skills', 'shaman ' + moveText(from) + ' → ' + moveText(put));
    if (sh.total > 0) {
      log(text + ' The rest follows' + (probe ? ' (the request works: now all of it)' : '') + '.', 'good');
      C.shiftWait = now() + 30000;
    } else endShift(text);
    return true;
  }

  // ---------------------------------------------------------------- v2.0.6: the one-time reskill
  // You pick a build ('balanced' for the main, 'jobs' = jobs & quests first for the secondary) and a dollar limit for
  // the whole thing, and press Start. The bot moves your skill points there a day's points at a time (the shaman's
  // price rises with each point and drops again over the days) through the skill shift: nothing queued is touched, no
  // new tasks while the shaman works, dollars only (never nuggets or bonds), one point per call with the price checked
  // each time, never a point it expects to go past your limit. The build's weights are fixed when it starts, so it
  // ends; new points follow the same build from then on. Attribute points stay where they are.
  const RESKILL_MARGIN = 1.25; // the next point may cost up to this much more than the last one
  const RESKILL_EVERY = 24 * 3600000; // a day between days: the price drops again
  const reskillOn = () => !!(state.reskill && state.reskill.status === 'running');
  // v2.1.0: points per shaman visit: all of them (0, the default) or reskillPerDay a day
  const reskillChunk = () => (Number(S().reskillPerDay) > 0 ? Number(S().reskillPerDay) : 9999);
  const reskillPaceText = () => (Number(S().reskillPerDay) > 0 ? Number(S().reskillPerDay) + ' points a day' : 'all in one go');
  function reskillBuild() {
    const b = S().reskillBuild;
    if (b === 'balanced' || b === 'jobs') return b;
    return 'jobs'; // v2.1.0: the helper character's spread works for you: the same build for the main character's one-time restructure
  }
  const reskillLabel = (b) => (b === 'jobs' ? 'jobs & quests first' : 'balanced');
  // The whole move for a build, from your skills now: {from, to, total, gap, notes} (null without your skills).
  function reskillPlan(build) {
    return shiftPlan(9999, build || reskillBuild());
  }
  // v2.1.1: you said "set it up": the main character's one-time restructure starts by itself once (jobs & quests first, all at
  // once, at most $10,000, dollars only), as soon as your skills and the job list are read. Only on the main
  // character, only once; stopping it on the Skills tab works as always.
  const RESTRUCTURE_ARM = { id: '', player: 0, build: 'jobs', cap: 0 }; // off in the public version
  async function armRestructure() {
    if (Number(Character.playerId) !== RESTRUCTURE_ARM.player || isHelperChar() || S().dryRun || state.restructureArmed === RESTRUCTURE_ARM.id || reskillOn()) return false;
    if (!C.jobs || now() < (C.armWait || 0)) return false;
    C.armWait = now() + 10 * 60000;
    const ov = await loadSkillOverview(false);
    if (!ov || ov.error) return false;
    S().reskillMaxCost = RESTRUCTURE_ARM.cap;
    S().reskillBuild = RESTRUCTURE_ARM.build;
    S().reskillPerDay = 0;
    const why = startReskill(RESTRUCTURE_ARM.build, RESTRUCTURE_ARM.cap);
    if (!why || /nothing to move/.test(why)) {
      state.restructureArmed = RESTRUCTURE_ARM.id;
      if (why) log('One-time restructure: ' + why + '.', 'good');
      save();
      return !why;
    }
    logOnce('armwait', 'One-time restructure waits: ' + why + '.');
    return false;
  }
  function startReskill(build, cap) {
    const b = build === 'jobs' || build === 'balanced' ? build : reskillBuild();
    const limit = Math.floor(Number(cap) || 0);
    if (reskillOn()) return 'a one-time reskill is already running';
    if (!C.skillOv || !C.jobs) return 'your skills and the job list are not read yet';
    if (!(limit > 0)) return 'set the dollar limit for the whole reskill first';
    const w = shiftWeights(b);
    const p = shiftPlan(9999, b, w);
    if (!p || !p.total) return 'nothing to move: your points already sit where this build wants them';
    if (state.shift) endShift('Skill shift replaced by the one-time reskill.', 'warn');
    state.reskill = { build: b, w, total: p.total, from: p.from, to: p.to, done: 0, cap: limit, spent: 0, at: now(), nextAt: 0, day: 0, status: 'running' };
    Object.assign(S(), { skillFocus: b, autoSkills: true });
    C.shiftWait = 0;
    log('One-time reskill started (' + reskillLabel(b) + '): up to ' + p.total + ' points, ' + moveText(p.from) + ' → ' + moveText(p.to) + '. ' + reskillPaceText() + ', dollars only, at most $' + num(limit) + ' in all. New points follow the same build.', 'good');
    save();
    return '';
  }
  // Go on after the limit or a stop, with a new limit for the whole reskill (what is spent already counts).
  function resumeReskill(cap) {
    const rs = state.reskill;
    if (!rs || rs.status === 'running' || rs.status === 'done') return 'no paused reskill';
    const limit = Math.floor(Number(cap) || 0);
    if (!(limit > Number(rs.spent))) return 'the limit for the whole reskill must be above the $' + num(rs.spent) + ' already spent';
    if (!C.skillOv) return 'your skills are not read yet';
    const p = shiftPlan(9999, rs.build, rs.w);
    if (!p || !p.total) {
      finishReskill();
      return '';
    }
    Object.assign(rs, { cap: limit, total: rs.done + p.total, status: 'running', nextAt: 0 });
    Object.assign(S(), { skillFocus: rs.build, autoSkills: true });
    C.shiftWait = 0;
    log('One-time reskill goes on: ' + p.total + ' points left, at most $' + num(limit) + ' in all ($' + num(rs.spent) + ' spent so far).', 'good');
    save();
    return '';
  }
  function stopReskill(why) {
    const rs = state.reskill;
    if (!rs || rs.status !== 'running') return false;
    rs.status = 'stopped';
    rs.endAt = now();
    const text = 'One-time reskill stopped' + (why ? ' (' + why + ')' : '') + ': ' + rs.done + ' of ' + rs.total + ' points moved for $' + num(rs.spent) + '. Points freed and not put back yet go where your build says.';
    if (state.shift && state.shift.reskill) endShift(text, 'warn');
    else log(text, 'warn');
    save();
    return true;
  }
  function reskillLimit(per) {
    const rs = state.reskill;
    if (!rs) return false;
    rs.status = 'limit';
    rs.endAt = now();
    const text = 'One-time reskill paused at your dollar limit: ' + rs.done + ' of ' + rs.total + ' points moved for $' + num(rs.spent) + ' of $' + num(rs.cap) + (per > 0 ? ' (the next point costs about $' + num(Math.round(per)) + ')' : '') + '. To go on, raise the limit on the Skills tab and press Go on.';
    if (state.shift && state.shift.reskill) endShift(text, 'warn');
    else log(text, 'warn');
    save();
    return false;
  }
  function finishReskill() {
    const rs = state.reskill;
    if (!rs) return false;
    rs.status = 'done';
    rs.endAt = now();
    log('One-time reskill done (' + reskillLabel(rs.build) + '): ' + rs.done + ' points moved for $' + num(rs.spent) + '. New points keep following this build.', 'good');
    noteExtra('skills', 'reskill done: ' + rs.done + ' points for $' + num(rs.spent));
    save();
    return false;
  }
  // A reskill day is over (done, dropped or cut short): the next one in a day, or the end.
  function reskillDayEnded() {
    const rs = state.reskill;
    if (!rs || rs.status !== 'running') return;
    if (rs.done >= rs.total) {
      finishReskill();
      return;
    }
    rs.nextAt = now() + RESKILL_EVERY;
  }
  function reskillDayText(sh, byHand) {
    const rs = state.reskill || { done: 0, total: 0, spent: 0, cap: 0 };
    return 'One-time reskill, day ' + sh.day + (byHand ? ' (by hand)' : '') + ': moved ' + moveText(sh.from0 || {}) + ' → ' + moveText(sh.to0 || {}) + (sh.paid ? ' for $' + num(sh.paid) : '') + '. In all: ' + rs.done + ' of ' + rs.total + ' points, $' + num(rs.spent) + ' of $' + num(rs.cap) + '.';
  }
  // The next day's points, planned from your skills now against the build fixed at the start.
  function reskillQueueDay() {
    const rs = state.reskill;
    const left = Math.max(0, rs.total - rs.done);
    if (!left) return finishReskill();
    const per = Number(state.shamanCost) || 0;
    if (per > 0 && !(per * RESKILL_MARGIN <= rs.cap - rs.spent)) return reskillLimit(per);
    const p = shiftPlan(Math.min(left, reskillChunk()), rs.build, rs.w);
    if (!p || !p.total) return finishReskill();
    rs.day = (Number(rs.day) || 0) + 1;
    state.shift = { from: Object.assign({}, p.from), to: Object.assign({}, p.to), total: p.total, at: now(), by: 'reskill', status: 'queued', reskill: true, step: true, day: rs.day, from0: Object.assign({}, p.from), to0: Object.assign({}, p.to), paid: 0 };
    C.shiftWait = 0;
    log('One-time reskill, day ' + rs.day + ': ' + moveText(p.from) + ' → ' + moveText(p.to) + ' (' + rs.done + ' of ' + rs.total + ' points moved so far, $' + num(rs.spent) + ' of $' + num(rs.cap) + ' spent). It goes once the queue is empty.', 'good');
    save();
    return true;
  }

  // ---- v1.9.7: spare clothes and weapons for sale (extra copies, and older pieces no set uses)
  function gearInUse() {
    const used = new Set();
    const add = (ids) => (ids || []).forEach((id) => used.add(baseId(id)));
    add(Object.values(state.defaultWear || {}));
    add(Object.values(G.wearNow()));
    if (!noDuels()) add(bestSetFor(duelWeights()));
    add(bestSetFor(parseSkills(S().adventureSkills)));
    add(bestSetFor(parseSkills(S().buildSkills)));
    for (const n of Object.keys(state.presets || {})) add(Object.values(state.presets[n] || {}));
    if (C.quests) for (const q of C.quests.list) for (const r of q.reqs) if (r.itemId) add([r.itemId]);
    const jobIds = new Set(Object.values(R().jobs).map((e) => e.j));
    G.queue().forEach((t) => tJobId(t) && jobIds.add(tJobId(t)));
    keyJobs().forEach((x) => jobIds.add(x.j.id));
    Array.from(jobIds).slice(0, 20).forEach((id) => add(bestGear(id)));
    return used;
  }
  // [{base, itemId, name, count, price (the shop pays), why, ready}] - ready once held spareHoldDays.
  function gearSellCandidates(all) {
    const s = S();
    if (s.sellSpareGear !== 'market' && s.sellSpareGear !== 'shop') return [];
    if (!state.spareSeen || typeof state.spareSeen !== 'object') state.spareSeen = {};
    const used = gearInUse();
    const worn = G.wearNow();
    const wornBases = new Set(Object.values(worn).map(baseId));
    const reserve = questReserve();
    const wishes = helperWishes();
    const keep = state.keepItems || {};
    const hold = Math.max(Number(s.spareHoldDays) || 0, isHelperChar() ? 3 : 0) * 86400000;
    const out = [];
    const seenNow = {};
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it || !it.type || it.type === 'yield' || WEAR_SLOTS.indexOf(it.type) < 0) continue;
      const b = baseId(x.itemId);
      if (keepItem(it) || keep[b] || reserve[b] || wishes[b]) continue;
      // set pieces: their bonus is worth more than the price. v2.4.0: but a second copy of one that can't be upgraded is spare
      let setN = -1;
      if (it.set || it.set_id) {
        if (upgradeable(it)) continue;
        setN = x.count + (wornBases.has(b) ? 1 : 0) - 1;
        if (setN <= 0) continue;
      }
      if (Number(it.level) > G.level()) continue; // for later
      const price = Number(it.sell_price) || 0;
      if (!(price > 0)) continue; // can't be sold
      let n;
      let why;
      if (setN >= 0) {
        n = Math.min(setN, x.count);
        why = 'extra copy of a set piece (it can\'t be upgraded)';
      } else if (wornBases.has(b)) {
        n = x.count;
        why = 'you wear one';
      } else if (used.has(b)) {
        n = x.count - 1;
        why = 'extra copy';
      } else {
        const cur = G.item(worn[it.type]);
        const newer = !cur || Number(it.level || 0) > Number(cur.level || 0);
        n = newer ? x.count - 1 : x.count;
        why = newer ? 'extra copy' : 'older than your ' + strip(cur.name) + ', no set uses it';
      }
      const upKeep = upSpare(x); // v2.2.0: copies an upgrade needs are not spare
      if (upKeep !== null) n = Math.min(n, upKeep);
      if (n <= 0) continue;
      seenNow[b] = state.spareSeen[b] || now();
      const ready = now() - seenNow[b] >= hold;
      if (!ready && !all) continue;
      out.push({ base: b, itemId: x.itemId, name: strip(it.name), count: n, price, inv: x.inv, gear: true, why, ready, shopPrice: Number(it.price) || 0, type: it.type });
    }
    state.spareSeen = seenNow;
    return out.sort((a, b) => b.price * b.count - a.price * a.count);
  }
  // ---- v2.2.0: item upgrades. Three identical items of the same upgrade level combine into one item a level higher, up
  // to level 5 (Inventory -> "Upgrade Items"; a worn piece has to come off first). Items that need a level under 20 can't
  // be upgraded, except the donkey and grey rags. Level 1 adds at least +1 to each of the item's skills and attributes,
  // then each level 10 % of the base. An item's id carries its level (base id x 1000 + level).
  // The bot keeps the copies an upgrade needs, buys missing ones at the home-town shops (dollars, within the limits)
  // and says when three are ready. Upgrading costs dollars or nuggets depending on the item, so the last click is
  // yours: the bot records what the game sends when you upgrade, so a later version can take that step too.
  const UP_MAX = 5;
  const upLevel = (id) => (Number(id) >= 100000 ? Number(id) % 1000 : 0);
  function upgradeable(it) {
    if (!it || !it.type || it.type === 'yield' || WEAR_SLOTS.indexOf(it.type) < 0 || keepItem(it)) return false;
    if (it.upgradeable === false || it.upgradeable === 0) return false;
    if (it.upgradeable === true || it.upgradeable === 1) return true;
    return Number(it.level) >= 20 || /donkey|grey rags/i.test(strip(it.name || ''));
  }
  // The copies you own of an item, by upgrade level (bag and worn), and what they are worth in level-0 copies.
  function upCopies(base) {
    const out = { levels: {}, worn: -1, equiv: 0 };
    for (const x of G.bagItems())
      if (baseId(x.itemId) === base) {
        const l = upLevel(x.itemId);
        out.levels[l] = (out.levels[l] || 0) + x.count;
      }
    for (const id of Object.values(G.wearNow()))
      if (baseId(id) === base) {
        const l = upLevel(id);
        out.levels[l] = (out.levels[l] || 0) + 1;
        out.worn = l;
      }
    for (const l of Object.keys(out.levels)) out.equiv += out.levels[l] * Math.pow(3, Number(l));
    return out;
  }
  const upTarget = () => Math.max(1, Math.min(UP_MAX, Number(S().upgradeTarget) || 1));
  // The pieces worth upgrading, with what you have and what is missing (cached 10 min: the best sets take a while).
  function upgradeTargets(fresh) {
    const s = S();
    if (!s.upgradeOn) return [];
    if (!fresh && C.upT && now() - C.upT.at < 10 * 60000) return C.upT.list;
    const bases = new Set();
    const consider = (id) => {
      if (id && upgradeable(G.item(fullId(baseId(id))))) bases.add(baseId(id));
    };
    Object.values(G.wearNow()).forEach(consider);
    if (s.upgradeKeep === 'all') G.bagItems().forEach((x) => consider(x.itemId));
    else
      try {
        gearInUse().forEach((b) => consider(b));
      } catch (e) {
        /* the worn pieces at least */
      }
    const target = upTarget();
    const need = Math.pow(3, target);
    const list = [];
    for (const b of bases) {
      const it = G.item(fullId(b)) || {};
      const c = upCopies(b);
      let ready = -1;
      for (let l = 0; l < target; l++)
        if ((c.levels[l] || 0) >= 3) {
          ready = l;
          break;
        }
      const top = Math.max(0, ...Object.keys(c.levels).map(Number));
      list.push({ base: b, name: strip(it.name || 'item ' + b), type: it.type, level: Number(it.level) || 0, price: Number(it.price) || 0, levels: c.levels, worn: c.worn, equiv: c.equiv, need, missing: top >= target ? 0 : Math.max(0, need - c.equiv), ready, top });
    }
    list.sort((a, b) => (b.ready >= 0 ? 1 : 0) - (a.ready >= 0 ? 1 : 0) || a.missing * a.price - b.missing * b.price);
    C.upT = { at: now(), list };
    return list;
  }
  // How many of a bag entry may be sold without eating into the copies an upgrade needs (null: not an upgrade piece).
  function upSpare(x) {
    const t = upgradeTargets().find((e) => e.base === baseId(x.itemId));
    if (!t) return null;
    return Math.max(0, Math.floor((t.equiv - t.need) / Math.pow(3, upLevel(x.itemId))));
  }
  // What the home-town tailor, gunsmith and general store sell: {base: {win, itemId, price}} (read hourly).
  async function upShopStock(h) {
    if (C.upShops && C.upShops.town === h.id && now() - C.upShops.at < 3600000) return C.upShops.map;
    const map = {};
    for (const win of SHOP_WINDOWS) {
      let r;
      try {
        r = await ajax('mode', win + '&town_id=' + h.id, '', {});
      } catch (e) {
        continue;
      }
      if (!r || r.error) continue;
      for (const x of r.trader_inv || []) {
        const id = Number(x && x.item_id);
        if (!id || upLevel(id)) continue;
        const it = G.item(id) || {};
        const price = Math.ceil((Number(it.price) || 0) * (r.charge != null ? Number(r.charge) || 1 : 1));
        if (price > 0 && (!map[baseId(id)] || price < map[baseId(id)].price)) map[baseId(id)] = { win, itemId: fullId(baseId(id)), price };
      }
    }
    C.upShops = { at: now(), town: h.id, map };
    return map;
  }
  // In the home town, hourly: buy the missing copies (cheapest first) that the shops sell, within the limits.
  async function maybeUpgradeBuy() {
    const s = S();
    if (!s.upgradeOn || s.dryRun) return false;
    const h = G.homeTown();
    if (!h || !G.inHomeTown() || now() - (state.upBuyAt || 0) < 3600000) return false;
    state.upBuyAt = now();
    const targets = upgradeTargets(true);
    upgradeNotice(targets);
    if (!s.upgradeBuy) return false;
    const want = targets.filter((t) => t.missing > 0 && t.missing <= 8 && t.level <= G.level());
    if (!want.length) return false;
    const shops = await upShopStock(h);
    let did = 0;
    for (const t of want) {
      const sh = shops[t.base];
      if (!sh) continue;
      const day = dayCount('upbuy');
      for (let i = 0; i < t.missing; i++) {
        if (sh.price > (Number(s.upgradeBuyMax) || 0) || day.n + sh.price > (Number(s.upgradeDayMax) || 0) || sh.price > marketBudget() || G.cash() < sh.price) {
          if (sh.price > (Number(s.upgradeBuyMax) || 0)) logOnce('upcap' + t.base, t.name + ' costs $' + num(sh.price) + ' at the ' + sh.win.replace('building_', '') + ', over the upgrade limit of $' + num(Number(s.upgradeBuyMax) || 0) + ' a piece (Items tab → Upgrades).', 'warn');
          break;
        }
        let b;
        try {
          b = await ajax('call', sh.win, 'buy', { item_id: sh.itemId, town_id: h.id, last_inv_id: G.lastInvId() });
        } catch (e) {
          b = { error: true, msg: e.message };
        }
        if (!b || b.error || b.expressoffer) {
          log('Could not buy ' + t.name + ' for an upgrade: ' + (b && b.expressoffer ? 'not standing in the town' : errText(b)), 'warn');
          break;
        }
        try {
          if (b.changes && typeof Bag.updateChanges === 'function') Bag.updateChanges(b.changes);
          if (typeof Character.setMoney === 'function' && b.money != null && isFinite(Number(b.money))) Character.setMoney(Number(b.money));
        } catch (e) {
          /* the top bar catches up on the next reload */
        }
        spend(sh.price);
        day.n += sh.price;
        did++;
        log('Bought ' + t.name + ' at the ' + sh.win.replace('building_', '') + ' for $' + num(sh.price) + ' (for an upgrade: ' + Math.min(t.need, t.equiv + i + 1) + ' of ' + t.need + ').', 'good');
        noteExtra('market', 'Bought ' + t.name + ' $' + num(sh.price) + ' (upgrade copy)');
      }
    }
    // v2.4.0: what the shops don't sell: a market offer up to upgradeMarketMax a piece, else a buy order at that price
    const cap = Number(s.upgradeMarketMax) || 0;
    if (cap > 0) {
      C.upT = null;
      for (const t of upgradeTargets(true).filter((x) => x.missing > 0 && x.missing <= 8 && x.level <= G.level() && !shops[x.base]).slice(0, 3)) {
        const e = { base: t.base, itemId: fullId(t.base), need: t.missing, quests: ['an upgrade of ' + t.name], cap };
        if (await buyFromMarket(e)) did++;
        else if (await placeBuyOrder(e, h)) did++;
      }
    }
    if (did) {
      C.upT = null;
      upgradeNotice(upgradeTargets(true));
      save();
    }
    return did > 0;
  }
  // v2.4.0: the upgrade itself, for dollars only. The game charges dollars or nuggets; your own upgrade showed dollars
  // taken from the cash on hand. The price is estimated from the upgrades seen (dollars paid / shop price / new level,
  // the highest one seen), and the bot upgrades only with at least twice that in cash. A minute later it checks the
  // nuggets; if they ever dropped, automatic upgrades stop for good.
  const nugNow = () => {
    try {
      const n = Number(Character.nuggets);
      return isFinite(n) ? n : null;
    } catch (e) {
      return null;
    }
  };
  function upCostRatio() {
    let best = 0;
    for (const u of (state.upgLearn && state.upgLearn.upgrades) || []) {
      const id = Number(u.params && u.params.item_id) || 0;
      const lv = upLevel(id) + Math.max(1, Number(u.params && u.params.upgrade_amount) || 1);
      const price = Number((G.item(fullId(baseId(id))) || {}).price) || 0;
      const paid = (Number(u.cash0) || 0) - (Number(u.cash1) || 0);
      if (price > 0 && paid > 0 && !(u.nug0 != null && u.nug1 != null && u.nug1 < u.nug0)) best = Math.max(best, paid / (price * lv));
    }
    return best;
  }
  function upNuggetCheck() {
    const p = state.upgPending;
    if (!p || now() - p.at < 60000) return;
    const n1 = nugNow();
    if (p.nug0 != null && n1 != null && n1 < p.nug0) {
      state.upgAutoOff = 'nuggets went from ' + p.nug0 + ' to ' + n1 + ' after upgrading ' + p.name;
      S().upgradeAuto = false;
      log('Automatic upgrades STOPPED for good: ' + state.upgAutoOff + '. Upgrade by hand from now on, and send Copy diagnostics.', 'error');
    }
    state.upgPending = null;
    save();
  }
  async function maybeUpgradeAuto() {
    const s = S();
    if (!s.upgradeOn || !s.upgradeAuto || s.dryRun || state.upgAutoOff || G.level() < 20) return false;
    upNuggetCheck();
    if (state.upgPending || state.upgAutoOff || now() - (C.upAutoAt || 0) < 10 * 60000) return false;
    C.upAutoAt = now();
    const ratio = upCostRatio();
    const nug0 = nugNow();
    if (!state.upAutoTried || typeof state.upAutoTried !== 'object') state.upAutoTried = {};
    for (const t of upgradeTargets(true)) {
      if (t.ready < 0) continue;
      const lvl = t.ready;
      const key = t.base + ':' + lvl;
      if (now() - (Number(state.upAutoTried[key]) || 0) < 6 * 3600000) continue;
      if (!ratio) {
        logOnce('upnoratio', 'Ready to upgrade ' + t.name + ': the bot does it by itself once it has seen one upgrade of yours (it learns the price from it).', 'warn');
        return false;
      }
      if (nug0 == null) {
        logOnce('upnonug', 'Automatic upgrades wait: the nugget count cannot be read, so the bot cannot check that no nuggets are spent.', 'warn');
        return false;
      }
      const inBag = G.bagItems().filter((x) => baseId(x.itemId) === t.base && upLevel(x.itemId) === lvl).reduce((a, x) => a + x.count, 0);
      if (inBag < 3) {
        logOnce('upworn' + key, 'Ready to upgrade ' + t.name + ', but one of the 3 is worn: it goes when 3 are in the bag (or take it off and upgrade it yourself).', 'warn');
        continue;
      }
      const price = Number(t.price) || 0;
      if (!(price > 0)) continue;
      const est = Math.ceil(ratio * price * (lvl + 1));
      if (est > (Number(s.upgradeCostMax) || 0)) {
        logOnce('upcost' + key, 'Upgrading ' + t.name + ' to level ' + (lvl + 1) + ' costs about $' + num(est) + ', over the limit of $' + num(Number(s.upgradeCostMax) || 0) + ' (Items tab → Upgrades). Yours to do by hand.', 'warn');
        continue;
      }
      if (G.cash() < est * 2 + 50) {
        logOnce('upcash' + key, 'Upgrading ' + t.name + ' waits for cash: about $' + num(est) + ', and it upgrades only with $' + num(est * 2 + 50) + ' on hand, so the game takes dollars.', 'warn');
        continue;
      }
      if (dayCount('upcost').n + est > (Number(s.upgradeDayMax) || 0)) continue;
      state.upAutoTried[key] = now();
      const cash0 = G.cash();
      let r;
      C.upBot = true;
      try {
        r = await ajax('call', 'item_upgrade', 'upgrade', { item_id: fullId(t.base) + lvl, upgrade_amount: 1 });
      } catch (e) {
        r = { error: true, msg: e.message };
      } finally {
        C.upBot = false;
      }
      if (!r || r.error) {
        log('Could not upgrade ' + t.name + ': ' + errText(r), 'warn');
        continue;
      }
      state.upgPending = { at: now(), nug0, cash0, name: t.name, lvl: lvl + 1, est };
      dayCount('upcost').n += est;
      log('Upgraded ' + t.name + ' to level ' + (lvl + 1) + ' (about $' + num(est) + ' from your cash; the nuggets are checked in a minute).', 'good');
      noteExtra('items', 'Upgraded ' + t.name + ' to level ' + (lvl + 1));
      C.upT = null;
      save();
      return true; // one at a time: the bag catches up first
    }
    return false;
  }
  // A log line (once) for every piece with 3 copies of one level.
  function upgradeNotice(list) {
    for (const t of list || [])
      if (t.ready >= 0) logOnce('upready' + t.base + ':' + t.ready, 'Ready to upgrade: 3× ' + t.name + (t.ready ? ' (level ' + t.ready + ')' : '') + ' → level ' + (t.ready + 1) + '. Inventory → "Upgrade Items"' + (t.worn === t.ready ? ' (take off the one you wear first)' : '') + '. The game shows the price: dollars or nuggets.', 'good');
  }
  const upAutoText = () => {
    const s = S();
    if (state.upgAutoOff) return 'Automatic upgrades are stopped: ' + state.upgAutoOff + '.';
    if (!s.upgradeAuto) return 'Automatic upgrades are off.';
    const r = upCostRatio();
    return r ? 'Automatic upgrades: on, dollars only (about ' + r.toFixed(1) + '× the shop price per level, learned from your upgrades; only with twice that in cash).' : 'Automatic upgrades start once the bot has seen one upgrade of yours (it learns the price from it).';
  };
  const upLevelsText = (lv) => Object.keys(lv).sort().map((l) => lv[l] + '×' + (Number(l) ? ' level ' + l : '')).join(', ');
  function upgradesText() {
    const list = upgradeTargets(true);
    if (!S().upgradeOn) return 'Upgrades are off (Items tab → Upgrades).';
    if (!list.length) return 'No upgradeable gear in use (items that need a level under 20 cannot be upgraded).';
    return upAutoText() + '\nUpgrades up to level ' + upTarget() + ' (' + Math.pow(3, upTarget()) + ' copies):\n' + list.slice(0, 20).map((t) => (t.ready >= 0 ? 'READY ' : '') + t.name + ': ' + upLevelsText(t.levels) + (t.missing ? ' · ' + t.missing + ' more needed' : ' · enough') + (C.upShops && C.upShops.map[t.base] ? ' · $' + num(C.upShops.map[t.base].price) + ' at the ' + C.upShops.map[t.base].win.replace('building_', '') : '')).join('\n');
  }
  // Watch the game's own upgrade window: what it loads and what your upgrade sends and gets back (never sent by the
  // bot itself). Shown in Copy diagnostics, so the last click can be automated once it is known (dollars only).
  function watchUpgrade() {
    if (typeof Ajax === 'undefined') return false;
    const nug = () => {
      try {
        const n = Number(Character.nuggets);
        return isFinite(n) ? n : null;
      } catch (e) {
        return null;
      }
    };
    const record = (kind, params, resp, cash0, nug0, byBot) => {
      try {
        if (!state.upgLearn || typeof state.upgLearn !== 'object') state.upgLearn = {};
        const sample = (o) => JSON.stringify(o === undefined ? null : o).slice(0, 2500);
        if (kind === 'index') state.upgLearn.index = { at: now(), keys: resp && typeof resp === 'object' ? Object.keys(resp).slice(0, 30) : [], sample: sample(resp) };
        else {
          const e = { at: now(), params, resp: sample(resp), cash0, cash1: G.cash(), nug0, nug1: nug(), by: byBot ? 'bot' : 'you' };
          state.upgLearn.upgrades = [e].concat(state.upgLearn.upgrades || []).slice(0, 5);
          if (!byBot) log('Saw your item upgrade (item ' + (params && params.item_id) + '): cash $' + num(cash0) + ' → $' + num(e.cash1) + (nug0 != null ? ', nuggets ' + nug0 + ' → ' + e.nug1 : '') + '. Send Copy diagnostics once, so a later version can do this step for you (dollars only).', 'good');
          C.upT = null;
        }
        save();
      } catch (e) {
        /* never in the game's way */
      }
    };
    const wrap = (name) => {
      const orig = Ajax[name];
      if (typeof orig !== 'function' || orig.__twafUp) return;
      const w = function (win, action, params, cb) {
        try {
          if (String(win) === 'item_upgrade' && typeof cb === 'function') {
            const args = Array.prototype.slice.call(arguments);
            const kind = String(action) === 'upgrade' ? 'upgrade' : 'index';
            const cash0 = G.cash();
            const nug0 = nug();
            const p = Object.assign({}, params || {});
            const byBot = !!C.upBot; // v2.4.0
            args[3] = function (resp) {
              try {
                return cb.apply(this, arguments);
              } finally {
                setTimeout(() => record(kind, p, resp, cash0, nug0, byBot), 1500);
              }
            };
            return orig.apply(this, args);
          }
        } catch (e) {
          /* pass it on as it was */
        }
        return orig.apply(this, arguments);
      };
      w.__twafUp = true;
      w.__orig = orig;
      Ajax[name] = w;
    };
    wrap('remoteCall');
    wrap('remoteCallMode');
    return true;
  }

  // v2.4.0: recipes nothing needs: another profession's (not in your profession's list), or ones you already know.
  // Your own profession's recipes you don't know yet stay (Learn recipes learns them).
  function recipeSellCandidates() {
    if (!S().sellRecipes) return [];
    const prof = Number(G.professionId()) || 0;
    const mine = RECIPES[prof] ? new Set(RECIPES[prof].map(baseId)) : null;
    const known = new Set(((C.craft && C.craft.recipes) || []).filter((r) => r.learned).map((r) => baseId(r.id)));
    const keep = state.keepItems || {};
    const out = [];
    for (const x of G.bagItems()) {
      const it = x.item;
      if (!it || it.type !== 'recipe') continue;
      const b = baseId(x.itemId);
      if (keep[b] || keepItem(it)) continue;
      const rp = Number(it.profession_id || it.profession || 0) || 0;
      const foreign = rp && prof ? rp !== prof : mine ? !mine.has(b) : false;
      const learned = known.has(b);
      if (!foreign && !learned) continue;
      const price = Number(it.sell_price) || 0;
      if (!(price > 0)) continue;
      out.push({ base: b, itemId: x.itemId, name: strip(it.name), count: x.count, price, inv: x.inv, gear: true, recipe: true, why: foreign ? 'a recipe for another profession' : 'a recipe you already know', ready: true, shopPrice: Number(it.price) || 0, type: it.type });
    }
    return out.sort((a, b) => b.price * b.count - a.price * a.count);
  }

  // Gear goes to the shop when the market isn't worth it, or its listing ran out.
  function gearForShop(x) {
    if (S().sellSpareGear === 'shop') return true;
    const prev = state.listed && state.listed[x.base];
    return !!prev && (prev.shop || now() - prev.at > (prev.days || 2) * 86400000 + 3600000);
  }
  const shopOf = (type) => (/^(right_arm|left_arm)$/.test(type) ? 'building_gunsmith' : /^(head|neck|body|belt|pants|foot)$/.test(type) ? 'building_tailor' : 'building_general');
  function setSellPermit(x, count, total) {
    try {
      if (window.TWAF) window.TWAF.sellPermit = x ? { item_id: Number(x.itemId), count, min: Math.ceil(x.price * count), total, until: now() + 60000 } : null;
    } catch (e) {
      /* fine */
    }
  }

  // ---------------------------------------------------------------- the plan ahead (Status tab)
  // What the bot will do next, in order, without doing it: at the quest giver you are walking to, crafting, then
  // the tasks for the free queue slots, planned exactly the way the bot plans them for real.
  function planAhead() {
    const out = [];
    if (!C.jobs || !C.quests || !G.ready()) return out;
    const snap = JSON.stringify({ idx: state.idx, objState: state.objState, wayTrip: state.wayTrip, reqRuns: state.reqRuns, visits: state.visits, unknownTries: state.unknownTries, blacklist: state.blacklist, questArea: state.questArea || null });
    const motRuns = Object.assign({}, C.motRuns);
    C.quiet = true;
    try {
      const q = G.queue().slice();
      const yours = userTasks(q).length;
      if (yours && S().waitForMyTasks) out.push('First your own ' + yours + ' task' + (yours > 1 ? 's' : '') + ' (the bot waits for them)');
      const tr = state.trip;
      if (tr) {
        const home = G.homeTown();
        const secs = home ? wayTime(home, tr) : NaN;
        const line = (tr.bank ? 'walk home, bank everything, then ' : '') + 'walk to ' + tr.name + (isFinite(secs) ? ' (~' + fmtDur(Math.round(secs)) + ' from home)' : '') + ', doing jobs on the way; there: turn in and accept quests';
        if (tr.phase !== 'wait' || tr.when === 'now' || !G.automation()) {
          out.push('Trip (' + tripPhaseText(tr) + '): ' + line);
          return out;
        }
        out.push('When the automation bonus ends: ' + line);
      }
      // 1. at the quest giver you are walking to (or standing at)
      const gw = state.giverWalk;
      const end = queueEndPos(q);
      const walking = !!(gw && q.some((t) => tType(t) === 'walk') && end && end.x === gw.x && end.y === gw.y);
      const givers = walking ? [{ key: gw.key, x: gw.x, y: gw.y, name: gw.name }] : !q.length ? giversHere() : [];
      for (const g of givers) {
        const done = C.quests.list.filter((x) => x.finishable && (x.employer === g.key || (x.employerAt && x.employerAt.x === g.x && x.employerAt.y === g.y)));
        out.push((walking ? 'When you arrive at ' : 'At ') + g.name + ': ' + (done.length ? 'turn in ' + done.map((x) => '"' + x.title + '"').join(', ') + ', then ' : '') + 'accept the quests offered there');
      }
      // 2. crafting (instant)
      if (S().autoCraft && C.craft) {
        const reserve = questReserve();
        for (const r of craftTargets().concat(feederRecipes())) {
          let n = Infinity;
          for (const x of r.resources) n = Math.min(n, Math.floor((G.bagCount(x.itemId) - (reserve[x.base] || 0)) / x.count));
          if (isFinite(n) && n >= 1 && !r.onCooldown) out.push('Craft ' + Math.min(n, 50) + '× ' + r.productName);
        }
      }
      // 3. the next tasks
      let energy = G.energy();
      const slots = queueSlots();
      const start = q.length;
      for (let i = 0; i < 12 && (q.length < slots || q.length === start); i++) {
        const p = planNext(q);
        if (p.kind === 'job' || p.kind === 'build') {
          if (energy < p.cost) {
            out.push('Sleep in the hotel (energy ' + energy + ', next needs ' + p.cost + ')');
            break;
          }
          energy -= p.cost;
          out.push((p.kind === 'build' ? 'Build: ' : '') + p.why);
          q.push(
            p.kind === 'build'
              ? { type: 'build', data: { x: p.x, y: p.y, duration: p.duration }, wayData: { x: p.x, y: p.y } }
              : { type: 'job', __mat: !!p.material, data: { job: { id: p.jobId }, duration: p.duration, x: p.x, y: p.y }, wayData: { x: p.x, y: p.y } }
          );
          if (p.kind === 'job') C.motRuns[p.jobId] = (C.motRuns[p.jobId] || 0) + (MOT_LOSS[p.durKey] || 0);
          if (p.onWay && state.wayTrip) state.wayTrip.used += Number(p.wayCost) || 0;
          if (p.reqKey && state.reqRuns[p.reqKey] && typeof state.reqRuns[p.reqKey] === 'object') state.reqRuns[p.reqKey].n++;
          if (p.objective) objState(p.objective).runs++;
          continue;
        }
        if (p.kind === 'giver' || p.kind === 'town' || p.kind === 'goto' || p.kind === 'visit') out.push('Walk: ' + p.why);
        else if (p.kind === 'finish') out.push('Turn in: ' + p.why);
        else if (p.kind === 'sleep') out.push('Sleep: ' + p.why);
        else if (p.why) out.push(p.why);
        break;
      }
      if (S().duelNpc) out.push('NPC duels in town when HP ≥ ' + S().duelMinHpPct + '% (up to ' + S().duelNpcPerDay + ' a day)');
    } catch (e) {
      out.push('(could not plan ahead: ' + e.message + ')');
    } finally {
      C.quiet = false;
      Object.assign(state, JSON.parse(snap));
      C.motRuns = motRuns;
    }
    return out;
  }

  // ---------------------------------------------------------------- v1.9.6 advisor: what is worth your energy now
  // Reward XP of a quest, when the quest log carries it (looked up loosely: the reward format isn't confirmed live).
  function questRewardXp(id) {
    const raw = C.quests && (C.quests.raw || []).find((x) => Number(x && x.id) === Number(id));
    if (!raw) return 0;
    let best = 0;
    const walk = (o, d) => {
      if (!o || d > 5) return;
      if (Array.isArray(o)) return o.forEach((x) => walk(x, d + 1));
      if (typeof o !== 'object') return;
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (/^(exp|experience|xp)$/i.test(k) && Number(v) > 0) best = Math.max(best, Number(v));
        else if (/reward|experience|exp/i.test(k) && typeof v === 'string') {
          const m = strip(v).match(/([\d,.]+)\s*(?:xp|experience)/i);
          if (m) best = Math.max(best, Number(m[1].replace(/[,.]/g, '')) || 0);
        } else if (typeof v === 'object') walk(v, d + 1);
      }
    };
    walk(raw.questRewards || raw.rewards || raw.reward || raw, 0);
    return best;
  }
  // Every way to spend energy, by XP per energy (and $ per energy): [{key, label, xpE, cashE, detail, act}].
  function adviceOptions() {
    const out = [];
    if (!C.jobs || !G.ready()) return out;
    const q = G.queue();
    const from = queueEndPos(q) || G.position();
    const xpTop = topJobs(from, 'xp', 1)[0];
    if (xpTop) out.push({ key: 'xp', label: 'XP grind', xpE: xpTop.xp, cashE: xpTop.money, detail: xpTop.job.name + ' ' + fmtDur(xpTop.d.duration) + (isFinite(xpTop.walk) ? ', ' + fmtDur(Math.round(xpTop.walk)) + ' away' : ''), act: 'xp' });
    const mTop = topJobs(from, 'money', 1)[0];
    if (mTop) out.push({ key: 'money', label: 'Money farm', xpE: mTop.xp, cashE: mTop.money, detail: mTop.job.name + ' ' + fmtDur(mTop.d.duration), act: 'money' });
    if (C.build && C.build.target && (C.build.durs || []).length) {
      const d = C.build.durs[C.build.durs.length - 1];
      const e = buildEnergy(d.secs);
      if (e > 0 && d.xp > 0) out.push({ key: 'build', label: 'Town construction', xpE: d.xp / e, cashE: 0, detail: C.build.target.name + ' ' + fmtDur(d.secs) + (C.build.points < 0 && !(state.buildXp && state.buildXp.status === 'ok') ? ' (your construction labor points are below 0: XP not sure)' : '') });
    }
    // Quest work: the next stop the bot would take, and what finishing those quests pays when the log says.
    if (C.quests) {
      const snap = JSON.stringify({ questArea: state.questArea || null, reqRuns: state.reqRuns, unknownTries: state.unknownTries, visits: state.visits });
      const quiet = C.quiet;
      C.quiet = true;
      let r = null;
      try {
        r = planQuests(q.slice(), from);
      } catch (e) {
        r = null;
      } finally {
        C.quiet = quiet;
        Object.assign(state, JSON.parse(snap));
      }
      // Stops that finish a quest, and the quests whose open steps are all jobs / items (the ones the bot can finish).
      const closing = ((r && r.cands) || []).filter((c) => c.closes);
      const finishable = C.quests.list.filter((x) => !state.excludedQuests[x.id] && x.reqs.some((y) => !y.solved) && x.reqs.every((y) => y.solved || y.kind === 'item' || y.kind === 'job'));
      const seen = new Set(finishable.map((x) => x.id));
      const rewardXp = finishable.reduce((a, x) => a + questRewardXp(x.id), 0);
      const energy = closing.reduce((a, c) => a + (c.energyNeed || c.cost || 0), 0);
      const jobXp = closing.reduce((a, c) => a + (c.kind === 'job' && c.runs ? c.runs * ((C.jobs.byId[c.jobId] || { durs: [] }).durs.find((d) => d.duration === c.duration) || { xp: 0 }).xp : 0), 0);
      const plan = r && r.plan;
      if (plan) {
        const e = Math.max(1, energy || plan.energyNeed || plan.cost || 1);
        out.push({
          key: 'quests',
          label: 'Quest work',
          xpE: (rewardXp + jobXp) / e,
          cashE: 0,
          detail: seen.size + ' quest' + (seen.size === 1 ? '' : 's') + ' can be finished' + (energy ? ' for ~' + Math.round(energy) + ' energy' : '') + (rewardXp ? ', rewards ~' + num(rewardXp) + ' XP' : ' (reward XP not in the quest log: counted as 0)') + '. Next: ' + plan.why,
          act: 'quests',
          unknownReward: !rewardXp,
        });
      } else out.push({ key: 'quests', label: 'Quest work', xpE: 0, cashE: 0, detail: 'nothing a job can do right now (far trips, fort battles and the like wait)', act: 'quests' });
    }
    const npc = C.npcScan && (C.npcScan.list || []).find((x) => x.j && x.j.ok);
    if (npc && !noDuels()) out.push({ key: 'npc', label: 'NPC duels', xpE: npc.j.perE, cashE: 0, detail: npc.name + ' (level ' + npc.lv + ', ~' + Math.round(npc.j.p * 100) + '% to win), in a town' });
    const pd = C.duelScan && (C.duelScan.list || []).find((x) => x.j && x.j.ok);
    if (pd && !noDuels()) out.push({ key: 'pduel', label: 'Player duels', xpE: pd.j.perE, cashE: 0, detail: pd.name + ' (duel level ' + pd.dl + ', ~' + Math.round(pd.j.p * 100) + '%' + (pd.bounty ? ', bounty $' + num(pd.bounty) : '') + (pd.j.cash ? ', wins have paid ~$' + num(pd.j.cash) : '') + ')' });
    return out.sort((a, b) => b.xpE - a.xpE);
  }
  // What really happened (report): XP per energy of each job done, per hour overall, and the duels.
  function adviceMeasured() {
    const rep = R();
    const jobs = Object.values(rep.jobs || {})
      .filter((e) => e.e > 0)
      .map((e) => ({ name: G.jobName(e.j) + ' ' + fmtDur(e.d), n: e.n, xpE: e.xp / e.e, xp: e.xp }))
      .sort((a, b) => b.xp - a.xp)
      .slice(0, 6);
    const d = duelHist();
    const pd = d.filter((x) => x.kind === 'player' && x.won != null).slice(-20);
    const nd = d.filter((x) => x.kind === 'npc' && x.won != null && !(x.xp > duelXpMax())).slice(-20);
    const sum = (l, f) => l.reduce((a, x) => a + (Number(f(x)) || 0), 0);
    return {
      xp6: xpRate(6),
      xp24: xpRate(24),
      jobs,
      pduels: pd.length ? { n: pd.length, won: pd.filter((x) => x.won).length, xp: sum(pd, (x) => x.xp) / pd.length, cash: sum(pd, (x) => x.cash) / pd.length } : null,
      nduels: nd.length ? { n: nd.length, won: nd.filter((x) => x.won).length, xp: sum(nd, (x) => x.xp) / nd.length } : null,
    };
  }
  // The headline: the best use of energy now, compared with what the bot is doing.
  function adviceVerdict(opts) {
    const s = S();
    const doing = levelUpOn() ? 'Level up mode' : farmMode() === 'xp' ? 'XP farm' : farmMode() === 'money' ? 'Money farm' : 'Quests first';
    const best = opts[0];
    if (!best || !(best.xpE > 0)) return { text: 'Not enough data yet: let it run a little (jobs, quests and duels are measured as they happen).', doing };
    const xp = opts.find((o) => o.key === 'xp');
    const qw = opts.find((o) => o.key === 'quests');
    const lines = [];
    let pick = best;
    // Quests unlock the next quests and their rewards are often missing from the log: they win close calls.
    // Unknown rewards (not in the log): quests still win when they're at least half as good; known: within 30 %.
    if (qw && qw.xpE > 0 && best.key !== 'quests' && qw.xpE >= best.xpE * (qw.unknownReward ? 0.5 : 0.7)) pick = qw;
    lines.push('<b>Best now: ' + esc(pick.label) + '</b> (~' + pick.xpE.toFixed(1) + ' XP per energy' + (pick.cashE ? ', $' + pick.cashE.toFixed(1) + ' per energy' : '') + ').');
    if (pick !== best) lines.push(esc(best.label) + ' pays more per energy right now (' + best.xpE.toFixed(1) + '), but quest work finishes quests (rewards, the next quests in the chain): ' + (qw.unknownReward ? 'their reward XP isn\'t in the quest log, so they are counted as 0.' : 'within 30 %.'));
    else if (qw && qw.xpE > 0 && pick.key !== 'quests') lines.push('Quest work pays ' + qw.xpE.toFixed(1) + ' XP per energy' + (qw.unknownReward ? ' (job XP only: the quest log doesn\'t say the rewards)' : '') + ': ' + esc(best.label) + ' beats it for now (the buttons below switch); quests stay first again when you press Quests first.');
    if (xp && pick.key === 'quests' && xp.xpE > 0) lines.push('When the quests run out, the XP grind (' + esc(xp.detail) + ', ' + xp.xpE.toFixed(1) + ' XP per energy) is next.');
    const npc = opts.find((o) => o.key === 'npc');
    const pd = opts.find((o) => o.key === 'pduel');
    if ((npc || pd) && xp && Math.max(npc ? npc.xpE : 0, pd ? pd.xpE : 0) > xp.xpE) lines.push('Duels beat the best job right now: Level up mode (or Duels tab → Hunt) takes them.');
    if (s.duelPlayers && pd && xp && pd.xpE < xp.xpE * 0.5) lines.push('Player duels pay half of the best job or less at the moment.');
    return { text: lines.join(' '), doing, pick };
  }

  // ---------------------------------------------------------------- report: what happened while you were away
  function newReport() {
    return { since: now(), runMs: 0, level0: G.level(), xp0: G.xp(), cash0: G.cash(), skill0: G.professionSkill(), deposited: 0, fees: 0, town: 0, quests: [], accepted: [], jobs: {}, items: {}, bagSeen: {}, crafted: {}, sold: {}, soldMoney: 0, sleeps: 0, sleepMs: 0 };
  }
  function R() {
    if (!state.report || typeof state.report !== 'object' || !state.report.since) state.report = newReport();
    return state.report;
  }
  // XP at which a level starts (tw-cli calcLowerExp; checked: level 22 starts at 12,012).
  const levelStart = (l) => {
    let sq = 0;
    for (let k = 1; k <= l; k++) sq += k * k;
    return Math.floor((sq + 10 * (l + 1) - 21) * 3);
  };
  function levelLine(rep) {
    const xp = G.xp();
    const lv = G.level();
    if (xp == null || !lv) return '';
    const goal = Math.max(lv + 1, Number(S().levelGoal) || 30);
    const next = levelStart(lv + 1);
    const g = levelStart(goal);
    const hours = rep ? (now() - rep.since) / 3600000 : 0;
    const rate = rep && rep.xp0 != null && hours > 0.5 ? (xp - rep.xp0) / hours : 0;
    return 'Level ' + (lv + 1) + ' in ' + num(Math.max(0, next - xp)) + ' XP · level ' + goal + ' in ' + num(Math.max(0, g - xp)) + ' XP' + (rate > 0 ? ' (~' + num(rate) + ' XP/h: ~' + fmtSpan(((g - xp) / rate) * 3600000) + ')' : '');
  }
  const noteQuest = (title) => R().quests.push({ t: now(), title });
  const noteAccepted = (title, from) => R().accepted.push({ t: now(), title, from: from || '' });

  // Counts the tasks that finished: a task that left the queue after its end time was done (one you cancelled
  // early is not counted). Works across page reloads.
  // The construction test: XP when it starts (at the head of the queue) and when it is done.
  function watchBuildTest(q) {
    const bx = state.buildXp;
    if (!bx || bx.status !== 'testing') return;
    const i = q.findIndex((t) => tQueueId(t) === bx.qid);
    if (i === 0 && bx.xp0 == null) bx.xp0 = G.xp();
    if (i >= 0) return;
    if (bx.xp0 == null || G.xp() == null) {
      state.buildXp = { status: now() - bx.at > 12 * 3600000 ? 'no' : '' }; // not seen running: try again later
      return;
    }
    const got = G.xp() - bx.xp0;
    const ok = got >= Math.max(1, 0.4 * bx.expect);
    state.buildXp = { status: ok ? 'ok' : 'no', got, at: now() };
    log(ok ? 'Construction pays XP with your labor points below 0 (+' + got + ' XP for the test run): it is now part of the XP grind.' : 'The construction test run gave no XP (+' + got + '), so construction stays off until your construction labor points are above 0.', ok ? 'good' : 'warn');
  }
  function trackQueue(q) {
    watchBuildTest(q);
    const rep = R();
    if (!state.track || typeof state.track !== 'object') state.track = {};
    const tr = state.track;
    const seen = new Set();
    const ms = (v) => (Number(v) ? (Number(v) < 1e12 ? Number(v) * 1000 : Number(v)) : 0);
    for (const t of q) {
      const id = tQueueId(t);
      if (!id) continue;
      seen.add(String(id));
      const d = (t && t.data) || {};
      tr[id] = { k: tType(t), j: tJobId(t), d: tDuration(t), b: d.building_key || d.building || d.title || '', done: ms(d.date_done), start: ms(d.date_start) || (tr[id] && tr[id].start) || 0 };
      // A walk to a quest giver (yours or the bot's): on arrival the bot turns in and accepts there.
      const post = (t && t.post) || {};
      if (tType(t) === 'walk' && (post.type === 'questgiver' || d.type === 'questgiver')) {
        const at = tPos(t);
        const key = String(post.unitId || d.unitId || d.employer || '');
        if (at && key) state.giverWalk = { key, x: at.x, y: at.y, name: strip(d.title || '') || key, at: now() };
      }
    }
    for (const id of Object.keys(tr)) {
      if (seen.has(id)) continue;
      const x = tr[id];
      delete tr[id];
      const finished = !x.done || now() >= x.done - 90000;
      if (x.k === 'job' && finished) {
        const key = x.j + ':' + x.d;
        const e = rep.jobs[key] || (rep.jobs[key] = { j: x.j, d: x.d, n: 0, e: 0, xp: 0 });
        e.n++;
        const jd = C.jobs && C.jobs.byId[x.j];
        const dd = jd && jd.durs.find((v) => v.duration === x.d);
        if (dd) {
          e.e += dd.cost;
          e.xp += dd.xp;
          dayCount('ework').n += Number(dd.cost) || 0; // v2.0.7: the day's energy on work (the duel budget)
        }
      } else if (x.k === 'build' && finished) {
        dayCount('ework').n += Math.ceil((12 * (Number(x.d) || 0)) / 3600); // construction: 12 energy an hour
        if (!rep.built) rep.built = {};
        const name = (C.build && C.build.list.find((b) => b.key === x.b) || {}).name || x.b || 'construction';
        const e = rep.built[name] || (rep.built[name] = { n: 0, secs: 0 });
        e.n++;
        e.secs += x.d || 0;
      } else if (/sleep/.test(x.k)) {
        rep.sleeps++;
        if (x.start) rep.sleepMs += Math.max(0, Math.min(now(), x.done || now()) - x.start);
      }
    }
  }
  // Items your quests, crafting, stock list or the jobs you did can bring.
  function trackedBases() {
    const set = new Set();
    if (C.quests) C.quests.list.forEach((qq) => qq.reqs.forEach((r) => r.itemId && set.add(baseId(r.itemId))));
    (state.materials || []).forEach((m) => set.add(baseId(m.id)));
    if (C.craft) C.craft.recipes.forEach((r) => r.learned && r.resources.forEach((x) => set.add(x.base)));
    const jobIds = new Set(Object.values(R().jobs).map((e) => e.j));
    G.queue().forEach((t) => jobIds.add(tJobId(t)));
    jobIds.forEach((id) => {
      const jd = C.jobs && C.jobs.byId[id];
      if (jd) jd.durs.forEach((d) => d.items.forEach((i) => set.add(i.base)));
    });
    return set;
  }
  // Items found: every rise of a product's count in the bag (clothes swapped by auto-equip don't count).
  function trackBag() {
    const rep = R();
    const counts = new Map();
    const listed = G.bagItems();
    for (const x of listed) counts.set(baseId(x.itemId), (counts.get(baseId(x.itemId)) || 0) + x.count);
    for (const b of trackedBases()) if (!counts.has(b)) counts.set(b, G.bagCount(b));
    if (listed.length) for (const k of Object.keys(rep.bagSeen)) if (!counts.has(Number(k))) counts.set(Number(k), 0);
    for (const [b, c] of counts) {
      const it = G.item(b);
      if (it && it.type && it.type !== 'yield' && WEAR_SLOTS.indexOf(it.type) >= 0) continue;
      const prev = rep.bagSeen[b];
      if (prev != null && c > prev) bump(rep.items, b, c - prev);
      rep.bagSeen[b] = c;
    }
  }
  // Quest steps only you can do right now.
  function needsYou() {
    const out = [];
    if (!C.quests) return out;
    for (const quest of C.quests.list) {
      if (state.excludedQuests[quest.id]) continue;
      if (quest.finishable && !canTakeReward(quest)) out.push('"' + quest.title + '": pick the reward and turn it in');
      for (const r of quest.reqs) {
        if (r.solved) continue;
        if (r.kind === 'wear') {
          if (!S().marketBuyQuest) out.push('"' + quest.title + '": ' + r.info);
        }
        else if (r.kind === 'other') {
          const go = r.info.match(/^Go to (.+)$/i);
          if ((go && findPlace(go[1])) || /^(Resolve|Accept):|^Reached level/i.test(r.info)) continue;
          out.push('"' + quest.title + '": ' + r.info);
        } else if (r.kind === 'job') {
          const j = C.jobs && C.jobs.byId[r.jobId];
          if (j && !j.doable) out.push('"' + quest.title + '": ' + r.info + ' (not enough labor points yet)');
        }
      }
    }
    return out;
  }
  // The report as sections: [{h, lines}].
  function reportSections() {
    const rep = R();
    const out = [];
    const head = [];
    head.push('Since ' + fmtWhen(rep.since) + ' (' + fmtSpan(now() - rep.since) + (rep.runMs ? ', bot running ' + fmtSpan(rep.runMs) : '') + ')');
    const lv = G.level();
    let line = 'Level ' + rep.level0 + (lv !== rep.level0 ? ' → ' + lv + ' (+' + (lv - rep.level0) + ')' : '');
    const xp = G.xp();
    if (xp != null && rep.xp0 != null && xp >= rep.xp0) line += ' · XP +' + num(xp - rep.xp0);
    head.push(line);
    const ll = levelLine(rep);
    if (ll) head.push(ll);
    if (G.professionId()) head.push((PROFESSION[G.professionId()] || 'Profession') + ' skill ' + rep.skill0 + (G.professionSkill() !== rep.skill0 ? ' → ' + G.professionSkill() : ''));
    const earned = G.cash() + rep.deposited + rep.fees + rep.town - rep.cash0;
    head.push('Cash $' + num(rep.cash0) + ' → $' + num(G.cash()) + (earned > 0 ? ' · ≈ $' + num(earned) + ' earned' : '') + ' · $' + num(rep.deposited) + ' banked' + (rep.fees ? ' (fees $' + num(rep.fees) + ')' : '') + (rep.town ? ' · $' + num(rep.town) + ' to the town treasury' : '') + (rep.soldMoney ? ' · items sold for ~$' + num(rep.soldMoney) : ''));
    out.push({ h: 'Summary', lines: head });
    const t = (x) => (now() - rep.since > 20 * 3600000 ? fmtWhen(x.t) : new Date(x.t).toTimeString().slice(0, 5));
    if (rep.quests.length) out.push({ h: 'Quests turned in (' + rep.quests.length + ')', lines: rep.quests.map((x) => t(x) + ' ' + x.title) });
    if (rep.accepted.length) out.push({ h: 'New quests (' + rep.accepted.length + ')', lines: rep.accepted.map((x) => t(x) + ' ' + x.title + (x.from ? ' (' + x.from + ')' : '')) });
    const jobs = Object.values(rep.jobs).sort((a, b) => b.n - a.n);
    if (jobs.length) {
      const runs = jobs.reduce((a, e) => a + e.n, 0);
      const energy = jobs.reduce((a, e) => a + e.e, 0);
      out.push({ h: 'Jobs done (' + runs + ' runs, ' + num(energy) + ' energy)', lines: jobs.map((e) => G.jobName(e.j) + ' ' + fmtDur(e.d) + ' ×' + e.n) });
    }
    const items = Object.keys(rep.items).sort((a, b) => rep.items[b] - rep.items[a]);
    if (items.length) out.push({ h: 'Items found', lines: [items.map((b) => G.itemName(Number(b)) + ' +' + rep.items[b]).join(', ')] });
    const crafted = Object.keys(rep.crafted);
    if (crafted.length) out.push({ h: 'Crafted', lines: [crafted.map((k) => k + ' ×' + rep.crafted[k]).join(', ')] });
    const sold = Object.keys(rep.sold);
    if (sold.length) out.push({ h: 'Sold', lines: [sold.map((k) => k + ' ×' + rep.sold[k]).join(', ')] });
    if (rep.duels && rep.duels.won + rep.duels.lost) out.push({ h: 'NPC duels', lines: [rep.duels.won + ' won, ' + rep.duels.lost + ' lost' + (rep.duels.xp ? ', +' + num(rep.duels.xp) + ' XP' : '')] });
    const built = Object.keys(rep.built || {});
    if (built.length) out.push({ h: 'Town construction', lines: built.map((k) => k + ': ' + rep.built[k].n + ' run' + (rep.built[k].n > 1 ? 's' : '') + (rep.built[k].secs ? ', ' + fmtSpan(rep.built[k].secs * 1000) : '')) });
    if (rep.sleeps) out.push({ h: 'Sleep', lines: ['Slept ' + rep.sleeps + ' time' + (rep.sleeps > 1 ? 's' : '') + (rep.sleepMs ? ', ' + fmtSpan(rep.sleepMs) + ' in all' : '')] });
    const ex = rep.extra || {};
    const exNames = { skills: 'Skill points', market: 'Market and shops', items: 'Items used', duels: 'Player duels', bounties: 'Bounty hunting', fights: 'Quest fights', town: 'Town invites' };
    for (const k of Object.keys(exNames)) if (ex[k] && ex[k].length) out.push({ h: exNames[k] + ' (' + ex[k].length + ')', lines: ex[k].map((x) => t(x) + ' ' + x.text) });
    const you = needsYou();
    if (you.length) out.push({ h: 'Needs you', lines: you });
    return out;
  }
  const reportText = () => reportSections().map((sec) => sec.h + '\n' + sec.lines.map((l) => '  ' + l).join('\n')).join('\n');

  // ---------------------------------------------------------------- main loop
  let busy = false;
  let lastPlanText = '';
  const pageLoadedAt = now();

  async function ensureData() {
    await loadJobs();
    await loadMap();
    const q = G.queue();
    // A task finished: the bag and quest log changed, re-read quests before planning the next step
    // (at most every 20 s, so a queue of 15 s jobs doesn't re-read it on every single run).
    if (q.length < C.lastQueueLen && now() - C.lastQuestKick > 20000 && C.quests) {
      C.quests.at = 0;
      C.lastQuestKick = now();
    }
    C.lastQueueLen = q.length;
    const needQuests = S().questPriority || state.chain.some((o) => o.type === 'quests');
    if (needQuests) await loadQuests();
    if (S().buildTown && G.homeTown() && typeof TaskBuild !== 'undefined' && now() - (C.buildTry || 0) > 30 * 60000) {
      C.buildTry = now();
      try {
        await loadBuild();
      } catch (e) {
        logOnce('builderr', 'Could not read the town hall: ' + e.message, 'warn');
      }
    }
  }

  // When a sleep at the front of the queue should end. Quest work waiting (and smart wake on): as soon as there is
  // enough for it (energy ≥ questWakeEnergy and HP ≥ questWakeHpPct). Otherwise the full wake levels.
  function wakeTarget(head) {
    const s = S();
    const full = (isOwnTask(head) && state.sleepWake) || { e: s.wakeEnergyPct, h: s.wakeHpPct };
    // v2.4.0: a quest step wants a sleep ("Slept: 0/1"): this one runs to the full wake levels
    if (C.quests && C.quests.list.some((q) => !state.excludedQuests[q.id] && q.reqs.some((r) => !r.solved && /^slept\b/i.test(r.info || '')))) return { e: full.e, h: full.h, why: 'a quest step wants a full sleep' };
    // XP or money farm (Level up mode): up as soon as there is energy for a few runs of the best job and the HP
    // is clear of the sleep level (duels still wait for their own HP level).
    if (s.smartWake && farmMode() !== 'quests' && C.jobs) {
      let cost = 0;
      try {
        const top = topJobs(G.position(), farmMode() === 'money' ? 'money' : 'xp', 1)[0];
        cost = top ? Number(top.d.cost) || 0 : 0;
      } catch (e) {
        cost = 0;
      }
      const need = Math.max(Number(s.questWakeEnergy) || 0, cost * 3);
      return {
        e: Math.min(full.e, Math.ceil((100 * need) / Math.max(1, G.maxEnergy()))),
        h: Math.min(full.h, Math.max(Number(s.questWakeHpPct) || 0, s.hpSleepPct + 10)),
        why: farmMode() === 'money' ? 'the money farm' : 'the XP farm',
      };
    }
    if (!s.smartWake || !C.jobs) return { e: full.e, h: full.h, why: '' };
    let r = null;
    if (s.questPriority && C.quests) {
      try {
        r = planQuests([], G.position());
      } catch (e) {
        r = null;
      }
    }
    if (!r || !r.plan) {
      // v2.0.5: no quest work waiting: up for the XP grind (the backup) once there is energy for a good stretch of it
      // (wakeGrindPct) and the HP is clear of the sleep level, not at the full wake levels.
      const g = Math.max(0, Math.min(100, Number(s.wakeGrindPct) || 0));
      if (!g) return { e: full.e, h: full.h, why: '' };
      return {
        e: Math.min(full.e, Math.max(g, Math.ceil((100 * (Number(s.questWakeEnergy) || 0)) / Math.max(1, G.maxEnergy())))),
        h: Math.min(full.h, Math.max(Number(s.questWakeHpPct) || 0, s.hpSleepPct + 20, 30)),
        why: 'the XP grind (no quest work waiting)',
      };
    }
    // v2.1.3: up once there is energy to fill the queue with that work (or to finish the step, if less), not for a
    // single run: live it woke at 21/150 for "~72 energy" of work, queued one job and went back to bed (a reload and
    // a hotel trip each time).
    const run = Number(r.plan.cost) || 0;
    const step = Number(r.plan.energyNeed) || run;
    const fill = run * Math.max(1, queueSlots());
    const need = Math.max(Number(s.questWakeEnergy) || 0, run, Math.min(step, fill || step));
    return {
      e: Math.min(full.e, Math.ceil((100 * need) / Math.max(1, G.maxEnergy()))),
      h: Math.min(full.h, Math.max(Number(s.questWakeHpPct) || 0, s.hpSleepPct + 5)), // never wake straight back into a sleep
      why: 'quest work waiting: ' + r.plan.why,
    };
  }

  // A sleep is at the front of the queue (yours, if you allowed waking it, or the bot's): wake when rested enough.
  async function handleSleep(head) {
    const t = wakeTarget(head);
    let e = pct(G.energy(), G.maxEnergy());
    let h = pct(G.health(), G.maxHealth());
    state.lastProgress = now();
    // Out of bed sooner: a health item (and, with "energy items first", an energy item) up to the wake level.
    // One item every few minutes at most; the smallest that is enough.
    if (S().useItems && !S().dryRun && !(e >= t.e && h >= t.h)) {
      let used = false;
      if (h < t.h) used = (await useBar('hp', Math.ceil((t.h / 100) * G.maxHealth()), 'Out of bed sooner')) || used;
      if (!used && e < t.e && S().energyFirst) used = (await useBar('energy', Math.ceil((t.e / 100) * G.maxEnergy()), 'Out of bed sooner')) || used;
      if (used) {
        e = pct(G.energy(), G.maxEnergy());
        h = pct(G.health(), G.maxHealth());
      }
    }
    if (e >= t.e && h >= t.h) {
      if (t.why) log('Waking up early for ' + t.why + '.');
      await wakeUp(head);
      return;
    }
    setPlanText((isOwnTask(head) ? 'Sleeping' : 'Your sleep') + ': waking at energy ≥ ' + t.e + '% and HP ≥ ' + t.h + '% (now ' + e + '% / ' + h + '%)' + (t.why ? ' · ' + t.why : ''));
  }

  // Saloon quests are turned in from any town: do it right away when standing in one (also while sleeping at
  // home). This does not touch the task queue.
  async function turnInHere() {
    const s = S();
    if (!s.autoFinishQuests || !C.quests || !inTown()) return false;
    const quest = C.quests.list.find((x) => x.finishable && !x.employerAt && !state.excludedQuests[x.id] && canTakeReward(x) && now() - (state.finishTried[x.id] || 0) >= 30 * 60000);
    if (!quest) return false;
    await finishQuest(quest);
    return true;
  }

  // In a town: pick up new quests from its saloon, at most hourly and while the quest log has room (one slot is
  // kept free for follow-ups). Repeatable quests only if you allow them. This does not touch the task queue.
  async function acquireQuests(force) {
    const s = S();
    if (!s.acquireQuests || !C.quests || (!force && !inTown())) return false;
    if (!force && now() - (state.lastAcquire || 0) < 3600000) return false;
    state.lastAcquire = now();
    if (s.dryRun) {
      logOnce('dry', '[dry run] would look for new quests in the saloon');
      return false;
    }
    const cap = Number(C.quests.capacity) || 30;
    let room = cap - C.quests.list.length - 1;
    if (room <= 0) {
      logOnce('qfull', 'Quest log is full (' + C.quests.list.length + '/' + cap + '): not picking up new quests.');
      return false;
    }
    let r;
    try {
      r = await ajax('mode', 'building_quest', '', {});
    } catch (e) {
      return false;
    }
    if (!r || r.error) return false;
    const givers = (r.questEmployer || []).filter((g) => g && g.key && g.key !== 'wallpaper_telekom');
    // v2.0.5: givers the quest book places on the map: remembered by name, for "Go to <name>" steps.
    if (!state.places || typeof state.places !== 'object') state.places = {};
    for (const g of givers) if (g.name && Number(g.x) && Number(g.y)) state.places[strip(g.name).toLowerCase()] = { key: String(g.key), x: Number(g.x), y: Number(g.y), name: strip(g.name) };
    let got = 0;
    for (const g of givers) {
      if (room <= 0) break;
      let e;
      try {
        e = await ajax('call', 'quest_employer', '', { employer: g.key });
      } catch (err) {
        continue;
      }
      for (const raw of (e && e.employer && e.employer.open) || []) {
        if (room <= 0) break;
        const acceptable = raw.acceptable === undefined ? !raw.accepted : !!raw.acceptable;
        if (raw.accepted || !acceptable) continue;
        if (!s.acquireRepeatable && /repeatable/i.test(strip(raw.groupTitle || ''))) continue;
        const a = await ajax('call', 'quest', 'accept_quest', { quest_id: Number(raw.id) });
        if (a.error) {
          // "You have to be present to accept this quest": remember it, gather its items, then walk there.
          const at = employerCoords(g, e);
          if (at) addVisit(g, raw, at);
          else log('Could not accept "' + strip(raw.title) + '": ' + errText(a) + (/present/i.test(errText(a)) ? " (and I don't know where " + strip(g.name || g.key) + ' is)' : ''), 'warn');
          continue;
        }
        got++;
        room--;
        noteAccepted(strip(raw.title), strip(g.name || g.key));
        log('Picked up new quest "' + strip(raw.title) + '" from ' + strip(g.name || g.key) + '.', 'good');
      }
    }
    if (!got) return false;
    C.quests.at = 0;
    reloadPage('show the ' + got + ' new quest' + (got > 1 ? 's' : ''));
    return true;
  }

  async function step() {
    try {
      await stepInner();
    } finally {
      C.lastQueueLen = G.queue().length; // so the next check notices any task that finished in between

    }
  }
  const queueSlots = () => {
    const n = Number(S().queueSlots) || 0;
    return n > 0 ? Math.min(n, G.queueLimit()) : G.queueLimit();
  };

  async function stepInner() {
    const q0 = G.queue();
    if (!Array.isArray(state.own)) state.own = [];
    pruneOwn(q0);
    checkAway();
    profileTick(); // v2.1.5
    levelUpTick();
    sampleXp();
    watchPlayerDuel(q0);
    trackQueue(q0);
    await dressForQueue(q0);
    await ensureData();
    trackBag();
    seedStock();
    if (C.quests && C.jobs) noteLookAhead(); // v2.0.8
    if (now() - (C.reasonAt || 0) > 3600000) {
      C.reasonAt = now();
      reasonSettings(); // v2.1.0
    }
    // Things that never touch your queue: turning in saloon quests, banking and selling while you stand in town,
    // crafting.
    await tgTick(false); // telegram edition: commands and reports
    await tgSellPending();
    if (await turnInHere()) return;
    if (await acquireQuests()) return;
    // v1.9.4: quest items are bought (and surplus sold) BEFORE the deposit: buying is paid from the cash you carry.
    await checkWanted();
    await maybeMarket(q0);
    await maybeUpgradeBuy(); // v2.2.0
    await maybeUpgradeAuto(); // v2.4.0
    await maybeSell(q0);
    await maybeDeposit(q0);
    await helperSide(); // helper edition: deliveries and bank transfers to the main character
    await maybeDepositAway();
    await maybeSkills();
    await armRestructure(); // v2.1.1
    await maybeShift();
    await tryGearUnlock(q0); // v2.5.0
    await collectLoginBonus();
    await maybeUseItems();
    await maybeUseHelpers(q0);
    await maybeJobBoost();
    await openQuestWindows();
    await maybeRecruit();
    await identifyLocations();
    await wearQuestItems();
    if (await maybeCraft()) return;
    await questFights();
    if (!S().duelSession) await maybeDuelNpc(); // v2.0.9: else in a duel session (queue empty, duel set on)
    if (S().waitForMyTasks) {
      const mine = userTasks(q0);
      // Your own sleep at the front, and you allowed waking it: only the wake-up is handled.
      if (S().wakeMySleeps && q0.length && isSleepTask(q0[0]) && !isOwnTask(q0[0])) {
        await handleSleep(q0[0]);
        return;
      }
      if (mine.length) {
        state.lastProgress = now();
        return setPlanText('Waiting for your own ' + mine.length + ' task' + (mine.length > 1 ? 's' : '') + ' to finish (the bot does not touch them)');
      }
    }
    if (state.bankTrip) {
      const qb = G.queue();
      if (now() - state.bankTrip > 2 * 3600000 || (!qb.length && !G.inHomeTown())) state.bankTrip = 0; // gave up / walk was cancelled
      else if (!qb.length) {
        // Arrived: bank now, even if the last deposit was under 10 minutes ago (walked here for this).
        if (!(await maybeDeposit(qb, true))) state.bankTrip = 0;
      } else if (qb.length) {
        state.lastProgress = now();
        return setPlanText('Walking home to the bank');
      }
    }
    if (state.bankStop) {
      const bs = state.bankStop;
      const qs = G.queue();
      if (now() - bs.at > 3 * 3600000) state.bankStop = null;
      else if (qs.length) {
        state.lastProgress = now();
        return setPlanText('Walking to ' + bs.name + ' to bank part of the cash (fee ' + bs.fee + '%)');
      } else {
        state.bankStop = null;
        const here = G.position();
        if (nearPos(here, bs)) await depositPart(bs, Number(S().awayBankPct) || 0, ' (fee ' + bs.fee + '%, safer than carrying it)');
      }
    }
    if (state.giverTrip) {
      const gt = state.giverTrip;
      const qg = G.queue();
      if (now() - gt.at > Math.max(3 * 3600000, (Number(gt.secs) || 0) * 1000 + 3600000)) state.giverTrip = null; // gave up (v1.9.2: long walks get their walk time + 1 h)
      else if (qg.length) {
        state.lastProgress = now();
        return setPlanText(gt.kind === 'goto' ? 'On the way to ' + (gt.name || 'the quest giver') : 'On the way to turn in a quest (no new tasks until it is turned in)');
      } else {
        state.giverTrip = null;
        const here = G.position();
        const arrived = nearPos(here, gt) || (gt.kind === 'finish' && !gt.employer && inTown()); // v2.0.5: a saloon turn-in: any town
        if (arrived && (gt.kind === 'goto' || gt.kind === 'visit')) {
          await visitGiver(gt);
        } else {
          const quest = C.quests && C.quests.list.find((x) => x.id === gt.id);
          if (quest && arrived) {
            if (quest.employerAt && quest.employer) await atGiver({ key: quest.employer, x: gt.x, y: gt.y, name: quest.employerName || gt.name });
            else await finishQuest(quest);
            return;
          }
          // v2.0.5: there, but the quest is already turned in (the saloon turn-in ran first) or gone: nothing to say.
          if (!arrived) log('Did not get there (walk cancelled?). Carrying on.', 'warn');
        }
      }
    }
    if (await arriveHere(G.queue())) return;
    for (let i = 0; i < 10; i++) {
      const q = G.queue();
      const head = q[0];
      if (head && isSleepTask(head)) {
        if (!isOwnTask(head) && !S().wakeMySleeps) {
          state.lastProgress = now();
          return setPlanText('You are sleeping (your own sleep task): the bot waits until it ends');
        }
        await handleSleep(head);
        return;
      }
      if (q.some(isSleepTask)) {
        state.lastProgress = now();
        return setPlanText('Sleep is queued after the current tasks');
      }
      if (pct(G.health(), G.maxHealth()) < S().hpSleepPct) {
        // Knocked out or hurt: a health item instead of the bed, when you have one.
        if (S().useItems && (await useBar('hp', Math.ceil(((Number(S().hpSleepPct) + 15) / 100) * G.maxHealth()), 'HP low, instead of sleeping'))) continue;
        // v2.0.9: a full queue takes no sleep (live: "The game did not add the sleep task" every 18 s for 8 minutes)
        if (q.length >= queueSlots()) {
          state.lastProgress = now();
          return setPlanText('HP low: the sleep goes in once a queue slot is free');
        }
        await goSleep('HP is low (' + G.health() + '/' + G.maxHealth() + ')', S().wakeEnergyPct, S().wakeHpPct);
        return;
      }
      // v2.0.5: a due skill shift: the queue runs empty first (the shaman only works then); nothing queued is touched.
      if (shiftDraining()) {
        state.lastProgress = now();
        if (!q.length) {
          C.shiftWait = 0;
          await maybeShift();
          if (shiftDraining()) return setPlanText(state.shift && state.shift.status === 'semi' ? 'One-time reskill: the queue is empty, waiting for you at the shaman (Skills tab says what to lower)' : 'Skill shift: waiting for the shaman');
          continue;
        }
        return setPlanText('Skill shift due: letting the queue run empty for the shaman (' + q.length + ' task' + (q.length > 1 ? 's' : '') + ' left, nothing new queued)');
      }
      // v2.0.9: a duel session (queue empty, duel set on, then the duels) goes before new work and trips
      if (S().duelSession && state.duelSess && (await duelStep(q))) return;
      // v2.5.1: a quest job that needs its own clothes waits for the place right behind the running task: the queue is
      // kept at the running task and one more, so it goes in within one task. Nothing stops meanwhile.
      if (C.gearHold && now() - C.gearHold.at < 10 * 60000 && q.length >= 2) {
        state.lastProgress = now();
        logOnce('gearhold' + C.gearHold.id, G.jobName(C.gearHold.id) + ' needs its own clothes (the game checks labor points when a task is queued): the queue is kept short, so it goes in right behind the running task with its clothes on.');
        return setPlanText(G.jobName(C.gearHold.id) + ' goes in right behind the running task, in its own clothes (queue kept short: ' + q.length + ' tasks)');
      }
      const slots = queueSlots();
      if (q.length >= slots) return setPlanText('Queue full (' + q.length + '/' + slots + ')');
      if (farmMode() === 'quests') farGoalStep(q);
      if (await tripStep(q)) return;
      if (await meetStep(q)) return;
      if (await bankWalk(q)) return;
      if (await pickupStep(q)) return;
      if (farmMode() === 'quests' && (await shopWalk(q))) return;
      if (await awayBankStop(q)) return;
      if (S().duelSession) {
        if (await duelStep(q)) return; // v2.0.9
      } else {
        if (await maybeBounty(q)) return;
        if (await maybeDuelPlayer(q)) return;
      }
      const p = planNext(q);
      if (p.kind === 'job') {
        if (G.energy() < p.cost) {
          if (await energyItemFor(p.cost)) continue;
          setPlanText('Out of energy for ' + G.jobName(p.jobId) + ' (' + G.energy() + '/' + p.cost + ')');
          await goSleep('out of energy (' + G.energy() + ', next job needs ' + p.cost + ')', S().wakeEnergyPct, S().wakeHpPct);
          return;
        }
        setPlanText(p.why);
        const ok = await addJob(p);
        if (ok !== true) return;
      } else if (p.kind === 'build') {
        if (G.energy() < p.cost) {
          if (await energyItemFor(p.cost)) continue;
          await goSleep('out of energy (' + G.energy() + ', construction needs ' + p.cost + ')', S().wakeEnergyPct, S().wakeHpPct);
          return;
        }
        setPlanText(p.why);
        const ok = await addBuild(p);
        if (ok !== true) return;
      } else if (p.kind === 'sleep') {
        const ok = await goSleep(p.why, p.wakeE, S().wakeHpPct);
        if (ok && p.objective) objState(p.objective).queued = true;
        return;
      } else if (p.kind === 'finish') {
        await finishQuest(p.quest);
        return;
      } else if (p.kind === 'giver' || p.kind === 'town' || p.kind === 'goto' || p.kind === 'visit') {
        setPlanText(p.why);
        await walkFor(p);
        return;
      } else if (p.kind === 'stop') {
        log('Stopping: ' + p.why + '.', 'good');
        G.message('TW AutoFarm stopped: ' + p.why, 'hint');
        setRunning(false);
        return;
      } else {
        state.lastProgress = now(); // intentional idle is not "stuck"
        setPlanText(p.why);
        logOnce('idle', 'Idle: ' + p.why);
        return;
      }
    }
  }

  function setPlanText(t) {
    lastPlanText = t;
  }

  // Only one game tab runs the bot: two tabs would both queue jobs and overwrite each other's settings.
  function holdTabLock() {
    if (TEST) return true;
    const k = storeKey + ':lock';
    let l = null;
    try {
      l = JSON.parse(localStorage.getItem(k) || 'null');
    } catch (e) {
      l = null;
    }
    if (l && l.id !== TAB_ID && now() - l.at < 30000) {
      C.lockWaited = true;
      logOnce('tablock', 'Another game tab is running AutoFarm (' + (l.v || 'older version') + '): this tab waits. Keep the game open in one tab only.', 'warn');
      return false;
    }
    try {
      localStorage.setItem(k, JSON.stringify({ id: TAB_ID, at: now(), v: VERSION }));
    } catch (e) {
      /* storage full: carry on */
    }
    if (C.lockWaited) {
      C.lockWaited = false;
      load(); // the other tab saved newer state meanwhile
      log('This tab runs AutoFarm now (the other tab stopped).');
    }
    return true;
  }
  async function tick() {
    if (!busy && !state.running && S().tgOn && G.ready() && holdTabLock()) {
      busy = true; // telegram edition: a stopped bot still reads its commands ("start")
      try {
        await tgTick(false);
      } finally {
        busy = false;
      }
    }
    if (busy || !state.running || !G.ready()) {
      if (UI.ready) UI.renderStatus();
      return;
    }
    if (!holdTabLock()) {
      if (UI.ready) UI.renderStatus();
      return;
    }
    busy = true;
    try {
      const rep = R();
      if (C.lastTickAt) rep.runMs += Math.min(now() - C.lastTickAt, 120000);
      C.lastTickAt = now();
      // Watchdogs for multi-day runs.
      if (!S().dryRun) {
        if (G.queue().length) state.lastProgress = now();
        const stuck = S().stuckReloadMin * 60000;
        if (stuck > 0 && now() - state.lastProgress > stuck && now() - state.lastReloadAt > stuck) {
          reloadPage('nothing happened for ' + S().stuckReloadMin + ' minutes');
          return;
        }
        const every = S().reloadEveryHours * 3600000;
        if (every > 0 && now() - pageLoadedAt > every) {
          reloadPage('scheduled reload every ' + S().reloadEveryHours + ' h');
          return;
        }
      }
      await step();
      C.errStreak = 0;
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      C.errStreak = (C.errStreak || 0) + 1;
      if (!state.errors || !Array.isArray(state.errors)) state.errors = [];
      state.errors.push({ t: now(), m: msg.slice(0, 200), s: String((e && e.stack) || '').split('\n').slice(1, 3).join(' | ').slice(0, 300) });
      if (state.errors.length > 30) state.errors.splice(0, state.errors.length - 30);
      logOnce('err' + msg.slice(0, 60), 'Error: ' + msg, 'error');
      // Never hang on a broken state: after several errors in a row, a page reload starts clean.
      if (C.errStreak >= Math.max(3, Number(S().errorReloadCount) || 8) && !S().dryRun) {
        C.errStreak = 0;
        reloadPage(S().errorReloadCount + ' errors in a row (last: ' + msg.slice(0, 80) + ')');
      }
    } finally {
      busy = false;
      save();
      if (UI.ready) {
        UI.renderStatus();
        if (state.ui.tab === 'report') UI.renderReport();
        if (state.ui.tab === 'level' || state.ui.tab === 'duels' || state.ui.tab === 'trades') UI.renderLevel();
        if (state.ui.tab === 'skills') UI.renderSkills();
      }
    }
  }

  function setRunning(on) {
    state.running = !!on;
    if (on) {
      state.lastProgress = now();
      for (const k of Object.keys(onceMap)) delete onceMap[k];
      log('Started (' + VERSION + ')' + (S().dryRun ? ' (dry run: nothing will be queued)' : '') + '.', 'good');
      if (!TEST) setTimeout(tick, 300);
    } else {
      C.lastTickAt = 0;
      log('Stopped.');
    }
    save(true);
    if (UI.ready) UI.render();
  }

  // Runs the planner once without changing the chain position, and logs what it would do.
  async function preview() {
    try {
      await loadJobs(true);
      await loadMap();
      await loadQuests(true);
    } catch (e) {
      log('Preview failed: ' + e.message, 'error');
      return;
    }
    const snapshot = JSON.stringify({ idx: state.idx, objState: state.objState, log: state.log.length });
    const saved = JSON.parse(snapshot);
    const q = G.queue();
    const p = planNext(q);
    state.idx = saved.idx;
    state.objState = saved.objState;
    const e = G.energy();
    let text;
    if (p.kind === 'job') text = 'Next: ' + p.why + ' at ' + p.x + ',' + p.y + ' · costs ' + p.cost + ' energy (you have ' + e + ')' + (isFinite(p.travel) ? ' · walk ' + fmtDur(Math.round(p.travel)) : '');
    else if (p.kind === 'finish') text = 'Next: turn in "' + p.quest.title + '"';
    else text = 'Next: ' + p.kind + ' (' + (p.why || '') + ')';
    log('[preview] ' + text);
    if (UI.ready) UI.renderQuests();
  }

  // Read-only check of every game object and request the script relies on.
  async function diagnostics() {
    const rep = { version: VERSION, host: location.host, game: (typeof Game !== 'undefined' && Game.version) || '?' };
    const has = (name) => {
      if (typeof window[name] !== 'undefined') return true;
      try {
        return typeof (0, eval)(name) !== 'undefined';
      } catch (e) {
        return false;
      }
    };
    rep.globals = {};
    ['Character', 'TaskQueue', 'TaskJob', 'TaskSleep', 'TaskWalk', 'TaskBuild', 'JobList', 'Bag', 'Wear', 'ItemManager', 'Crafting', 'EventHandler', 'Ajax', 'GameMap', 'Premium', 'UserMessage', 'west'].forEach((n) => (rep.globals[n] = has(n)));
    try {
      rep.character = { level: G.level(), xp: G.xp(), profession: G.professionId(), professionSkill: G.professionSkill(), energy: G.energy() + '/' + G.maxEnergy(), hp: G.health() + '/' + G.maxHealth(), cash: G.cash(), pos: G.position(), homeTown: G.homeTown(), inHomeTown: G.inHomeTown(), automation: G.automation(), queueLimit: G.queueLimit() };
    } catch (e) {
      rep.character = 'error ' + e.message;
    }
    const q = G.queue();
    rep.queue = { length: q.length, limit: G.queueLimit(), endPos: queueEndPos(q) };
    rep.queueTasks = q.map((t) => ({ type: tType(t), bot: isOwnTask(t), jobId: tJobId(t), duration: tDuration(t), queueId: tQueueId(t), pos: tPos(t), keys: Object.keys(t || {}).slice(0, 12), dataKeys: Object.keys((t && t.data) || {}).slice(0, 15) }));
    rep.taskQueueMethods = (() => {
      try {
        return Object.keys(TaskQueue).filter((k) => typeof TaskQueue[k] === 'function');
      } catch (e) {
        return 'n/a';
      }
    })();
    try {
      const jobs = await loadJobs(true);
      const list = Object.values(jobs.byId);
      rep.jobs = { count: list.length, doable: list.filter((j) => j.doable).length, sample: list.filter((j) => j.doable).slice(0, 2) };
    } catch (e) {
      rep.jobs = 'error ' + e.message;
    }
    try {
      const m = await loadMap(true);
      rep.map = { jobGroups: Object.keys(m.groups).length, towns: Object.keys(m.towns).length };
    } catch (e) {
      rep.map = 'error ' + e.message;
    }
    try {
      const qs = await loadQuests(true);
      rep.quests = qs.list.map((x) => ({ id: x.id, title: x.title, finishable: x.finishable, reqs: x.reqs.map((r) => r.kind + ':' + r.info + (r.itemId ? ' #' + r.itemId + ' bag=' + G.bagCount(r.itemId) : '') + (r.solved ? ' ✓' : '')) }));
    } catch (e) {
      rep.quests = 'error ' + e.message;
    }
    // v0.7 checks: bag list and ids (selling), clothes and the best-items calculator (auto-equip), recipes,
    // the town hall and construction task (building up the town), and "Go to" / quest book data (visits).
    try {
      const items = G.bagItems();
      const first = items.find((x) => x.item && x.item.type === 'yield') || items[0];
      rep.bag = {
        listed: items.length,
        methods: Object.keys(Bag).filter((k) => typeof Bag[k] === 'function').slice(0, 40),
        lastInvId: G.lastInvId(),
        sample: first ? { itemId: first.itemId, count: first.count, invKeys: Object.keys(first.inv || {}).slice(0, 15), invId: G.invId(first.inv), type: first.item && first.item.type, usetype: first.item && first.item.usetype, sell_price: first.item && first.item.sell_price, price: first.item && first.item.price } : null,
        wouldSell: sellCandidates().slice(0, 10).map((x) => x.count + '× ' + x.name),
      };
    } catch (e) {
      rep.bag = 'error ' + e.message;
    }
    try {
      const doable = C.jobs && Object.values(C.jobs.byId).find((j) => j.doable);
      const jd = doable && G.jobDef(doable.id);
      rep.wear = {
        worn: G.wearNow(),
        carry: typeof Wear !== 'undefined' ? typeof Wear.carry : 'no Wear',
        calculator: typeof west !== 'undefined' && west.item && west.item.Calculator ? typeof west.item.Calculator.getBestSet : 'none',
        jobKeys: jd ? Object.keys(jd).slice(0, 20) : null,
        jobSkills: jd ? jd.skills || null : null,
        bestFor: doable ? { job: doable.name, items: (bestGear(doable.id) || []).map((id) => G.itemName(id)) } : null,
      };
    } catch (e) {
      rep.wear = 'error ' + e.message;
    }
    try {
      const cr = await loadCraft(true);
      rep.crafting = { profession: cr.prof, skill: cr.skill, maxSkill: cr.maxSkill, learned: cr.recipes.filter((r) => r.learned).map((r) => r.name + ' (' + r.min + '/' + r.mid + '/' + r.max + ': ' + r.resources.map((x) => x.count + '× ' + G.itemName(x.base)).join(', ') + ')') };
    } catch (e) {
      rep.crafting = 'error ' + e.message;
    }
    try {
      const b = await loadBuild(true);
      rep.construction = { target: b.target && b.target.key, treasury: b.treasury, points: b.points, durations: b.durs, energyMeasured: state.buildEnergy };
    } catch (e) {
      rep.construction = 'error ' + e.message;
    }
    try {
      const ql = (C.map && C.map.questLocs) || {};
      rep.questLocations = Object.keys(ql).slice(0, 15).map((k) => k + ': ' + JSON.stringify(ql[k]).slice(0, 60));
      rep.locInfo = state.locInfo || {}; // v1.9.5: who each quest location is and which quests it offers
      rep.opKeys = C.opKeys || null; // v1.9.6: what the duel opponent list carries (bounty field?)
      rep.questFights = { on: questFightsOn(), targets: fightTargets().map((t) => (t.lose ? 'lose: ' : '') + t.name + ' (' + t.quest.title + ')'), duelList: C.fightList || null, needTown: !!C.fightNeedTown, pause: state.fightPause || {} }; // v2.0.0
      rep.trips = { farTrips: S().farTrips, trip: state.trip || null, goals: farGoals().map((g) => ({ id: g.id, key: g.key, x: g.x, y: g.y, triedAt: g.triedAt ? new Date(g.triedAt).toISOString() : null, reachedAt: g.reachedAt ? new Date(g.reachedAt).toISOString() : null, doneAt: g.doneAt ? new Date(g.doneAt).toISOString() : null })) }; // v2.0.0
      rep.bounty = { hunt: !!S().bountyHunt, req: state.bountyReq || null, fromCode: (() => { try { return bountyFromCode(); } catch (e) { return 'error ' + e.message; } })(), wanted: state.wanted ? { at: new Date(state.wanted.at).toISOString(), by: state.wanted.by, list: wantedList().slice(0, 12) } : null, err: C.wantedErr || null, raw: state.wantedRaw || null, scan: C.bountyScan ? { at: new Date(C.bountyScan.at).toISOString(), rows: C.bountyScan.rows, error: C.bountyScan.error } : null, log: state.bountyLog || [], today: dayCount('bounties').n }; // v1.9.8
      // v2.0.5: how the game walks (its TaskWalk and the walk types its own code uses), its last task refusal, the shaman wait
      rep.walk = {
        types: walkTypesFromCode(),
        taskErr: C.taskErr || null,
        taskWalk: (() => {
          try {
            return typeof TaskWalk === 'function' ? Function.prototype.toString.call(TaskWalk).replace(/\s+/g, ' ').slice(0, 400) : typeof TaskWalk;
          } catch (e) {
            return 'error ' + e.message;
          }
        })(),
        code: (() => {
          try {
            return findGameCode(/new TaskWalk\(/, 6);
          } catch (e) {
            return 'error ' + e.message;
          }
        })(),
      };
      rep.lookAhead = (() => { try { return lookAheadQuests().map((x) => ({ step: x.qid, title: x.title, at: x.place, after: x.after, items: x.reqs.map((r) => r.count + 'x ' + G.itemName(r.itemId)), unknown: x.unknown })); } catch (e) { return 'error ' + e.message; } })(); // v2.0.8
      rep.locKeys = Object.keys(state.locInfo || {}).map((k) => k + ': ' + ((state.locInfo[k] || {}).name || '?') + ' → ' + (((state.locInfo[k] || {}).ekey) || '(no key yet)')); // v2.1.0
      rep.duelSession = { on: !!S().duelSession, sess: state.duelSess || null, nextTry: C.duelSessWait ? new Date(C.duelSessWait).toISOString() : null, npcToday: state.duels && state.duels.day === localDate(new Date()) ? state.duels.n : 0, playerToday: dayCount('pduels').n }; // v2.0.9
      rep.shamanWait = { shift: state.shift || null, drainSince: state.shiftDrain ? new Date(state.shiftDrain).toISOString() : null, cashNeed: shiftCashNeed() };
      rep.questRewardSample =C.quests && C.quests.raw && C.quests.raw[0] ? JSON.stringify(C.quests.raw[0].questRewards || C.quests.raw[0].rewards || Object.keys(C.quests.raw[0])).slice(0, 600) : null;
      rep.bountyCode = (() => {
        try {
          return findGameCode(/bounty|kopfgeld|wanted_?poster|sheriff/i, 6);
        } catch (e) {
          return 'error ' + e.message;
        }
      })();
    } catch (e) {
      rep.questLocations = 'error ' + e.message;
    }
    try {
      const raw = (C.quests && C.quests.raw) || [];
      rep.goToReqs = [];
      raw.forEach((q) => (q.requirements || []).forEach((r) => /^Go to|present|Accept:/i.test(strip(r.info)) && rep.goToReqs.push({ quest: strip(q.title), req: r })));
      const qb = await ajax('mode', 'building_quest', '', {});
      rep.questBook = qb.error ? 'error ' + errText(qb) : (qb.questEmployer || []).slice(0, 25).map((x) => ({ key: x.key, name: x.name, x: x.x, y: x.y }));
      rep.visits = state.visits;
      rep.giverWalk = state.giverWalk;
      rep.questsRaw = raw.map((q) => ({ id: q.id, title: strip(q.title), employer: q.employer, employer_name: strip(q.employer_name), employer_coords: q.employer_coords, reqs: (q.requirements || []).map((r) => strip(r.info) + ' ' + JSON.stringify(r.jsInfo || null)) }));
      rep.usable = G.bagItems().filter((x) => x.item && (x.item.usetype && x.item.usetype !== 'none' || x.item.type === 'recipe')).slice(0, 25).map((x) => strip(x.item.name) + ' ×' + x.count + ' (' + x.item.type + '/' + x.item.usetype + ')');
      rep.buildXp = state.buildXp;
      rep.trip = state.trip;
      rep.usableBonus = G.bagItems().filter((x) => x.item && x.item.usetype === 'use').slice(0, 15).map((x) => strip(x.item.name) + ': ' + JSON.stringify(x.item.usebonus || null) + ' → ' + (itemUseKind(x.item) || 'kept'));
    } catch (e) {
      rep.questBook = 'error ' + e.message;
    }
    // v1.3: skill points, market, duels, away mode, watchdog and the last errors.
    try {
      const sk = await ajax('mode', 'skill', 'overview', {});
      try {
        rep.gameCode = { shaman: findGameCode(/reskill|shaman|skill_reset|resetSkill/i, 6), skillSave: findGameCode(/save_skill_changes/, 4), sellrights: findGameCode(/sellrights/i, 4) };
        rep.upgrade = { learn: state.upgLearn || null, targets: upgradeTargets(true).slice(0, 10).map((t) => ({ base: t.base, levels: t.levels, missing: t.missing, ready: t.ready })) }; // v2.2.0
      } catch (e) {
        rep.gameCode = 'error ' + e.message;
      }
      rep.skills = sk.error ? 'error ' + errText(sk) : { freeAttr: sk.open_attrPoints, freeSkill: sk.open_skillPoints, attributes: sk.attributes, skills: sk.skills, plan: (() => { const pl = skillPlanFor(Number(sk.open_attrPoints) || 0, Number(sk.open_skillPoints) || 0); return pl; })() };
      rep.blockedJobs = blockedJobs().slice(0, 8).map((b) => b.job.name + ' short ' + b.short + ' (' + b.why + ')');
      try {
        await loadSkillOverview(true);
        const code = shamanFromCode();
        rep.shaman = { noDuels: noDuels(), tpl: state.shamanTpl || null, code: code ? { modifier: code.modifier, keys: code.keys, src: code.src } : 'SkillsWindow.butShamanOkClicked not found', codeTpl: state.shamanCode || null, costPerPoint: state.shamanCost || null, noAuto: state.shamanNoAuto || null, shift: state.shift || null, log: state.shiftLog || [], plan: shiftPlan(Number(S().shamanMaxPoints) || 5), overviewKeys: C.skillOv && C.skillOv.raw ? Object.keys(C.skillOv.raw) : null, overviewShaman: C.skillOv && C.skillOv.raw ? JSON.stringify(Object.fromEntries(Object.entries(C.skillOv.raw).filter(([k]) => /sham|reskill|cost|price|reset/i.test(k)))).slice(0, 800) : null };
        rep.spareGear = gearSellCandidates(true).slice(0, 12).map((x) => x.count + '× ' + x.name + ' $' + x.price + ' (' + x.why + (x.ready ? '' : ', held') + ')');
      } catch (e) {
        rep.shaman = 'error ' + e.message;
      }
      try {
        // v2.0.6: the one-time reskill: its state, and what it would move now for each build
        const rp = (b) => {
          const p = reskillPlan(b);
          return p ? { total: p.total, from: p.from, to: p.to } : null;
        };
        rep.reskill = { state: state.reskill ? Object.assign({}, state.reskill, { w: undefined }) : null, build: reskillBuild(), jobsAttr: C.jobs ? jobsAttr() : null, balanced: rp('balanced'), jobs: rp('jobs'), worked: workedJobs(5).map((x) => x.name + ' ×' + x.runs) };
        // v2.0.7: the day's energy: duels vs jobs and construction, and the duel budget
        // v2.1.3: places "Go to X" steps ask for (with the step's own link data), and quests that can't be finished now
        rep.places = { unknown: unknownPlaces(), known: Object.values(state.places || {}).filter((x) => x && (x.byYou || x.learned)), goSteps: ((C.quests && C.quests.list) || []).flatMap((q) => q.reqs.filter((r) => goName(r.info)).map((r) => ({ quest: q.title, info: r.info, solved: r.solved, js: r.jsRaw || '', walkId: r.walkId || '' }))).slice(0, 20) };
        rep.blocked = Array.from(C.lastBlocked || []).map(([id, why]) => ({ id, quest: ((C.quests && C.quests.list.find((x) => x.id === id)) || {}).title, why }));
        rep.lastDrop = C.lastDrop || null;
        rep.energy = { max: G.maxEnergy(), now: G.energy(), duelsToday: duelEnergyToday(), workToday: workEnergyToday(), duelPct: S().duelEnergyPct, duelEnergyEach: { npc: duelPayoff('npc').energy, player: duelPayoff('player').energy } };
      } catch (e) {
        rep.reskill = 'error ' + e.message;
      }
    } catch (e) {
      rep.skills = 'error ' + e.message;
    }
    try {
      const buy = questBuyList();
      rep.marketBuy = buy.map((e) => G.itemName(e.itemId) + ' ×' + e.need);
      if (buy[0]) {
        const offers = await marketSearch(G.itemName(buy[0].itemId), false);
        rep.marketSample = (offers || []).slice(0, 5);
      }
      const h = G.homeTown();
      if (h) {
        const own = await ajax('call', 'building_market', 'get_own_buy_offers', { town_id: h.id });
        rep.myBuyOrders = own.error ? 'error ' + errText(own) : JSON.stringify(own.msg).slice(0, 600);
        const shop = await ajax('mode', 'building_tailor&town_id=' + h.id, '', {});
        rep.tailor = shop.error ? 'error ' + errText(shop) : { charge: shop.charge, items: (shop.trader_inv || []).slice(0, 40).map((x) => G.itemName(x.item_id) + ' $' + ((G.item(x.item_id) || {}).price || '?')) };
      }
      rep.marketState = { spentToday: dayCount('market').n, buyOrders: state.buyOrders, listed: state.listed };
      rep.sellNow = sellCandidates().slice(0, 12).map((x) => x.count + '× ' + x.name + ' $' + x.price);
    } catch (e) {
      rep.marketSample = 'error ' + e.message;
    }
    rep.duel = { myDuelLevel: myDuelLevel(), charKeys: Object.keys(Character).filter((k) => /duel|alliance/i.test(k)), taskDuel: typeof TaskDuel, today: dayCount('pduels').n, pauseUntil: state.pduelPause || 0 };
    rep.away = state.away;
    rep.presets = Object.keys(state.presets || {});
    rep.watchdog = { lastProgress: state.lastProgress ? fmtWhen(state.lastProgress) : '', lastReload: state.lastReloadAt ? fmtWhen(state.lastReloadAt) : '', errStreak: C.errStreak || 0, pageLoaded: fmtWhen(pageLoadedAt) };
    rep.errors = (state.errors || []).slice(-10).map((e) => fmtWhen(e.t) + ' ' + e.m + (e.s ? ' @ ' + e.s : ''));
    rep.dailyWindow = typeof DailyActivitiesWindow;
    // v1.9.2: what the game keeps about the daily orders (to read their progress in a later version).
    rep.dailyGame = (() => {
      const out = {};
      try {
        for (const k of Object.getOwnPropertyNames(Character)) if (/daily|activit/i.test(k) && typeof Character[k] !== 'function') out['Character.' + k] = JSON.stringify(Character[k]).slice(0, 600);
      } catch (e) {
        out.err = String(e);
      }
      try {
        if (typeof DailyActivitiesWindow !== 'undefined') for (const k of Object.keys(DailyActivitiesWindow)) out['DailyActivitiesWindow.' + k] = typeof DailyActivitiesWindow[k] === 'function' ? 'fn' : JSON.stringify(DailyActivitiesWindow[k]).slice(0, 300);
      } catch (e) {
        out.err2 = String(e);
      }
      return out;
    })();
    rep.dailyBot = { crafts: dayCount('dcraft').n, npcDuels: state.duels && state.duels.day === localDate(new Date()) ? state.duels.n : 0 };
    rep.questArea = state.questArea;
    rep.boxFail = state.boxFail;
    rep.questScores = (() => {
      const q0 = C.quiet;
      C.quiet = true;
      try {
        const pr = planQuests(G.queue(), queueEndPos(G.queue()) || G.position());
        return (pr.cands || []).slice(0, 8).map((c) => (c.score || 0).toFixed(3) + ' v' + (c.value || 0).toFixed(1) + ' e' + Math.round(c.effort || 0) + ' ' + c.why);
      } catch (e) {
        return 'error ' + e.message;
      } finally {
        C.quiet = q0;
      }
    })();
    const town = Number(S().sleepTownId) || G.homeTownId();
    if (town) {
      try {
        const h = await loadHotel(town);
        rep.hotel = { town, level: h.hotel_level, own: h.own_hotel, rooms: Object.keys(h.rooms || {}), pick: pickRoom(h) };
      } catch (e) {
        rep.hotel = 'error ' + e.message;
      }
    }
    const text = JSON.stringify(rep, null, 1);
    console.log('[TWAF] diagnostics', rep);
    log('Diagnostics:\n' + text);
    UI.lastDiag = text;
    return rep;
  }

  // ---------------------------------------------------------------- UI
  const UI = {
    ready: false,
    lastDiag: '',
    el: null,
    css: `
#twaf-btn{position:fixed;z-index:100001;left:200px;top:50px;background:#3b2412;color:#f3dfb4;border:2px solid #a77a3c;border-radius:6px;padding:3px 7px;font:bold 12px Arial;cursor:pointer;box-shadow:0 2px 6px #000a;user-select:none}
#twaf-btn.on{background:#245c1a}
#twaf{position:fixed;z-index:100000;right:20px;top:70px;width:450px;max-height:78vh;display:flex;flex-direction:column;background:#f4e6c6;color:#2a1a0c;border:2px solid #7a5426;border-radius:8px;box-shadow:0 4px 18px #000b;font:12px Arial,sans-serif}
#twaf .hd{background:#5b3a1b;color:#f8e8c8;padding:6px 8px;cursor:move;display:flex;align-items:center;gap:6px;border-radius:6px 6px 0 0}
#twaf .hd b{flex:1}
#twaf button{font:12px Arial;padding:2px 7px;border:1px solid #7a5426;border-radius:4px;background:#ead2a2;color:#2a1a0c;cursor:pointer}
#twaf button:hover{background:#f6e1b8}
#twaf button.go{background:#3f8a2e;color:#fff;border-color:#2b5f1f}
#twaf button.stop{background:#a33a2a;color:#fff;border-color:#6e2318}
#twaf .tabs{display:flex;flex-wrap:wrap;gap:2px;padding:4px 6px 0;background:#e3cc9c}
#twaf .tabs span{padding:3px 5px;border-radius:4px 4px 0 0;cursor:pointer;background:#d3b67c;white-space:nowrap}
#twaf .tabs span.on{background:#f4e6c6;font-weight:bold}
#twaf .bd{overflow:auto;padding:8px;flex:1}
#twaf .row{display:flex;align-items:center;gap:6px;margin:3px 0;flex-wrap:wrap}
#twaf .row label{flex:1;min-width:160px}
#twaf input[type=number]{width:64px}
#twaf input,#twaf select{font:12px Arial;padding:1px 3px;border:1px solid #9b7a45;border-radius:3px;background:#fffaf0}
#twaf .obj{background:#fff7e3;border:1px solid #cfb27a;border-radius:4px;padding:4px 6px;margin:3px 0;display:flex;gap:4px;align-items:center}
#twaf .obj.cur{border-color:#3f8a2e;box-shadow:0 0 0 1px #3f8a2e}
#twaf .obj span{flex:1}
#twaf .muted{color:#7b6243}
#twaf .log{font:11px Consolas,monospace;white-space:pre-wrap;background:#fffaf0;border:1px solid #cfb27a;padding:4px;max-height:46vh;overflow:auto}
#twaf .log .error{color:#a3261b}#twaf .log .warn{color:#9a5b00}#twaf .log .good{color:#2b6b1f}
#twaf .q{margin:4px 0 6px;padding:4px 6px;background:#fff7e3;border:1px solid #cfb27a;border-radius:4px}
#twaf .q .t{font-weight:bold}
#twaf .q .r{margin-left:10px}
#twaf .stat{display:grid;grid-template-columns:auto 1fr;gap:2px 8px}
#twaf fieldset{border:1px solid #cfb27a;border-radius:4px;margin:6px 0;padding:4px 6px}
#twaf legend{font-weight:bold}
#twaf .rc{margin:3px 0;padding:3px 5px;background:#fff7e3;border:1px solid #cfb27a;border-radius:4px}
#twaf .rc b{font-weight:bold}
#twaf .ok{color:#2b6b1f}#twaf .bad{color:#a3261b}
#twaf .x{padding:0 5px}
#twaf .now{padding:5px 6px;margin-bottom:5px;background:#fff7e3;border:1px solid #cfb27a;border-radius:4px}
#twaf .mode{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-bottom:6px}
#twaf .grid2{display:grid;grid-template-columns:1fr 1fr;gap:1px 8px}
#twaf details{border:1px solid #cfb27a;border-radius:4px;margin:5px 0;padding:2px 6px;background:#fbf0d6}
#twaf summary{cursor:pointer;font-weight:bold;padding:2px 0}
`,
    init() {
      if (TEST || typeof document === 'undefined') return;
      const st = document.createElement('style');
      st.textContent = UI.css;
      document.head.appendChild(st);
      const btn = document.createElement('div');
      btn.id = 'twaf-btn';
      btn.title = 'TW AutoFarm (drag to move)';
      btn.textContent = 'AutoFarm';
      document.body.appendChild(btn);
      const el = document.createElement('div');
      el.id = 'twaf';
      document.body.appendChild(el);
      UI.el = el;
      UI.btn = btn;
      if (state.ui.bx != null) {
        btn.style.left = state.ui.bx + 'px';
        btn.style.top = state.ui.by + 'px';
      }
      if (state.ui.x != null) {
        el.style.left = state.ui.x + 'px';
        el.style.top = state.ui.y + 'px';
        el.style.right = 'auto';
      }
      UI.drag(btn, btn, (x, y) => {
        state.ui.bx = x;
        state.ui.by = y;
        save();
      }, () => {
        state.ui.open = !state.ui.open;
        save();
        UI.render();
      });
      el.addEventListener('click', UI.onClick);
      el.addEventListener('change', UI.onChange);
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target && ev.target.dataset && ev.target.dataset.cmd != null) {
          ev.preventDefault();
          UI.runCmdBox();
        }
      });
      el.addEventListener(
        'toggle',
        (ev) => {
          const k = ev.target && ev.target.dataset && ev.target.dataset.sec;
          if (!k) return;
          if (!state.ui.secs || typeof state.ui.secs !== 'object') state.ui.secs = {};
          state.ui.secs[k] = ev.target.open;
          save();
        },
        true
      );
      UI.ready = true;
      UI.render();
    },
    drag(handle, box, onMove, onClick) {
      let sx, sy, ox, oy, moved;
      handle.addEventListener('mousedown', (ev) => {
        if (ev.target.tagName === 'BUTTON' || ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT') return;
        sx = ev.clientX;
        sy = ev.clientY;
        const r = box.getBoundingClientRect();
        ox = r.left;
        oy = r.top;
        moved = false;
        const mm = (e) => {
          const dx = e.clientX - sx;
          const dy = e.clientY - sy;
          if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
          box.style.left = Math.max(0, ox + dx) + 'px';
          box.style.top = Math.max(0, oy + dy) + 'px';
          box.style.right = 'auto';
        };
        const mu = () => {
          document.removeEventListener('mousemove', mm);
          document.removeEventListener('mouseup', mu);
          if (moved) onMove(parseInt(box.style.left, 10), parseInt(box.style.top, 10));
          else if (onClick) onClick();
        };
        document.addEventListener('mousemove', mm);
        document.addEventListener('mouseup', mu);
        ev.preventDefault();
      });
    },
    render() {
      if (!UI.ready) return;
      UI.btn.classList.toggle('on', state.running);
      UI.btn.textContent = state.running ? (S().dryRun ? 'AutoFarm ◌' : 'AutoFarm ●') : 'AutoFarm';
      UI.el.style.display = state.ui.open ? 'flex' : 'none';
      if (!state.ui.open) return;
      const tab = state.ui.tab;
      const tabs = [
        ['status', 'Status'],
        ['advice', 'Advisor'],
        ['level', 'Level up'],
        ['duels', 'Duels'],
        ['skills', 'Skills'],
        ['quests', 'Quests'],
        ['farm', 'Farm'],
        ['items', 'Items'],
        ['trades', 'Trades'],
        ['report', 'Report'],
        ['settings', 'Settings'],
        ['log', 'Log'],
      ];
      UI.el.innerHTML =
        '<div class="hd"><b>TW AutoFarm ' + VERSION + '</b>' +
        (state.running ? '<button class="stop" data-a="stop">Stop</button>' : '<button class="go" data-a="start">Start</button>') +
        '<button data-a="close" title="Hide (click the AutoFarm button to show)">✕</button></div>' +
        '<div class="tabs">' + tabs.map((t) => '<span data-tab="' + t[0] + '" class="' + (t[0] === tab ? 'on' : '') + '">' + t[1] + '</span>').join('') + '</div>' +
        '<div class="bd" id="twaf-body"></div>';
      UI.drag(UI.el.querySelector('.hd'), UI.el, (x, y) => {
        state.ui.x = x;
        state.ui.y = y;
        save();
      });
      UI.renderBody();
    },
    body() {
      return UI.el && UI.el.querySelector('#twaf-body');
    },
    renderBody() {
      const tab = state.ui.tab;
      if (tab === 'status') UI.renderStatus(true);
      else if (tab === 'report') UI.renderReport();
      else if (tab === 'items') UI.renderItems();
      else if (tab === 'farm') UI.renderFarm();
      else if (tab === 'advice') UI.renderAdvice();
      else if (tab === 'level' || tab === 'duels' || tab === 'trades') UI.renderLevel(true);
      else if (tab === 'skills') UI.renderSkills(true);
      else if (tab === 'chain') UI.renderChain();
      else if (tab === 'quests') UI.renderQuests(true);
      else if (tab === 'settings') UI.renderSettings();
      else UI.renderLog(true);
    },
    renderStatus(force) {
      if (!UI.ready) return;
      UI.btn.classList.toggle('on', state.running);
      if (!state.ui.open || state.ui.tab !== 'status') return;
      const b = UI.body();
      if (!b) return;
      if (!G.ready()) {
        b.innerHTML = '<p class="muted">Waiting for the game to load…</p>';
        return;
      }
      // Don't redraw while a button in here is being pressed (the 6 s refresh would swallow the click).
      if (!force && b.contains(document.activeElement) && /^(BUTTON|INPUT|SELECT)$/.test(document.activeElement.tagName)) return; // v2.1.4: not while you type a command
      const q = G.queue();
      const recent = state.log.slice(-5).reverse();
      const al = awayLeft();
      const ss = state.skillSeen;
      const on = [
        ['questPriority', 'quests'],
        ['autoFinishQuests', 'turn-ins'],
        ['autoCraft', 'crafting'],
        ['buildTown', 'town building'],
        ['bankEnabled', 'banking'],
        ['autoSkills', 'skill points'],
        ['marketBuyQuest', 'market'],
        ['autoSell', 'selling'],
        ['useItems', 'items'],
        ['autoEquip', 'clothes'],
        ['duelPlayers', 'player duels'],
        ['duelNpc', 'NPC duels'],
      ].filter((x) => S()[x[0]]).map((x) => x[1]);
      b.innerHTML =
        '<div class="now"><b>' + (state.running ? (S().dryRun ? 'Running (dry run)' : 'Running') : 'Stopped') + '</b> · ' + esc(lastPlanText || '—') + '</div>' +
        '<div class="mode">' +
        (al
          ? '<b class="ok">Away</b> until ' + fmtWhen(state.away.until) + ' (' + fmtSpan(al) + ' left): far quests and trips may start. <button data-a="away" data-h="0">I\'m back</button>'
          : '<span>Going away? Far quests and trips after the current tasks:</span> ' + [1, 3, 5, 12].map((h) => '<button data-a="away" data-h="' + h + '">' + h + ' h</button>').join('')) +
        '</div>' +
        '<div class="stat">' +
        (levelLine(state.report) ? '<span>Level</span><span>' + esc(levelLine(state.report)) + '</span>' : '<span>Level</span><span>' + G.level() + '</span>') +
        '<span>Energy · HP</span><span>' + G.energy() + '/' + G.maxEnergy() + ' · ' + G.health() + '/' + G.maxHealth() + '</span>' +
        '<span>Cash</span><span>$' + num(G.cash()) + (S().bankEnabled && G.homeTown() ? ' <span class="muted">(banked in ' + esc(G.homeTown().name) + '; walks home at $' + num(S().bankWalkAbove) + ', from far at $' + num(S().bankWalkForce) + ')</span>' : '') + '</span>' +
        '<span>Queue</span><span>' + q.length + ' / ' + queueSlots() + (G.queueLimit() > 4 ? ' <i class="ok">automation</i>' : '') + (q.length ? ' <span class="muted">' + q.map((t) => esc(tType(t) === 'job' ? G.jobName(tJobId(t)) : tType(t)) + (isOwnTask(t) ? '' : ' <b>(yours)</b>')).join(', ') + '</span>' : '') + '</span>' +
        (ss && (ss.a || ss.s) ? '<span>Skill points</span><span>' + ss.a + ' attribute, ' + ss.s + ' skill free</span>' : '') +
        '<span>Report</span><span>' + esc(UI.reportLine()) + ' <a href="#" data-tab="report">more</a></span>' +
        '</div>' +
        UI.planBox() +
        UI.cmdHtml() +
        UI.placesHtml() +
        UI.farHtml() +
        UI.wantHtml() +
        '<div class="muted">On: ' + (on.length ? on.join(' · ') : 'nothing') + ' <a href="#" data-tab="settings">change</a></div>' +
        '<div class="log" style="margin-top:6px">' + recent.map((l) => '<div class="' + l.l + '">' + l.t + ' ' + esc(l.m) + '</div>').join('') + '</div>' +
        '<div class="row" style="margin-top:6px"><button data-a="preview">Preview next</button><button data-a="diag">Diagnostics</button><button data-a="copylog">Copy log</button><button data-a="copydiag">Copy diagnostics</button></div>';
    },
    // v2.1.3: places your quests send you to ("Go to Waupee's Indian village") that the bot doesn't know yet: pick the
    // minimap spot once (Map shows it on the game map), and the ones it knows (learned or picked), with Forget.
    // v2.1.4: the command box: one line, Run (or Enter), the answer below.
    cmdHtml() {
      return (
        '<fieldset><legend>Commands</legend><div class="row"><input type="text" data-cmd="1" style="flex:1" placeholder="help · status · quests · log 20 · places · set duelrisk safe" value="' + esc(C.cmdLast || '') + '"><button data-a="cmdrun">Run</button></div>' +
        (C.cmdOut ? '<pre id="twaf-cmd-out" style="white-space:pre-wrap;max-height:240px;overflow:auto;margin:4px 0 0;font-size:11px">' + esc(C.cmdOut) + '</pre>' : '<div class="muted">Type a command and press Run (or Enter). "help" lists them.</div>') +
        '</fieldset>'
      );
    },
    runCmdBox() {
      const inp = UI.body() && UI.body().querySelector('input[data-cmd]');
      const v = inp ? inp.value : '';
      C.cmdLast = v;
      runCommand(v)
        .then((out) => {
          C.cmdOut = '> ' + v + '\n' + out;
        })
        .catch((e) => (C.cmdOut = '> ' + v + '\nError: ' + e.message))
        .then(() => {
          UI.renderStatus(true);
          const box = UI.body() && UI.body().querySelector('input[data-cmd]');
          if (box) box.focus();
        });
    },
    placesHtml() {
      if (!C.quests || !C.map) return '';
      const home = G.homeTown();
      const ql = C.map.questLocs || {};
      const locs = Object.keys(ql)
        .map((k) => {
          const pt = Array.isArray(ql[k]) && Array.isArray(ql[k][0]) ? ql[k][0] : null;
          if (!pt) return null;
          const o = { key: k, x: Number(pt[0]), y: Number(pt[1]) };
          o.secs = home ? wayTime(home, o) : NaN;
          return o;
        })
        .filter(Boolean)
        .sort((a, b) => (a.secs || 0) - (b.secs || 0));
      const unknown = unknownPlaces();
      const goNames = new Set();
      for (const q of C.quests.list) for (const r of q.reqs) if (!r.solved && goName(r.info)) goNames.add(goName(r.info).toLowerCase());
      const knownRows = Object.values(state.places || {}).filter((p) => p && (p.byYou || p.learned) && goNames.has(String(p.name || '').toLowerCase()));
      if (!unknown.length && !knownRows.length) return '';
      const opts = (sel) => locs.map((l) => '<option value="' + esc(l.key) + '"' + (sel === l.key ? ' selected' : '') + '>' + esc(locLabel(l.key)) + (isFinite(l.secs) ? ' · ' + fmtDur(Math.round(l.secs)) : '') + (home ? ' ' + compass(home, l) : '') + ' (' + l.x + ',' + l.y + ')</option>').join('');
      let h = '<fieldset><legend>Places your quests ask for</legend>';
      for (const u of unknown) {
        h += '<div class="row"><span style="flex:1"><b>' + esc(u.name) + '</b> <span class="muted">for ' + u.quests.map((t) => '"' + esc(t) + '"').join(', ') + '</span></span>' +
          '<select data-place="' + esc(u.name) + '"><option value="">pick the spot…</option>' + opts('') + '</select>' +
          '<button data-a="placemap" data-place="' + esc(u.name) + '" title="Show the picked spot on the game map">Map</button></div>';
      }
      for (const p of knownRows) h += '<div class="row"><span style="flex:1"><b>' + esc(p.name) + '</b> <span class="muted">' + (p.byYou ? 'your pick' : 'learned ' + fmtWhen(p.learned)) + ' (' + p.x + ',' + p.y + ')</span></span><button data-a="placemap" data-place="' + esc(p.name) + '">Map</button><button data-a="placeforget" data-place="' + esc(p.name) + '">Forget</button></div>';
      h += '<div class="muted">The game doesn\'t say where these are. Pick the spot once (hover the spots on the game\'s minimap to see their names; after picking, Map shows it, Forget if it is the wrong one). Or walk there once yourself: the bot remembers it the moment the quest step ticks. Then it walks there by itself, after the quest work nearby, and turns in / accepts on arrival.</div></fieldset>';
      return h;
    },
    // Far trips: the sword master and the Master Field Cook, with the spot, the walk and when they run.
    farHtml() {
      const home = G.homeTown();
      const ql = (C.map && C.map.questLocs) || {};
      const locs = Object.keys(ql)
        .map((k) => {
          const pt = Array.isArray(ql[k]) && Array.isArray(ql[k][0]) ? ql[k][0] : null;
          if (!pt) return null;
          const o = { key: k, x: Number(pt[0]), y: Number(pt[1]) };
          o.secs = home ? wayTime(home, o) : NaN;
          return o;
        })
        .filter(Boolean)
        .sort((a, b) => (a.secs || 0) - (b.secs || 0));
      const nl = nightLeft();
      const al = awayLeft();
      const when = al ? '<b class="ok">away now</b>' : nl ? '<b class="ok">night window now</b>' : farTripsAnyTime() ? 'once the quest work nearby is done' : 'when you are away' + (S().farNight ? ' or at night (' + S().farNightFrom + ':00–' + S().farNightTo + ':00)' : '');
      const rows = farGoals().map((g) => {
        const open = farGoalOpen(g);
        const secs = g.key && home ? wayTime(home, g) : NaN;
        const status = !open
          ? g.id === 'sword' && !g.doneAt ? 'no open quest names him' : 'done'
          : state.trip && state.trip.goal === g.id
            ? 'on the way'
            : !g.key
              ? '<span class="bad">pick the spot</span>'
              : g.reachedAt
                ? 'visited ' + fmtWhen(g.reachedAt) + ', waiting for the quest'
                : farTripsAnyTime() ? 'goes once the quest work nearby is done' : 'waits for ' + (S().farNight ? 'away mode or the night' : 'away mode');
        const sel =
          '<select data-goal="' + g.id + '"><option value="">' + (g.key ? '' : 'pick the spot…') + '</option>' +
          locs.map((l) => '<option value="' + esc(l.key) + '"' + (g.key === l.key ? ' selected' : '') + '>' + esc(locLabel(l.key)) + (isFinite(l.secs) ? ' · ' + fmtDur(Math.round(l.secs)) : '') + (home ? ' ' + compass(home, l) : '') + ' (' + l.x + ',' + l.y + ')</option>').join('') +
          '</select>';
        return '<div class="row"><span style="flex:1"><b>' + esc(g.name) + '</b>' + (isFinite(secs) ? ' <span class="muted">' + fmtDur(Math.round(secs)) + ' from home</span>' : '') + ' · ' + status + '</span>' + sel +
          (g.key ? '<button data-a="farmap" data-g="' + g.id + '" title="Show this spot on the game map (hover the icon there to see who it is)">Map</button>' : '') +
          (g.doneAt ? '<button data-a="faragain" data-g="' + g.id + '" title="Go there again">Again</button>' : '<button data-a="fardone" data-g="' + g.id + '" title="Done, or I go myself">Done</button>') + '</div>';
      });
      return '<fieldset><legend>Far trips (' + when + ')</legend>' + rows.join('') +
        (locs.some((l) => /^quest location /.test(locLabel(l.key))) ? '<div class="muted">The game does not name every spot. Pick one and press <b>Map</b>: the game map jumps there; hover the icon to see who it is.</div>' : '') +
        '<div class="muted">The current tasks finish first; it banks at home on the way out (with $1,000+), does jobs on the way, and turns in / accepts on arrival. Night hours: Settings → Quests.</div></fieldset>';
    },
    // Shopping list: quest items no job gives (Black headband): have one or not, where it is sold, the plan.
    wantHtml() {
      if (!C.quests) return '';
      const rows = [];
      const seen = new Set();
      for (const quest of C.quests.list) {
        if (state.excludedQuests[quest.id]) continue;
        for (const r of quest.reqs) {
          if (r.kind !== 'wear' || !r.itemId || seen.has(baseId(r.itemId))) continue;
          seen.add(baseId(r.itemId));
          const it = G.item(r.itemId) || {};
          const worn = G.wornId(it.type) === fullId(baseId(r.itemId));
          const bag = G.bagCount(r.itemId);
          if (r.solved || worn) rows.push('<div><b>' + esc(G.itemName(r.itemId)) + '</b> · <span class="ok">you are wearing it</span></div>');
          else if (bag) rows.push('<div><b>' + esc(G.itemName(r.itemId)) + '</b> · <span class="ok">in your bag</span>, ' + (S().wearQuestItems ? 'put on next' : 'put it on yourself') + '</div>');
        }
      }
      for (const w of Object.values(state.wanted || {})) {
        if (!w) continue;
        const pl = wantedPlan(w);
        rows.push('<div><b>' + esc(w.name) + '</b> · <span class="bad">you don\'t have one</span> · ' + esc(wantedText(w).replace(/^.*?you don't have one\. /, '').replace(/ Plan: .*$/, '')) + '<br><span class="' + (pl.home ? 'ok' : 'muted') + '">→ ' + esc(pl.text) + '</span> <span class="muted">(checked ' + fmtWhen(w.at) + ')</span></div>');
      }
      const todo = questBuyList();
      if (!rows.length && !todo.length) return '';
      if (!Object.keys(state.wanted || {}).length && todo.length) rows.push('<div class="muted">' + todo.map((e) => esc(G.itemName(e.itemId))).join(', ') + ': not looked up yet.</div>');
      return '<fieldset><legend>Shopping list (quest items no job gives)</legend>' + rows.join('') + '<div class="row"><button data-a="wantnow">Look now</button><span class="muted">Hourly from anywhere; buying happens in your home town (limits: Settings → Money).</span></div></fieldset>';
    },
    jobOptions() {
      let list = [];
      if (C.jobs) list = Object.values(C.jobs.byId).map((j) => ({ id: j.id, name: j.name, ok: j.doable }));
      else {
        try {
          list = (JobList.getSortedJobs('name') || []).map((j) => ({ id: j.id, name: j.name, ok: true }));
        } catch (e) {
          list = [];
        }
      }
      list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      return list.map((j) => '<option value="' + esc(j.name) + ' (#' + j.id + ')">' + (j.ok ? '' : 'not yet: ') + '</option>').join('');
    },
    itemOptions() {
      const seen = {};
      if (C.jobs) for (const j of Object.values(C.jobs.byId)) for (const d of j.durs) for (const it of d.items) seen[it.base] = 1;
      return Object.keys(seen)
        .map((b) => ({ b, n: G.itemName(Number(b)) }))
        .sort((a, b) => a.n.localeCompare(b.n))
        .map((x) => '<option value="' + esc(x.n) + ' (#' + x.b + ')"></option>')
        .join('');
    },
    renderChain() {
      const b = UI.body();
      if (!b) return;
      const dSel = (name, val) =>
        '<select data-f="' + name + '">' + Object.keys(DUR_LABEL).map((k) => '<option value="' + k + '"' + (k === val ? ' selected' : '') + '>' + DUR_LABEL[k] + '</option>').join('') + '</select>';
      const a = UI.adding || { type: 'xp' };
      let form = '';
      if (a.type === 'xp')
        form =
          '<div class="row">Goal <select data-f="metric"><option value="xp">XP</option><option value="money">Money</option><option value="both">XP + money</option></select> Duration ' + dSel('duration', 'auto') + '</div>' +
          '<div class="row">Stop <select data-f="stop"><option value="forever">never</option><option value="hours">after hours</option><option value="level">at level</option></select> <input type="number" data-f="hours" value="8" title="hours"> h / level <input type="number" data-f="level" value="' + (G.ready() ? G.level() + 1 : 20) + '"></div>';
      else if (a.type === 'job')
        form =
          '<div class="row">Job <input list="twaf-jobs" data-f="job" style="flex:1" placeholder="type to search"><datalist id="twaf-jobs">' + UI.jobOptions() + '</datalist></div>' +
          '<div class="row">Duration ' + dSel('duration', 'long') + '</div>' +
          '<div class="row">Stop <select data-f="stop"><option value="runs">after runs</option><option value="hours">after hours</option><option value="motivation">motivation under %</option><option value="forever">never</option></select> <input type="number" data-f="num" value="10"></div>';
      else if (a.type === 'item')
        form =
          '<div class="row">Item <input list="twaf-items" data-f="item" style="flex:1" placeholder="type to search (product)"><datalist id="twaf-items">' + UI.itemOptions() + '</datalist></div>' +
          '<div class="row">Until I have <input type="number" data-f="count" value="10"> Duration ' + dSel('duration', 'auto') + '</div>';
      else if (a.type === 'quests') form = '<div class="row">Duration ' + dSel('duration', 'auto') + '</div>';
      else if (a.type === 'sleep') form = '<div class="row">Wake at energy % <input type="number" data-f="wakePct" value="100"></div>';
      else if (a.type === 'wait') form = '<div class="row">Minutes <input type="number" data-f="minutes" value="60"></div>';
      b.innerHTML =
        '<div class="muted">Objectives run top to bottom. Each one starts when the one above is done.' + (S().questPriority ? ' Quest items always go first (Settings).' : '') + '</div>' +
        state.chain
          .map(
            (o, i) =>
              '<div class="obj' + (i === state.idx ? ' cur' : '') + '"><b>' + (i + 1) + '.</b><span>' + esc(describe(o)) + (i === state.idx && state.objState[o.id] ? ' <i class="muted">(' + state.objState[o.id].runs + ' runs)</i>' : '') + '</span>' +
              '<button data-a="up" data-i="' + i + '" title="Move up">↑</button><button data-a="down" data-i="' + i + '" title="Move down">↓</button><button data-a="goto" data-i="' + i + '" title="Make this the current objective">▶</button><button data-a="del" data-i="' + i + '" title="Remove">✕</button></div>'
          )
          .join('') +
        '<div class="row"><label><input type="checkbox" data-s="loop"' + (state.loop ? ' checked' : '') + '> Start again from the top when the chain is finished</label></div>' +
        '<fieldset><legend>Add objective</legend><div class="row">Type <select data-f="type" data-a2="type">' +
        [
          ['xp', 'XP / money grind'],
          ['quests', 'Quest items'],
          ['job', 'Specific job'],
          ['item', 'Farm an item'],
          ['sleep', 'Sleep'],
          ['wait', 'Wait'],
        ]
          .map((t) => '<option value="' + t[0] + '"' + (t[0] === a.type ? ' selected' : '') + '>' + t[1] + '</option>')
          .join('') +
        '</select></div><div id="twaf-form">' + form + '</div><div class="row"><button data-a="add" class="go">Add</button></div></fieldset>';
    },
    renderQuests(force) {
      if (!UI.ready || state.ui.tab !== 'quests' || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      if (!C.quests) {
        b.innerHTML = '<p class="muted">Loading quests…</p><button data-a="loadq">Load quests</button>';
        if (!UI.questKick && G.ready()) {
          UI.questKick = true;
          UI.loadQuestTab(false);
        }
        return;
      }
      const from = queueEndPos(G.queue());
      const worked = orderedQuests();
      // v2.1.3: the repeatable quests that wait (off) are listed last, so they don't just vanish from the tab
      const quests = worked.concat(((C.quests && C.quests.list) || []).filter((q) => worked.indexOf(q) < 0));
      const listMode = S().questOrderMode === 'list';
      // Same item wanted by several quests: show the total the bot is farming for.
      const totals = {};
      quests.forEach((q) => {
        if (state.excludedQuests[q.id]) return;
        q.reqs.forEach((r) => {
          if (r.kind === 'item') totals[baseId(r.itemId)] = (totals[baseId(r.itemId)] || 0) + (r.count || 1);
        });
      });
      const missing = missingByQuest(quests);
      const html = quests.map((q, qi) => {
        const left = missing.get(q.id) || [];
        const reqs = q.reqs
          .map((r) => {
            let note = '';
            if (r.kind === 'item') {
              const have = G.bagCount(r.itemId);
              const total = totals[baseId(r.itemId)] || r.count;
              const shared = total > r.count ? ' · ' + total + ' needed across quests' : '';
              if (have >= total) note = '✓ in bag (' + have + ')' + shared;
              else if (C.jobs && from) {
                const p = planForItem(r.itemId, total - have, [], from, S().questDuration, '');
                // Quest-only drop: the quest's own "do job X" step is tried for it.
                const sib = q.reqs.filter((x) => x.kind === 'job' && C.jobs.byId[x.jobId] && C.jobs.byId[x.jobId].doable).map((x) => C.jobs.byId[x.jobId].name);
                note =
                  (p.kind === 'job'
                    ? 'bag ' + have + '/' + total + ' · ' + esc(p.why.replace(/^ → /, ''))
                    : p.kind === 'nosource' && sib.length
                      ? 'bag ' + have + '/' + total + ' · will try ' + esc(sib.join(' / ')) + ' (quest-only drop)'
                      : p.kind === 'nosource'
                        ? '<span style="color:#a3261b">no job you can do drops this</span>'
                        : '') + esc(shared);
              }
            } else if (r.solved) note = '✓';
            else if (r.kind === 'job') {
              const j = C.jobs && C.jobs.byId[r.jobId];
              const sp = j && j.doable ? stepPlan(j, r, G.queue(), S().questDuration, 600 / Math.max(1, G.maxEnergy() || 150)) : null;
              note = j
                ? j.doable
                  ? 'will do ' + esc(j.name) + (sp && sp.d ? ' ' + fmtDur(sp.d.duration) + ' ×' + sp.runs : sp ? ' (queued)' : '')
                  : '<span style="color:#a3261b">not enough labor points</span>'
                : '';
            } else if (r.kind === 'wear') note = '<span class="muted">' + (S().marketBuyQuest ? 'looked for in the home market / shops, put on when it comes' : 'equip it yourself') + '</span>';
            else if (/sword master|field ?cook training/i.test(r.info)) note = '<span class="muted">far trip (away / night)</span>';
            else if (/^Reached level|^Resolve:|^Window:|^Skill points/i.test(r.info)) note = '<span class="muted">solves itself</span>';
            else note = '<span class="muted">do it yourself</span>';
            return '<div class="r">' + (r.solved ? '☑' : '☐') + ' ' + esc(r.info) + ' <span class="muted">' + note + '</span></div>';
          })
          .join('');
        const blockedWhy = C.lastBlocked && C.lastBlocked.get(q.id); // v2.1.3
        const status = q.finishable
          ? '<b style="color:#2b6b1f">ready' + (q.employerName ? ' · turn in at ' + esc(q.employerName) : '') + '</b>'
          : q.repeatable && !S().workRepeatable
            ? '<span class="muted">repeatable: off (Settings → Quests)</span>'
            : blockedWhy
              ? '<span style="color:#a3261b" title="Its other steps wait; the energy goes to quests that can be finished">can\'t finish now: ' + esc(blockedWhy) + '</span> <button data-a="qdrop" data-qid="' + q.id + '" title="Cancel this quest in the game: one quest log slot free for new quests">Drop</button>'
              : left.length === 1
                ? '<b style="color:#9a5b00">1 thing left</b>'
                : '';
        return (
          '<div class="q"><div class="row"><label class="t"><input type="checkbox" data-q="' + q.id + '"' + (state.excludedQuests[q.id] ? '' : ' checked') + '> ' + (listMode ? qi + 1 + '. ' : '') + esc(q.title) + '</label>' +
          status +
          (listMode ? '<button data-a="qup" data-qid="' + q.id + '" title="Earlier">↑</button><button data-a="qdown" data-qid="' + q.id + '" title="Later">↓</button>' : '') +
          '</div>' + reqs + '</div>'
        );
      });
      const visits = Object.values(state.visits || {});
      const vhtml = visits.length
        ? '<fieldset><legend>To accept in person</legend>' +
          visits
            .map((v) => '<div><b>' + esc(v.name) + '</b>: ' + v.quests.map((vq) => '"' + esc(vq.title) + '"' + ((vq.reqs || []).length ? ' <span class="muted">needs ' + vq.reqs.map((r) => esc(r.kind === 'item' ? G.itemName(r.itemId) + ' ' + Math.min(G.bagCount(r.itemId), r.count) + '/' + r.count : r.info)).join(', ') + '</span>' : '')).join('; ') + '</div>')
            .join('') +
          '<div class="muted">Their items are gathered first, then the bot walks there (doing jobs on the way), accepts and turns in.</div></fieldset>'
        : '';
      // The internal priority: every stop the bot could do next, best first (value of the quests it moves on per
      // minute of effort).
      let prio = '';
      const quiet0 = C.quiet;
      C.quiet = true; // a look only: no log lines
      try {
        const pr = planQuests(G.queue(), queueEndPos(G.queue()) || G.position());
        const list = (pr.cands || []).slice(0, 8);
        if (list.length)
          prio =
            '<fieldset><legend>Priority: what it does next</legend><ol style="margin:0;padding-left:18px">' +
            list.map((c) => '<li>' + esc(c.why) + ' <span class="muted">· ' + (c.closes ? 'finishes a quest · ' : '') + '~' + Math.round(c.effort || 0) + ' min effort' + (isFinite(c.travel) && c.travel > 60 ? ', walk ' + fmtDur(Math.round(c.travel)) : ', here') + ' · score ' + (c.score || 0).toFixed(2) + '</span></li>').join('') +
            '</ol><div class="muted">Score = how close the quests it helps are to done (×3 when it finishes one) per minute of walk, work and energy. Staying put scores a bit higher.</div></fieldset>';
      } catch (e) {
        prio = '';
      } finally {
        C.quiet = quiet0;
      }
      b.innerHTML =
        '<div class="row"><button data-a="loadq">Refresh</button><button data-a="scanq" title="Ask every quest giver you know for new quests now">Look for new quests</button></div>' + prio + UI.tripHtml() + vhtml +
        '<div class="row"><span class="muted">Unticked quests are ignored. ' +
        (listMode ? 'Done in this order (↑ ↓).' : 'Order: by priority (above).') +
        ' Loaded ' + new Date(C.quests.at).toTimeString().slice(0, 5) + '.</span></div>' +
        (html.join('') || '<p class="muted">No open quests.</p>');
    },
    tripHtml() {
      const t = state.trip;
      const home = G.homeTown();
      let cur = '';
      if (t) {
        const secs = home ? wayTime(home, t) : NaN;
        cur =
          '<fieldset><legend>Trip</legend><div><b>' + esc(t.name) + '</b>' + (isFinite(secs) ? ' · ~' + fmtDur(Math.round(secs)) + ' walk from home' : '') + '</div>' +
          '<div>' + (t.bank ? 'Home first to bank everything, then there. ' : '') + 'Now: ' + esc(tripPhaseText(t)) + '.</div>' +
          (state.tripQueue || []).map((x, i) => '<div class="row"><span style="flex:1">then: ' + esc(x.name) + '</span><button class="x" data-a="deltrip" data-i="' + i + '">✕</button></div>').join('') +
          '<div class="row"><button data-a="canceltrip">Cancel this trip</button></div></fieldset>';
      }
      const places = tripPlaces();
      UI.tripOpts = places;
      return (
        cur +
        '<fieldset><legend>' + (t ? 'Plan the next trip' : 'Plan a trip (e.g. to the Master Field Cook, the sword master)') + '</legend>' +
        '<div class="row"><select data-f="tripdest" style="flex:1">' +
        places.map((pl, i) => '<option value="' + i + '">' + esc(pl.name) + (isFinite(pl.secs) ? ' · ' + fmtDur(Math.round(pl.secs)) + ' from home' : '') + '</option>').join('') +
        '<option value="xy">other spot (x, y below)</option></select></div>' +
        '<div class="row"><label>Other spot x, y</label><input type="text" data-f="tripxy" placeholder="28002, 16658" style="flex:1"></div>' +
        '<div class="row"><label>Start</label><select data-f="tripwhen"><option value="auto">when the automation bonus ends, or when I go away</option><option value="away">only when I go away (Status tab)</option><option value="now">now</option></select></div>' +
        '<div class="row"><label>Before leaving</label><select data-f="tripbank"><option value="1">walk home and bank everything</option><option value="0">go straight there</option></select></div>' +
        '<div class="row"><button data-a="plantrip" class="go">' + (t ? 'Add as the next trip' : 'Plan the trip') + '</button></div>' +
        '<div class="muted">The minimap\'s quest locations have no names: pick the one at the walk you expect (the Master Field Cook is about 5 h from home). Several trips run one after another.</div></fieldset>'
      ) + '';
    },
    num(k, label, title) {
      return '<div class="row"><label title="' + esc(title || '') + '">' + label + '</label><input type="number" data-s="' + k + '" value="' + esc(S()[k]) + '"></div>';
    },
    chk(k, label) {
      return '<div class="row"><label><input type="checkbox" data-s="' + k + '"' + (S()[k] ? ' checked' : '') + '> ' + label + '</label></div>';
    },
    // The next steps in order (recomputed every 30 s, or with the Refresh link).
    planBox() {
      if (!UI.plan || !UI.plan.length || now() - (UI.planAt || 0) > 30000) {
        UI.plan = planAhead();
        UI.planAt = now();
      }
      if (!UI.plan.length) return '<fieldset><legend>Plan</legend><div class="muted">Planned once the jobs and quests are loaded (press Start or Preview).</div></fieldset>';
      return '<fieldset><legend>Plan: what happens next <a href="#" data-a="replan">refresh</a></legend><ol style="margin:0;padding-left:18px">' + UI.plan.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ol></fieldset>';
    },
    reportLine() {
      if (!state.report) return 'starts now';
      const rep = state.report;
      const runs = Object.values(rep.jobs || {}).reduce((a, e) => a + e.n, 0);
      const lv = G.level() - rep.level0;
      return (rep.quests.length + ' quest' + (rep.quests.length === 1 ? '' : 's') + ' done, ' + runs + ' jobs' + (lv > 0 ? ', +' + lv + ' level' + (lv > 1 ? 's' : '') : '') + (Object.keys(rep.crafted || {}).length ? ', crafted' : '') + ' since ' + fmtWhen(rep.since));
    },
    renderReport() {
      if (!UI.ready || state.ui.tab !== 'report' || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      if (!G.ready()) {
        b.innerHTML = '<p class="muted">Waiting for the game to load…</p>';
        return;
      }
      b.innerHTML =
        '<div class="row"><button data-a="copyreport">Copy report</button><button data-a="newreport" title="Clears this report and starts counting from now">Start a new report</button></div>' +
        reportSections()
          .map((sec) => '<fieldset><legend>' + esc(sec.h) + '</legend>' + sec.lines.map((l) => '<div>' + esc(l) + '</div>').join('') + '</fieldset>')
          .join('') +
        '<div class="muted">Counts everything since the report started, also while the bot was stopped or the page reloaded. Jobs you cancelled before they finished are not counted.</div>';
    },
    // Items from your helper character: what is asked for, what is on its way, your wish list.
    helperHtml() {
      const s = S();
      const nameRow = '<div class="row"><label>Helper character name</label><input type="text" data-s="helperName" value="' + esc(s.helperName || '') + '" placeholder="optional" style="flex:2"></div>';
      if (!s.helperAsk) return '<fieldset><legend>Items from your helper</legend><div class="muted">Off. Optional: only if you play a second character in the same town.</div>' + nameRow + UI.chk('helperAsk', 'Ask ' + esc(s.helperName || 'my helper') + ' for items (buy orders at my home market that only it fills)') + '</fieldset>';
      const wants = helperWants();
      const posted = state.helperPosted || {};
      const rows = wants.map((w) => {
        const p = posted[w.base];
        const on = p && now() - p.at < Math.max(1, Number(s.helperDays) || 3) * 86400000 ? ' · ordered ' + fmtWhen(p.at) : '';
        return '<div>' + w.want + '× <b>' + esc(w.name) + '</b> <span class="muted">(have ' + w.have + on + '; ' + esc(w.why[0]) + ')</span></div>';
      });
      const wl = Object.keys(helperWishes()).map((k) => '<div class="row"><span style="flex:1">' + helperWishes()[k].count + '× ' + esc(G.itemName(Number(k))) + ' <span class="muted">(have ' + G.bagCount(Number(k)) + ')</span></span><button class="x" data-a="wishdel" data-b="' + k + '">✕</button></div>');
      return '<fieldset><legend>Items from ' + esc(s.helperName) + '</legend>' +
        '<div class="muted">Your player id: <b>' + esc(typeof Character !== 'undefined' ? Character.playerId : '') + '</b>. In ' + esc(s.helperName) + '\'s AutoFarm: Trades tab → Main and helper → this id and your name, once.</div>' +
        '<div><b>Asking for</b></div>' + (rows.join('') || '<div class="muted">Nothing right now.</div>') +
        '<div><b>My wish list</b></div>' + (wl.join('') || '<div class="muted">Empty.</div>') +
        '<div class="row"><input type="number" data-f="wishcount" value="10" style="width:50px"><input type="text" data-f="wishname" placeholder="item name, e.g. Corn" style="flex:1"><button data-a="wishadd">Add</button></div>' +
        UI.meetHtml() +
        UI.gearHtml() +
        UI.num('helperAskEnergy', 'Ask for a quest item once farming it takes this much energy') +
        UI.num('helperDayMax', 'At most this much $ in orders a day') +
        UI.num('helperSaveMax', 'Save cash for orders (kept out of the bank; 0 = none)') +
        '<div class="muted">Orders go up when you are in your home town, paid from the cash you carry (the cheapest first); what arrives is picked up there. With "Save cash for orders" at 0, nothing is kept out of the bank: an order goes up when you happen to carry enough at a bank stop. To move an expensive piece, set it to that price for a while; player duels wait while the cash is carried. Wearables above your level are not asked for.</div></fieldset>';
    },
    // Helper edition: which character this is; on the helper, the deliveries and bank transfers to the main character.
    roleHtml() {
      const s = S();
      const me = typeof Character !== 'undefined' ? Character : {};
      const opt = (v, l) => '<option value="' + v + '"' + ((s.helperRole || '') === v ? ' selected' : '') + '>' + l + '</option>';
      let h = '<fieldset><legend>Main and helper</legend>' +
        '<div class="muted" style="color:#a33">The West allows one account per player per world (terms, art. 5.4). A second account of your own in the same world can get both banned. You use this at your own risk.</div>' +
        '<div class="row"><label>This character is</label><select data-s="helperRole">' + opt('', 'not set up') + opt('main', 'the main character') + opt('helper', 'the helper') + '</select></div>';
      if (s.helperRole === 'main') {
        h += '<div class="row"><label>Helper\'s name</label><input type="text" data-s="helperName" value="' + esc(s.helperName || '') + '" style="flex:2"></div>' +
          UI.chk('helperAsk', 'Ask the helper for items: buy orders at my home market that it fills') +
          '<div class="muted">On the helper, pick "the helper" here and type this character\'s name <b>' + esc(strip(String(me.name || '?'))) + '</b> and player id <b>' + esc(me.playerId || '?') + '</b>. Pick the same daily meeting hour on both (below).</div>';
      } else if (s.helperRole === 'helper') {
        const ord = Object.values(state.mainOrders || {});
        h += '<div class="row"><label>Main character\'s name</label><input type="text" data-s="mainName" value="' + esc(s.mainName || '') + '" style="flex:2"></div>' +
          UI.num('mainId', 'Main character\'s player id (its Trades tab shows it)') +
          UI.chk('deliverOrders', 'Sell into its buy orders at our home market (every 10 min in town), and farm what it orders') +
          UI.chk('sendBank', 'Send bank money to it (bank transfer, in the home town, every 15 min)') +
          UI.num('sendKeep', '...keep this much in the bank ($)') +
          UI.num('sendMin', '...send only when at least this much can go ($)') +
          '<div class="muted">' + (Number(s.mainId) > 0 ? '' : '<b>Type the main character\'s player id</b>: its orders are recognised by it. ') +
          (state.mainOrdersAt ? 'Its open orders here: ' + (ord.length ? ord.map((o) => o.count + '× ' + esc(o.name) + ' ($' + num(o.price) + ')').join(', ') : 'none') + ' (read ' + fmtWhen(state.mainOrdersAt) + '). ' : 'Its orders are read every 10 min while this character is in the home town. ') +
          'Delivered so far: ' + num(Number(state.mainDelivered) || 0) + ' items; sent: $' + num(Number(state.mainSent) || 0) + '.' +
          (state.sendError ? ' Last transfer refused: ' + esc(state.sendError) + ' (next try ' + fmtWhen(state.sendNext) + ').' : '') + '</div>';
      } else h += '<div class="muted">Pick "the main character" on the character you play, and "the helper" on the second one.</div>';
      return h + '</fieldset>';
    },
    // Telegram edition: commands to the helpers and their answers (the main), or what a helper obeys (a helper).
    tgHtml() {
      const s = S();
      const role = s.helperRole;
      let h = '<fieldset><legend>Telegram commands</legend>';
      if (role !== 'main' && role !== 'helper') return h + '<div class="muted">Pick "the main character" or "the helper" above first.</div></fieldset>';
      h += UI.chk('tgOn', role === 'main' ? 'Send commands by telegram and collect the answers' : 'Obey command telegrams from ' + esc(s.mainName || 'the main character')) + UI.num('tgCheckMin', 'Check telegrams every this many minutes');
      if (role === 'main') {
        const names = tgHelperNames();
        h += '<div class="row"><label>Helpers\' names</label><input type="text" data-s="tgHelpers" value="' + esc(s.tgHelpers || '') + '" placeholder="Helper1, Helper2" style="flex:2"></div>' +
          '<textarea data-f="tgcmd" rows="3" style="width:100%" placeholder="one command per line: status · report · set farmmode xp · work Picking berries 3h · sell 10 Feather at 9"></textarea>' +
          '<div class="row"><select data-f="tgto"><option value="*">to all helpers</option>' + names.map((n) => '<option value="' + esc(n) + '">to ' + esc(n) + '</option>').join('') + '</select><button data-a="tgsend">Send</button><button data-a="tgcheck">Check answers now</button></div>' +
          '<div class="muted">The telegram goes out with the subject "AF: …". Each helper answers in the same telegram; its daily report comes as "AF report: …".</div>';
        const inbox = Array.isArray(state.tgInbox) ? state.tgInbox : [];
        h += '<div><b>Answers and reports</b></div>' + (inbox.length ? inbox.slice(0, 10).map((x) => '<details><summary>' + esc(x.from) + ' · ' + esc(x.subject) + ' · ' + fmtWhen(x.at) + '</summary><pre style="white-space:pre-wrap;font-size:11px;margin:2px 0">' + esc(x.text) + '</pre></details>').join('') : '<div class="muted">None yet.</div>');
      } else {
        const ran = Array.isArray(state.tgRan) ? state.tgRan : [];
        const d = new Date(now());
        const opt = (u) => '<option value="' + u + '"' + (Number(s.tgReportHourUtc) === u ? ' selected' : '') + '>' + pad2(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), u)).getHours()) + ':00 your time (' + pad2(u) + ':00 UTC)</option>';
        h += UI.chk('tgActions', 'Obey commands that change things (start, stop, set, sell, work, skip, place, reskill)') +
          '<div class="row"><label>Daily report to ' + esc(s.mainName || 'the main') + '</label><select data-s="tgReportHourUtc"><option value="-1"' + (Number(s.tgReportHourUtc) < 0 ? ' selected' : '') + '>off</option>' + Array.from({ length: 24 }, (_, u) => opt(u)).join('') + '</select><button data-a="tgreport">Send one now</button></div>' +
          '<div class="muted">Only telegrams whose subject starts with "AF" and that ' + esc(s.mainName || 'the main character') + ' (player id ' + esc(s.mainId || '?') + ') wrote are run, one command per line; the answer goes back in the same telegram. Without the tick above: status, quests, log, energy, places and report only.</div>' +
          '<div><b>Last commands</b></div>' + (ran.length ? ran.slice(0, 6).map((x) => '<div class="muted">' + fmtWhen(x.at) + ' · ' + esc(x.line) + '</div>').join('') : '<div class="muted">None yet.</div>');
      }
      return h + '</fieldset>';
    },
    // v2.2.0: the Upgrades box (Items tab).
    upgradeHtml() {
      const s = S();
      const sel = (k, opts) => '<select data-s="' + k + '">' + opts.map((o) => '<option value="' + o[0] + '"' + (String(s[k]) === String(o[0]) ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>';
      let h = '<fieldset><legend>Upgrades (3 of the same → one level higher)</legend>' +
        UI.chk('upgradeOn', 'Keep the copies of my gear that an upgrade needs, and tell me when 3 are ready') +
        '<div class="row"><label>Up to level</label>' + sel('upgradeTarget', [[1, '1 (3 copies)'], [2, '2 (9 copies)'], [3, '3 (27 copies)']]) + '</div>' +
        '<div class="row"><label>For</label>' + sel('upgradeKeep', [['used', 'gear I wear or a set of mine uses'], ['all', 'every upgradeable piece I own']]) + '</div>' +
        UI.chk('upgradeBuy', 'Buy the missing copies at the home-town tailor, gunsmith and general store') +
        UI.num('upgradeBuyMax', '...at most this much per piece ($)') +
        UI.num('upgradeDayMax', '...and this much a day ($)') +
        UI.chk('upgradeAuto', 'Do the upgrade myself when it costs dollars (never nuggets)') +
        UI.num('upgradeCostMax', '...at most this much per upgrade ($)') +
        UI.num('upgradeMarketMax', 'Copies the shops don\'t sell: buy on the market or order, up to this much a piece ($)');
      if (s.upgradeOn) {
        const list = upgradeTargets();
        const sh = (C.upShops && C.upShops.map) || {};
        h += list.length
          ? list.slice(0, 15).map((t) => '<div' + (t.ready >= 0 ? ' class="ok"' : '') + '>' + (t.ready >= 0 ? '<b>Ready:</b> ' : '') + esc(t.name) + ' <span class="muted">' + esc(upLevelsText(t.levels)) + (t.missing ? ' · ' + t.missing + ' more needed' + (sh[t.base] ? ' ($' + num(sh[t.base].price) + ' at the ' + sh[t.base].win.replace('building_', '') + ')' : '') : '') + '</span></div>').join('')
          : '<div class="muted">No upgradeable gear in use yet.</div>';
      }
      const seen = state.upgLearn && state.upgLearn.upgrades && state.upgLearn.upgrades.length;
      h += '<div class="muted">' + upAutoText() + ' The upgrade by hand: Inventory → "Upgrade Items" (take a worn piece off first). It costs dollars or nuggets depending on the item. ' + (seen ? 'Your upgrade was recorded: send Copy diagnostics once, so a later version can do it for you (dollars only).' : 'When you upgrade once, the bot records what the game sends (Copy diagnostics).') + ' Items that need a level under 20 can\'t be upgraded (except the donkey and grey rags). Upgraded items sell to the shops (same price) but not on the market.</div>';
      return h + '</fieldset>';
    },
    // The daily meeting in the home town (same hour on both computers: stored in UTC, shown in your own time).
    meetHtml() {
      const s = S();
      const d = new Date(now());
      const opt = (u) => {
        const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), u, 0, 0));
        return '<option value="' + u + '"' + (Number(s.meetHourUtc) === u ? ' selected' : '') + '>' + pad2(t.getHours()) + ':00 your time (' + pad2(u) + ':00 UTC)</option>';
      };
      const m = meetIn();
      const state2 = m == null ? 'off' : state.meetDay === utcDay() ? 'done today' : m <= 0 ? '<b class="ok">now</b>' : 'next in ' + fmtSpan(m * 60000);
      return '<div class="row"><label>Daily meeting at home</label><select data-s="meetHourUtc"><option value="-1"' + (Number(s.meetHourUtc) < 0 ? ' selected' : '') + '>off</option>' + Array.from({ length: 24 }, (_, u) => opt(u)).join('') + '</select></div>' +
        '<div class="muted">Meeting: ' + state2 + '. Both characters walk home (if within 45 min) and wait ' + (Number(s.meetWaitMin) || 30) + ' min: orders go up, ' + esc(s.helperName) + ' delivers, everything is picked up. Set the same hour on both (it is the same on both computers, whatever their clocks). Orders also work without meeting: they wait 3 days.</div>';
    },
    // One-time gear transfer: on the helper, copy its spare clothes and weapons; on the main character, paste them to order them.
    gearHtml() {
      const s = S();
      const all = bagGear();
      const giving = isHelperChar();
      const list = all.length
        ? all.slice(0, 60).map((g) => '<div><label><input type="checkbox" data-gear="' + g.base + '" data-n="' + (g.spare || g.count) + '"' + (g.spare ? ' checked' : '') + '> ' + (g.spare || g.count) + '× ' + esc(g.name) + (g.weapon ? ' <span class="muted">weapon</span>' : '') + (g.level ? ' <span class="muted">level ' + g.level + '</span>' : '') + (g.spare ? '' : ' <span class="muted">(a set uses it)</span>') + '</label></div>').join('')
        : '<div class="muted">No clothes or weapons in the bag (what you wear is never listed).</div>';
      const spare = all.filter((g) => g.spare);
      const head = '<details data-sec="gearxfer"' + ((state.ui.secs || {}).gearxfer || giving ? ' open' : '') + '><summary><b>One-time gear transfer</b> (' + (giving ? 'send spare gear to your main character' : 'gear from ' + esc(s.helperName)) + ')</summary>';
      // The helper character: tick what to send and copy the list. Items only go from the helper to you.
      if (giving)
        return head +
          '<div class="muted">This is ' + esc(s.helperName) + '. Tick what to send (the spare pieces are ticked) and press <b>Copy the ticked gear</b>, then paste it on the main character. What it wears is never listed.</div>' +
          list +
          '<div class="row"><button data-a="gearcopy"' + (all.length ? '' : ' disabled') + '>Copy the ticked gear</button><span class="muted">' + spare.length + ' spare</span></div>' +
          (UI.gearText ? '<textarea readonly rows="4" style="width:100%">' + esc(UI.gearText) + '</textarea><div class="muted">Copied. If the copy did not work, select the text above.</div>' : '') +
          '</details>';
      // Your main character: paste the helper's list and order it.
      return head +
        '<div class="muted">Paste the list from ' + esc(s.helperName) + ' (it has item ids: no names to type) and press <b>Order these</b>. Each piece gets a $1 buy order at your home market; ' + esc(s.helperName) + '\'s helper fills them. Pieces you already have, or above your level, are skipped.</div>' +
        '<textarea data-f="gearlist" rows="4" style="width:100%" placeholder="1× Precise crossbow (level 18) #106000">' + esc(UI.gearText || '') + '</textarea>' +
        '<div class="row"><button data-a="gearorder">Order these</button></div></details>';
    },
    // Skill points: where the next ones go (XP focus: the locked job with more XP per energy).
    skillHtml() {
      const s = S();
      const t = s.skillFocus === 'xp' ? xpUnlockTarget() : null;
      const sel = '<div class="row"><label>Free skill points</label><select data-s="skillFocus"><option value="xp"' + (s.skillFocus === 'xp' ? ' selected' : '') + '>open jobs with more XP</option><option value="build"' + (s.skillFocus !== 'xp' ? ' selected' : '') + '>construction</option></select></div>';
      const seen = state.skillSeen ? '<div class="muted">Unspent: ' + state.skillSeen.a + ' attribute, ' + state.skillSeen.s + ' skill points (checked ' + fmtWhen(state.skillSeen.at) + ').</div>' : '';
      const line = !s.autoSkills
        ? '<div class="muted">Spending skill points is off (Settings → Skill points and town).</div>'
        : t
          ? '<div>Next goal: <b>' + esc(t.job.name) + '</b>, ' + t.xp.toFixed(1) + ' XP per energy (your best now ' + t.best.toFixed(1) + '). Needs ' + Math.ceil(t.short) + ' more labor points ≈ ' + t.pts + ' points in ' + esc(SKILL_NAME[t.skill]) + '.</div>'
          : s.skillFocus === 'xp'
            ? '<div class="muted">No locked job gives clearly more XP per energy than what you can do: new points go to construction.</div>'
            : '<div class="muted">New points go to construction (a few open a job a quest needs).</div>';
      return '<fieldset><legend>Skill points</legend><div>New points: <b>' + focusLabel(skillFocusNow()) + '</b>. Build, skills and the shaman: <b>Skills</b> tab.</div>' + seen + '</fieldset>';
    },
    // Farm tab: quests, or the best XP / money jobs for a while (away for a day or two).
    // Level up tab: one switch for XP, progress and pace, duels (risk vs reward), food and buffs, trades.
    renderLevel(force) {
      const LT = state.ui.tab;
      if (!UI.ready || (LT !== 'level' && LT !== 'duels' && LT !== 'trades') || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      if (!G.ready()) {
        b.innerHTML = '<p class="muted">Waiting for the game to load…</p>';
        return;
      }
      const ae = document.activeElement;
      if (!force && ae && b.contains(ae) && /^(BUTTON|SELECT|INPUT)$/.test(ae.tagName)) return;
      const s = S();
      const lu = state.levelUp || {};
      const on = levelUpOn();
      const lv = G.level();
      const xp = G.xp();
      const a0 = levelStart(lv);
      const z = levelStart(lv + 1);
      const frac = xp != null && z > a0 ? Math.max(0, Math.min(1, (xp - a0) / (z - a0))) : 0;
      const r1 = xpRate(1);
      const r6 = xpRate(6);
      const r24 = xpRate(24);
      const rate = r6 || r24 || r1;
      const bar = (f, color) => '<div style="height:8px;background:#d9c49a;border-radius:4px;overflow:hidden;margin:2px 0"><div style="height:100%;width:' + Math.round(Math.max(0, Math.min(1, f)) * 100) + '%;background:' + color + '"></div></div>';
      const lenBtns = (cls) => [[0, 'until I stop'], [12, '12 h'], [24, '24 h'], [48, '48 h']].map((x) => '<button data-a="lvlon" data-h="' + x[0] + '"' + (cls && x[0] === 0 ? ' class="go"' : '') + '>' + (cls && x[0] === 0 ? 'Level up ' : '') + x[1] + '</button>').join('');
      let html = '<fieldset><legend>Level up mode</legend>';
      if (on) {
        const gained = lv - (lu.lv0 || lv);
        const got = xp != null && lu.xp0 != null ? xp - lu.xp0 : null;
        html +=
          '<div class="now"><b class="ok">ON</b> since ' + fmtWhen(lu.since) + (lu.until ? ', until ' + fmtWhen(lu.until) + ' (' + fmtSpan(lu.until - now()) + ' left)' : ', until you stop it') + ' · ' + (got != null ? '+' + num(got) + ' XP · ' : '') + (gained > 0 ? '<b class="ok">+' + gained + ' level' + (gained > 1 ? 's' : '') + '</b>' : 'no new level yet') + '</div>' +
          '<div class="row"><button class="stop" data-a="lvloff">Stop (my own settings back)</button><span class="muted">New length:</span>' + lenBtns(false) + '</div>';
      } else {
        html +=
          '<div>Leave it running and come back to level-ups: XP jobs only (quests wait; finished ones are still turned in), the best clothes for each job, energy items before sleeping, the fastest horse for walks, and duels (Duels tab). Stop puts your own settings back.</div>' +
          '<div class="row">' + lenBtns(true) + '</div>';
        if (lu.last) html += '<div class="muted">Last run: ' + fmtWhen(lu.last.since) + ' → ' + fmtWhen(lu.last.end) + ', level ' + lu.last.lv0 + ' → ' + lu.last.lv1 + (lu.last.xp != null ? ', +' + num(lu.last.xp) + ' XP' : '') + '.</div>';
      }
      html += '</fieldset>';

      html +=
        '<fieldset><legend>Level ' + lv + ' → ' + (lv + 1) + '</legend>' + bar(frac, '#5a8f3c') +
        '<div>' + (xp != null && xp >= a0 && xp <= z ? num(xp - a0) + ' / ' + num(z - a0) + ' XP (' + num(Math.max(0, z - xp)) + ' to go)' : xp != null ? num(xp) + ' XP' : 'XP not shown by the game here') + '</div>' +
        '<div>Pace: ' + (r1 ? num(Math.round(r1)) : '–') + ' XP/h (1 h) · ' + (r6 ? num(Math.round(r6)) : '–') + ' (6 h) · ' + (r24 ? num(Math.round(r24)) : '–') + ' (24 h)</div>' +
        (rate > 0 && xp != null
          ? '<div>Next level in ~' + fmtSpan(((z - xp) / rate) * 3600000) + ' · in 24 h: level ' + levelAt(xp + rate * 24) + ' · in 48 h: level ' + levelAt(xp + rate * 48) + '</div>'
          : '<div class="muted">The pace shows after half an hour.</div>') +
        '<div style="display:grid;grid-template-columns:70px 1fr;gap:0 6px;align-items:center;margin-top:4px">' +
        '<span>Energy</span><span>' + bar(pct(G.energy(), G.maxEnergy()) / 100, '#3c6f8f') + '</span>' +
        '<span>HP</span><span>' + bar(pct(G.health(), G.maxHealth()) / 100, '#a33') + '</span></div>' +
        '<div>' + G.energy() + '/' + G.maxEnergy() + ' energy · ' + G.health() + '/' + G.maxHealth() + ' HP · $' + num(G.cash()) + ' cash' + (Character.deposit != null ? ' · $' + num(Number(Character.deposit) || 0) + ' banked' : '') + '</div>' +
        '<div class="muted">Now: ' + esc(lastPlanText || '—') + '</div></fieldset>';

      const hLevel = html;
      html = '';
      // Duels
      const rk = riskKey();
      const R0 = RISK[rk];
      const riskBtn = (k) => '<button data-a="risk" data-m="' + k + '"' + ((s.duelPlayers || s.duelNpc ? rk : 'off') === k ? ' class="go"' : '') + '>' + RISK[k].label + '</button>';
      const duelsOn = (s.duelPlayers || s.duelNpc) && rk !== 'off';
      const hist = duelHist();
      const decided = hist.filter((d) => d.won != null);
      const wins = decided.filter((d) => d.won).length;
      const pp = duelPayoff('player');
      const np = duelPayoff('npc');
      const pdc = dayCount('pduels').n;
      const ndc = state.duels && state.duels.day === localDate(new Date()) ? state.duels.n : 0;
      const paused = Math.max(state.pduelPause || 0, (state.duels && state.duels.pauseUntil) || 0);
      html +=
        '<fieldset><legend>Duels: risk vs reward</legend><div class="row">' + ['off', 'safe', 'balanced', 'bold', 'hunt'].map(riskBtn).join('') + '</div>' +
        (duelsOn && rk === 'hunt'
          ? '<div><b>Hunt</b>: every player within ' + (duelWalkSecs() / 60) + ' min whose win chance is ' + huntPct() + '%+, checked every 3 minutes, also on long trips (XP is not compared with jobs), with up to $' + num(playerDuelCashMax()) + ' on you and HP ' + (Number(s.duelHuntHpPct) || 60) + '%+. After a loss: 1 h pause.</div>' +
            '<div>Today: ' + pdc + '/' + (Number(s.duelPlayersPerDay) || 0) + ' player · ' + ndc + '/' + (Number(s.duelNpcPerDay) || 0) + ' saloon NPC' + (paused > now() ? ' · <b>paused</b> until ' + fmtWhen(paused) : '') + '</div>'
          : '') +
        UI.num('duelHuntPct', 'Hunt: least win chance (%)') + UI.num('duelHuntWalkMin', 'Hunt: walk at most (min)') + UI.num('duelHuntMaxCash', 'Hunt: duel with up to this much cash on you ($)') + UI.num('duelHuntHpPct', 'Hunt: duel from this much HP (%)') + UI.num('duelPlayersPerDay', 'Player duels a day at most') +
        UI.num('duelEnergyPct', 'Duels use at most this % of the day\'s energy (0 = no limit)') +
        UI.chk('duelSession', 'Duels as their own task: let the queue run empty, put the duel set on, then duel (the game won\'t change clothes while a duel is queued)') +
        UI.num('duelNpcMin', 'The first this many NPC duels a day only need the win chance') + UI.num('duelGapMin', 'Minutes between duel sessions') +
        '<div class="muted">Energy today: duels ' + duelEnergyToday() + ', jobs and construction ' + workEnergyToday() + '. Max energy is 100 whatever your skills (150 only with the "More energy" premium, nuggets: the bot never buys it), so the limit keeps most of it for quests and jobs. Quest fights and the 3 daily-order NPC duels don\'t count.</div>' +
        (duelsOn && rk === 'hunt'
          ? ''
          : duelsOn
          ? '<div>' + R0.label + ': a duel needs a win chance of ' + Math.round(R0.pMin * 100) + '%+ and must pay' + (R0.ratio !== 1 ? ' ' + R0.ratio + '×' : '') + ' at least as much XP per energy as the best job (a loss counts ' + R0.lossW + '× a win). After a loss: ' + R0.pauseH + ' h pause.</div>' +
            '<div>Today: ' + pdc + '/' + (Number(s.duelPlayersPerDay) || 0) + ' player' + (s.duelPlayers ? '' : ' (off)') + ' · ' + ndc + '/' + (Number(s.duelNpcPerDay) || 0) + ' saloon NPC' + (s.duelNpc ? '' : ' (off)') + (paused > now() ? ' · <b>paused</b> until ' + fmtWhen(paused) : '') + '</div>'
          : '<div class="muted">Off: the bot starts no duels. Others can still challenge you, so the cash-safety walk stays on.</div>') +
        '<div>Record: ' + wins + ' won, ' + (decided.length - wins) + ' lost · a won player duel pays ~' + num(Math.round(pp.xp)) + ' XP' + (pp.learned ? '' : ' (a guess until the first wins)') + ', NPC ~' + num(Math.round(np.xp)) + ' XP · ~' + Math.round(pp.energy) + ' energy a duel · best job ' + bestJobXpPE().toFixed(1) + ' XP/energy</div>' +
        '<div class="row"><label>Duel buffs</label><select data-s="duelBuffs">' + [['never', 'never use'], ['close', 'only when it turns a close duel into a good one'], ['always', 'before every player duel worth it']].map((o) => '<option value="' + o[0] + '"' + (s.duelBuffs === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>' +
        '<div class="muted">' + duelBuffItems().length + ' duel buff item(s) in the bag; at most one every 3 h. Safety: cash over $' + num(s.duelSafeCash) + ' is banked; player duels only with $' + num(s.duelMaxCash) + ' or less on you and HP ' + s.duelMinHpPct + '%+; never your town or alliance; idle and asleep you stand in the duel set.</div>';
      const sc = C.duelScan;
      html += '<div class="row" style="margin-top:4px"><button data-a="duelscan">Check opponents now</button>' + (sc ? '<span class="muted">checked ' + fmtWhen(sc.at) + ' (your duel level ' + sc.mine + ')</span>' : '') + '</div>';
      if (C.duelScanErr) html += '<div class="muted">' + esc(C.duelScanErr) + '</div>';
      if (sc && sc.list.length)
        html += '<table style="width:100%;border-collapse:collapse"><tr class="muted"><td>Opponent</td><td>Duel lv</td><td>Win</td><td>XP/energy</td><td></td></tr>' +
          sc.list.map((o) => '<tr><td>' + esc(o.name) + (o.cls ? ' <span class="muted">' + esc(String(o.cls)) + '</span>' : '') + (o.way ? ' <span class="muted">' + Math.max(1, Math.round(o.way / 60)) + ' min</span>' : '') + '</td><td>' + o.dl + '</td><td>' + Math.round(o.j.p * 100) + '%</td><td>' + o.j.perE.toFixed(1) + '</td><td class="' + (o.j.ok ? 'ok' : 'muted') + '">' + esc(o.j.why) + '</td></tr>').join('') + '</table>';
      else if (sc) html += '<div class="muted">No one you may duel within ' + duelWalkSecs() / 60 + ' min.</div>';
      if (C.npcScan && C.npcScan.list.length)
        html += '<div class="muted" style="margin-top:4px">Saloon NPCs (' + fmtWhen(C.npcScan.at) + '): ' + C.npcScan.list.map((o) => esc(o.name) + ' lv ' + o.lv + ' ' + Math.round(o.j.p * 100) + '%' + (o.j.ok ? ' ✓' : '')).join(' · ') + '</div>';
      if (hist.length)
        html += '<div style="margin-top:4px"><b>Last duels</b></div>' + hist.slice(-6).reverse().map((d) => '<div class="' + (d.won ? 'ok' : 'muted') + '"' + (d.won === false ? ' style="color:#a33"' : '') + '>' + fmtWhen(d.at) + ' ' + (d.kind === 'npc' ? 'NPC ' : '') + esc(d.name || '?') + ': ' + (d.won == null ? 'unclear' : d.won ? 'won' : 'lost') + (d.xp ? ', +' + d.xp + ' XP' : '') + (d.cash ? ', ' + (d.cash > 0 ? '+' : '-') + '$' + num(Math.abs(d.cash)) : '') + (d.bounty ? ', bounty $' + num(d.bounty) : '') + (d.buff ? ', buff' : '') + '</div>').join('');
      html += '</fieldset>';

      // v1.9.8: bounty hunting
      {
        const bs = C.bountyScan;
        const wl = wantedList();
        const req = state.bountyReq;
        const bd = dayCount('bounties').n;
        let b = '<fieldset><legend>Bounty hunting</legend>';
        if (noDuels()) b += '<div class="muted">This character doesn\'t duel: no bounty hunting.' + (isHelperChar() && !S().noDuels ? ' (Update the helper script to 1.3.6: it switches duels on here.)' : '') + '</div>';
        else {
          b += UI.chk('bountyHunt', 'Hunt bounties: duel players on the Sheriff\'s wanted list') +
            UI.num('bountyMin', 'Least bounty ($)') + UI.num('bountyWalkMin', 'Walk at most (min)') + UI.num('bountyMinPct', 'Least win chance (%)') + UI.num('bountyPerDay', 'Bounty duels a day at most');
          b += '<div>' + (!s.bountyHunt
            ? 'Off.'
            : !s.duelPlayers || rk === 'off'
            ? '<b>Waiting:</b> player duels are off (pick a risk level above).'
            : 'On: today ' + bd + '/' + (Number(s.bountyPerDay) || 0) + (paused > now() ? ' · <b>paused</b> until ' + fmtWhen(paused) : '') + '. A wanted player within ' + bountyWalkSecs() / 60 + ' min with a bounty of $' + num(Number(s.bountyMin) || 0) + '+ and a win chance of ' + bountyPct() + '%+ is dueled; the best bounty × odds first. Same safety as player duels (cash banked, HP ' + s.duelMinHpPct + '%+, never your town or alliance, a loss pauses duels); they don\'t count against the player duels a day.') + '</div>';
          b += '<div class="muted">Wanted list: ' + (req
            ? 'read ' + (state.wanted && state.wanted.at ? fmtWhen(state.wanted.at) : '(again soon)') + ', ' + wl.length + ' player' + (wl.length === 1 ? '' : 's') + ' with a bounty (' + (req.by === 'watched' ? 'learned from your Sheriff window' : req.by === 'code' ? 'from the game\'s code' : 'found by trying') + ').'
            : 'not read yet. If it stays like this: open your town\'s Sheriff and its bounties once, and the bot learns the list from that.' + (C.wantedErr ? ' <span title="' + esc(C.wantedErr) + '">(tried)</span>' : '')) + '</div>';
          b += '<div class="row" style="margin-top:4px"><button data-a="bountyscan">Check the wanted list now</button>' + (bs ? '<span class="muted">checked ' + fmtWhen(bs.at) + '</span>' : '') + '</div>';
          if (bs && bs.error) b += '<div class="muted">' + esc(bs.error) + '</div>';
          if (bs && bs.rows.length)
            b += '<table style="width:100%;border-collapse:collapse"><tr class="muted"><td>Wanted</td><td>Bounty</td><td>Duel lv</td><td>Win</td><td></td></tr>' +
              bs.rows.map((o) => '<tr><td>' + esc(o.name) + (o.way ? ' <span class="muted">' + Math.max(1, Math.round(o.way / 60)) + ' min</span>' : '') + '</td><td>$' + num(o.bounty) + '</td><td>' + (o.dl || '–') + '</td><td>' + (o.p != null ? Math.round(o.p * 100) + '%' : '–') + '</td><td class="' + (o.ok ? 'ok' : 'muted') + '">' + esc(o.why) + '</td></tr>').join('') + '</table>';
          else if (wl.length) b += '<div class="muted">' + wl.slice(0, 8).map((w) => esc(w.name || '#' + w.id) + ' $' + num(w.bounty)).join(' · ') + '</div>';
          const bl = (state.bountyLog || []).slice(-5).reverse();
          if (bl.length) b += '<div style="margin-top:4px"><b>Bounty duels</b></div>' + bl.map((x) => '<div class="' + (x.won ? 'ok' : 'muted') + '">' + fmtWhen(x.at) + ' ' + esc(x.name) + ' ($' + num(x.bounty) + '): ' + (x.won == null ? 'unclear' : x.won ? 'won' + (x.cash > 0 ? ', cash +$' + num(x.cash) : '') : 'lost') + '</div>').join('');
        }
        html += b + '</fieldset>';
      }

      // The duel set: worn for every duel and (in Level up mode) while idle or asleep, when someone may challenge you.
      {
        const st = duelStyle();
        const w = setWear('duel') || {};
        const names = Object.keys(w).filter((k) => Number(w[k])).map((k) => esc(G.itemName(w[k]))).join(', ');
        html +=
          '<fieldset><legend>Duel clothes (auto-equip)</legend>' +
          '<div>Style: <b>' + st + '</b> ' + (S().duelStyle === 'auto' ? '<span class="muted">(auto, by your Vigor and Shooting: Skills tab)</span>' : '') + '. Weights: <span class="muted">' + esc(Object.keys(duelWeights()).map((k) => SKILL_NAME[k] + ' ' + duelWeights()[k]).join(', ')) + '</span></div>' +
          '<div>Duel set: ' + (names || '<span class="muted">the game\'s item calculator isn\'t available here</span>') + '</div>' +
          UI.chk('autoEquip', 'Auto-equip: best clothes for each job, the duel set for duels, the fastest horse for walks') +
          '<div class="row"><button data-a="wearset" data-set="duel">Wear the duel set now</button></div></fieldset>';
      }
      const hDuels = html;
      html = '';
      // Items
      const helpers = usableHelpers();
      const line = (kind, label, amt) => {
        const l = helpers.filter((o) => o.kind === kind);
        return '<div><b>' + label + '</b> ' + (l.length ? l.map((o) => o.x.count + '× ' + esc(G.itemName(o.x.itemId)) + (amt ? ' <span class="muted">(' + (amt(o.x.item) ? '+' + amt(o.x.item) : 'amount not shown') + ')</span>' : '')).join(', ') : '<span class="muted">none</span>') + '</div>';
      };
      html +=
        '<fieldset><legend>Food, drinks and buffs</legend>' +
        UI.chk('useItems', 'Use XP and money items at once, health items when hurt') +
        UI.chk('energyFirst', 'Out of energy: eat or drink an energy item before going to sleep (the smallest that is enough)') +
        line('energy', 'Energy', energyAmt) + line('hp', 'Health', hpAmt) + line('xp', 'XP', null) + line('money', 'Money', null) +
        '<div><b>Duel buffs</b> ' + (duelBuffItems().length ? duelBuffItems().map((x) => x.count + '× ' + esc(G.itemName(x.itemId))).join(', ') : '<span class="muted">none</span>') + '</div>' +
        '<div class="muted">"Never use" for single items is on the Items tab. Items for fort battles are never used.</div></fieldset>';

      const hItems = html;
      html = '';
      // Trades
      html += UI.roleHtml();
      html += UI.tgHtml();
      html += '<fieldset><legend>Trades with ' + esc(isHelperChar() ? mainLabel() : s.helperName || 'a helper character') + '</legend>';
      if (!s.helperName && !isHelperChar()) {
        html += '<div class="muted">No helper character is set up (that is optional). If you play a second character in the same town, put its name under "Items from your helper" on the Items tab and tick "Ask … for items": buy orders then go up at your home market for it to fill.</div>';
      } else if (isHelperChar()) {
        html += '<div class="muted">This is the helper character: ' + (s.helperRole === 'helper' ? 'it delivers into ' + esc(mainLabel()) + '\'s buy orders (Main and helper, above).' : 'its helper script delivers into the main character\'s buy orders (its own panel shows them).') + '</div>' + UI.meetHtml();
      } else {
        const rows = tradeRows();
        const of = C.offers;
        if (G.homeTown() && (!of || now() - of.at > 15 * 60000) && !C.offersBusy) readOwnOffers(false).then(() => UI.renderLevel(true)).catch(() => {});
        html +=
          UI.meetHtml() +
          (rows.length
            ? '<table style="width:100%;border-collapse:collapse;margin-top:4px">' + rows.map((r) => '<tr><td>' + esc(r.name) + (r.gear ? ' <span class="muted">gear</span>' : '') + '</td><td class="' + r.cls + '">' + esc(r.st) + '</td></tr>').join('') + '</table>'
            : '<div class="muted">Nothing asked for. Gear: Items tab → One-time gear transfer; quest items are asked for by themselves.</div>') +
          '<div class="muted">' + (of ? (of.error ? 'Could not read your order list: ' + esc(of.error) : 'Your order list (' + of.list.length + ' open) read ' + fmtWhen(of.at)) : 'Your order list is read when you open this tab.') + '</div>' +
          '<div class="row"><button data-a="offers">Check my orders</button>' + (G.inHomeTown() ? '<button data-a="askpost">Post orders now</button>' : '<span class="muted">Orders go up in ' + esc((G.homeTown() && G.homeTown().name) || 'the home town') + '.</span>') + '</div>';
        const got = ((R().extra && R().extra.market) || []).filter((e) => /^Received/.test(e.text)).slice(-6).reverse();
        if (got.length) html += '<div><b>Received</b></div>' + got.map((e) => '<div class="ok">' + fmtWhen(e.t) + ' ' + esc(e.text.replace(/^Received /, '')) + '</div>').join('');
      }
      html += '</fieldset>';
      b.innerHTML = LT === 'duels' ? hDuels : LT === 'trades' ? html + UI.tradeNote() : hLevel + hItems;
    },
    tradeNote() {
      const hn = esc(isHelperChar() ? 'this character' : S().helperName || 'the helper'); // helper edition: named right on both sides
      return '<fieldset><legend>How the swap works</legend><div class="muted">The main character posts a buy order at the home-town market for each piece (at the shop price, up to 4× when the game says "too low"; the money goes to ' + hn + ', which sends it back). Only ' + hn + ' fills them (in the helper edition by itself, every 10 minutes in town); the main character picks them up next time home. Items the game won\'t let on the market ("can\'t be sold") leave the list. Gear orders are paid from the cash you carry (that much is kept out of the bank) and don\'t count against "helper orders a day".</div></fieldset>';
    },
    // v2.0.6: the one-time reskill box (Skills tab): pick the build, see every point it moves and the price, set your
    // limit, Start (a confirm box repeats all of it). While it runs: how far it got, what it spent, Stop.
    reskillBox(ov) {
      const s = S();
      const rs = state.reskill;
      const opt = (k, v, l) => '<option value="' + v + '"' + (String(s[k]) === v ? ' selected' : '') + '>' + l + '</option>';
      const per = Number(state.shamanCost) || 0;
      let h = '<fieldset><legend>One-time reskill (shaman)</legend>';
      if (rs && rs.status === 'running') {
        const sh = state.shift && state.shift.reskill ? state.shift : null;
        h += '<div><b>Running: ' + esc(reskillLabel(rs.build)) + '</b> · ' + rs.done + ' of ' + rs.total + ' points moved · $' + num(rs.spent) + ' of $' + num(rs.cap) + ' spent</div>';
        h += '<div class="muted">' + (sh ? 'Day ' + sh.day + ': ' + (sh.status === 'semi' ? 'waiting for you at the shaman (Skill shift, below)' : esc(moveText(sh.from)) + ' → ' + esc(moveText(sh.to)) + ' once the queue is empty') : (Number(rs.nextAt) || 0) > now() ? 'Next day\'s points: ' + fmtWhen(rs.nextAt) : 'The first day\'s points are planned on the bot\'s next round (it has to be running).') + '</div>';
        if (!s.autoSkills) h += '<div class="bad">Waiting: "Spend new skill points by myself" (above) is off.</div>';
        h += '<div class="row"><button data-a="reskillstop">Stop the reskill</button></div></fieldset>';
        return h;
      }
      if (rs) h += '<div class="muted">Last reskill (' + esc(reskillLabel(rs.build)) + ', ' + fmtWhen(rs.at) + '): ' + (rs.status === 'done' ? 'done' : rs.status === 'limit' ? 'paused at your limit' : 'stopped') + ', ' + rs.done + ' of ' + rs.total + ' points for $' + num(rs.spent) + ' of $' + num(rs.cap) + '.</div>';
      const b = reskillBuild();
      h += '<div class="row"><label>Build</label><select data-s="reskillBuild">' + opt('reskillBuild', 'auto', 'auto (now: ' + reskillLabel(b) + ')') + opt('reskillBuild', 'jobs', 'jobs & quests first (the default)') + opt('reskillBuild', 'balanced', 'balanced (more duel skills)') + '</select></div>';
      h += '<div class="muted">' + (b === 'jobs'
        ? 'About 60 % the skills of your best jobs per energy, your quest jobs, your crafting-material jobs and the next job worth opening; 15 % health, toughness, reflex (less HP lost at work, less sleeping); 10 % riding (long quest walks); 15 % duel skills. No fort battle skills. No skill raises energy itself: this gets more out of each energy point.'
        : 'About 40 % ' + (noDuels() ? 'job' : duelStyle() + ' duel') + ' skills, 40 % the skills of your best XP and quest jobs, 20 % health, toughness, reflex. Duel skills are never lowered.') + (isHelperChar() && s.buildTown ? ' Construction stays (this character builds the town).' : '') + ' No point leaves a skill a key job needs to stay doable' + (s.shiftKeepWorked ? ', or a skill the jobs you work most use (they would get more dangerous)' : '') + '. Attribute points stay where they are; new ones go where the build says.</div>';
      if (!ov) return h + '<div class="muted">Needs your skills (reading them…).</div></fieldset>';
      if (!C.jobs) return h + '<div class="muted">Needs the job list (it loads with the bot, or open this tab with the game loaded).</div></fieldset>';
      const p = reskillPlan(b);
      const pnotes = p && p.notes && p.notes.length ? '<div class="muted">' + esc(p.notes.join('; ')) + '.</div>' : '';
      if (!p || !p.total) return h + '<div class="ok">Nothing to move: your points already sit where this build wants them.</div>' + pnotes + '</fieldset>';
      h += '<div><b>Moves ' + p.total + ' points:</b> ' + esc(moveText(p.from)) + ' → ' + esc(moveText(p.to)) + '</div>' + pnotes;
      h += '<div class="muted">Price: ' + (per > 0 ? 'about $' + num(Math.round(per)) + ' a point at your last shaman use → at least ~$' + num(Math.round(per * p.total)) + ' for all ' + p.total + '. The shaman\'s price rises with each point and drops again over the days, so it can cost more; the bot checks the price after every point and stops before your limit.' : 'not known yet. The first day is one step for you in the shaman window, which shows the price before you press OK; the bot learns it from that.') + ' Dollars only, never nuggets or bonds.</div>';
      h += UI.num('reskillPerDay', 'Points a day (0 = all at once)') + UI.num('reskillMaxCost', 'Dollar limit for the whole reskill');
      const cap = Math.floor(Number(s.reskillMaxCost) || 0);
      if (rs && (rs.status === 'limit' || rs.status === 'stopped') && rs.build === b) h += '<div class="row"><button data-a="reskillgo" class="go"' + (cap > rs.spent ? '' : ' disabled') + '>Go on (limit $' + num(cap) + ' in all)</button><span class="muted">' + (cap > rs.spent ? '' : 'set a limit above the $' + num(rs.spent) + ' spent') + '</span></div>';
      h += '<div class="row"><button data-a="reskillstart" class="go"' + (cap > 0 ? '' : ' disabled') + '>' + (cap > 0 ? 'Start the reskill (at most $' + num(cap) + ')' : 'Set a dollar limit to start') + '</button></div>';
      h += '<div class="muted">It moves the points a day at a time when the queue is empty (nothing queued is touched; no new tasks while the shaman works), keeps that cash out of the bank, and from then on puts new points into this build.</div>';
      return h + '</fieldset>';
    },
    // Skills tab: your build (where new points go), your skills, and the shaman's plan for points in the wrong place.
    renderSkills(force) {
      if (!UI.ready || state.ui.tab !== 'skills' || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      if (!G.ready()) {
        b.innerHTML = '<p class="muted">Waiting for the game to load…</p>';
        return;
      }
      const ae = document.activeElement;
      if (!force && ae && b.contains(ae) && /^(BUTTON|SELECT|INPUT)$/.test(ae.tagName)) return;
      const s = S();
      const ov = C.skillOv;
      if ((!ov || now() - ov.at > 10 * 60000) && !C.skillOvBusy) {
        C.skillOvBusy = true;
        loadSkillOverview(true)
          .then((r) => {
            C.skillOvErr = r && r.error ? r.error : '';
          })
          .catch((e) => (C.skillOvErr = e.message))
          .then(() => {
            C.skillOvBusy = false;
            UI.renderSkills(true);
          });
      }
      const focus = skillFocusNow();
      const style = duelStyle();
      const opt = (k, v, l) => '<option value="' + v + '"' + (String(s[k]) === v ? ' selected' : '') + '>' + l + '</option>';
      let html =
        (noDuels() ? '<div class="muted" style="margin-bottom:4px">This character doesn\'t duel' + (isHelperChar() ? ' (the helper; helper 1.3.6 switches duels on)' : '') + ': its points go to XP jobs and health.</div>' : '') +
        '<fieldset><legend>Your build</legend>' +
        UI.chk('autoSkills', 'Spend new skill points by myself (each level: 1 attribute, 3 skill points)') +
        '<div class="row"><label>New points go to</label><select data-s="skillFocus">' +
        opt('skillFocus', 'balanced', 'balanced: duel skills, XP jobs and health') + opt('skillFocus', 'jobs', 'jobs & quests first: job, quest, crafting skills, health, riding; duels after') + opt('skillFocus', 'auto', 'auto: duel skills while duels are on, else XP jobs') + opt('skillFocus', 'duel', 'duel skills') + opt('skillFocus', 'xp', 'jobs with more XP') + opt('skillFocus', 'build', 'construction (town building)') +
        '</select></div>' +
        '<div class="row"><label>Duel style</label><select data-s="duelStyle">' + opt('duelStyle', 'auto', 'auto (now: ' + style + ')') + opt('duelStyle', 'melee', 'melee (Vigor)') + opt('duelStyle', 'shooter', 'shooter (Shooting)') + '</select></div>' +
        '<div>Now: <b>' + focusLabel(focus) + '</b>' + (s.skillFocus === 'auto' ? ' <span class="muted">(auto)</span>' : '') + '.</div>';
      if (ov) {
        const p = skillPlanFor(1, 3);
        const txt = Object.keys(p.attrs).map((k) => p.attrs[k] + ' → ' + SKILL_NAME[k]).concat(Object.keys(p.skills).map((k) => p.skills[k] + ' → ' + SKILL_NAME[k])).join(', ');
        html += '<div>Next level: ' + esc(txt || '—') + (p.notes.length ? ' <span class="muted">(' + esc(p.notes.join('; ')) + ')</span>' : '') + '</div>';
        if (ov.freeA || ov.freeS) html += '<div class="row"><b>Unspent: ' + ov.freeA + ' attribute, ' + ov.freeS + ' skill points</b><button data-a="spendnow">Spend them now</button></div>';
        if (focus === 'balanced' || focus === 'jobs') {
          // v2.3.0: where new points go, with and without gear
          const rows = skillGapRows();
          if (rows.length) html += '<details' + ((state.ui.secs || {}).skillgaps ? ' open' : '') + ' data-sec="skillgaps"><summary>Where new points go (yours + gear, gear counted half)</summary><table style="width:100%;border-collapse:collapse;font-size:11px"><tr><th align="left">Skill</th><th>Yours</th><th>+ gear</th><th>Share</th><th>Below</th></tr>' + rows.map((r) => '<tr' + (r.gap > 0 ? '' : ' class="muted"') + '><td>' + esc(r.name) + '</td><td align="center">' + r.own + '</td><td align="center">' + (r.gear ? '+' + r.gear : '') + '</td><td align="center">' + Math.round(r.share * 100) + ' %</td><td align="center">' + (r.gap > 0 ? r.gap : 'over') + '</td></tr>').join('') + '</table><div class="muted">Each new point goes to the skill furthest below its share. A skill your gear already lifts (a horse for Riding) counts half its bonus, so it gets fewer points; skills nothing lifts get more. No skill takes more than 60 % of a batch.</div></details>';
        }
      }
      html += '</fieldset>';
      html += UI.reskillBox(ov);

      // v1.9.7: your goals (the job list is read here too while the bot is stopped)
      if (!C.jobs && !UI.skKick) {
        UI.skKick = true;
        loadJobs()
          .catch(() => {})
          .then(() => UI.renderSkills(true));
      }
      if (ov) {
        const goals = skillGoals();
        html += '<fieldset><legend>Your goals</legend>' + (goals.length ? goals.map((g) => '<div>• ' + esc(g.text) + '</div>').join('') : '<div class="muted">No goals yet (the job list loads with the bot).</div>') + '</fieldset>';
      }
      // Skills by attribute
      html += '<fieldset><legend>Attributes and skills</legend>';
      if (!ov) html += '<div class="muted">' + (C.skillOvErr ? 'Could not read your skills: ' + esc(C.skillOvErr) : 'Reading your skills…') + '</div>';
      else {
        const w = focus === 'duel' || (focus === 'balanced' && !noDuels()) ? duelWeights() : {};
        const xt = focus === 'xp' ? xpUnlockTarget() : null;
        const attrs = ['strength', 'flexibility', 'dexterity', 'charisma'];
        html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:4px">' + attrs.map((a) => {
          const sk = Object.keys(SKILL_ATTR).filter((k) => SKILL_ATTR[k] === a);
          return '<div><b>' + SKILL_NAME[a] + ' ' + (Number(ov.attrs[a]) || 0) + '</b>' + sk.map((k) => {
            const mark = w[k] ? ' <span class="ok">duel ×' + w[k] + '</span>' : xt && xt.skill === k ? ' <span class="ok">XP goal</span>' : k === 'build' && focus !== 'build' ? ' <span class="muted">not in your build</span>' : '';
            const pt = pointText(k, !!w[k]);
            return '<div>' + SKILL_NAME[k] + ' ' + (Number(ov.skills[k]) || 0) + mark + (pt ? ' <span class="muted" title="what one more point does">' + esc(pt) + '</span>' : '') + '</div>';
          }).join('') + '</div>';
        }).join('') + '</div>';
        html += '<div class="row"><button data-a="skillsload">Refresh</button><span class="muted">read ' + fmtWhen(ov.at) + '; without item bonuses</span></div>';
      }
      html += '</fieldset>';

      // v1.9.7: the shaman shift
      html += '<fieldset><legend>Skill shift (shaman)</legend>';
      html += UI.chk('shamanAuto', 'Plan shifts by myself: points out of skills nothing uses, into skills that help duels and jobs');
      html += UI.chk('shiftKeepWorked', 'Never lower a skill the jobs I work most use (fewer labor points there = more danger, more HP lost)');
      html +=
        '<div class="row"><label>Doing the shift</label><select data-s="shamanRun">' + opt('shamanRun', 'auto', 'automatic (the bot calls the shaman, dollars only)') + opt('shamanRun', 'semi', 'semi-automatic (it opens the shaman, you click, it puts the points back)') + '</select></div>' +
        UI.num('shamanMaxPoints', 'Points per shift') + UI.num('shamanMaxCost', 'Dollars per shift at most') + UI.num('shamanEveryH', 'Hours between shifts');
      const tpl = state.shamanTpl && !state.shamanTpl.bad ? state.shamanTpl : null;
      const ct = !tpl ? shamanTpl() : null;
      html += '<div class="muted">The game\'s shaman request: ' + (state.shamanNoAuto ? '<span class="bad">' + esc(state.shamanNoAuto) + ' (semi-automatic only)</span>' : tpl ? '<span class="ok">learned</span>' : ct ? (ct.ok ? '<span class="ok">read from the game\'s code, tested</span>' : 'read from the game\'s code (the first shift tests it with one point)') : 'not known yet: the first shift is semi-automatic, then it is learned') + (state.shamanCost ? ' · last price ~$' + num(Math.round(state.shamanCost)) + ' a point' : '') + '</div>';
      const sh = state.shift;
      if (sh) {
        html += '<div><b>Queued' + (sh.status === 'semi' ? ', waiting for you' : sh.status === 'freed' ? ', freed: putting the points back' : '') + ':</b> ' + esc(moveText(sh.from) || '—') + ' → ' + esc(moveText(sh.to) || '—') + ' <span class="muted">(' + (sh.reskill ? 'one-time reskill, day ' + sh.day : sh.by === 'auto' ? 'planned by the bot' : 'by you') + ', ' + fmtWhen(sh.at) + ')</span></div>';
        if (sh.status === 'semi') html += '<div class="muted">In the game: Skills → the shaman (Indian symbol): lower ' + esc(moveText(sh.from)) + ', press OK. The bot puts the points into ' + esc(moveText(sh.to)) + ' within minutes.</div>';
        html += '<div class="row"><button data-a="shiftnow">Do it now</button><button data-a="shaman">Open the shaman</button><button data-a="shiftcancel">' + (sh.reskill ? 'Stop the reskill' : 'Cancel the shift') + '</button></div>';
      } else if (reskillOn()) {
        html += '<div class="muted">The one-time reskill (above) runs: the bot plans no shifts of its own until it ends.</div>';
      } else if (ov) {
        const p = shiftPlan(Number(s.shamanMaxPoints) || 5);
        if (p && p.total) {
          html += '<div><b>Suggested:</b> ' + esc(moveText(p.from)) + ' → ' + esc(moveText(p.to)) + ' <span class="muted">(' + p.gap + ' points sit in skills that help neither your duels nor your jobs' + (p.notes.length ? '; ' + esc(p.notes.join('; ')) : '') + ')</span></div>';
          html += '<div class="row"><button data-a="shiftqueue">Queue this shift</button><button data-a="shiftnow">Queue and do it now</button><button data-a="shaman">Open the shaman</button></div>';
        } else html += '<div class="muted">Nothing worth moving: your points sit where they help.' + (p && p.notes.length ? ' (' + esc(p.notes.join('; ')) + ')' : '') + '</div>';
        if (state.shiftLast && s.shamanAuto) html += '<div class="muted">Next automatic look: ' + fmtWhen((Number(state.shiftLast) || 0) + Math.max(1, Number(s.shamanEveryH) || 24) * 3600000) + '</div>';
      } else html += '<div class="muted">Needs your skills (above).</div>';
      if ((state.shiftLog || []).length) html += '<div class="muted">Last shifts: ' + state.shiftLog.slice(0, 4).map((x) => fmtWhen(x.at) + ' ' + esc(x.text)).join(' · ') + '</div>';
      html += '<div class="muted">' + (focus === 'jobs' && !noDuels() ? 'Jobs & quests build: duel skills over their share can move too' : 'Duel skills are never lowered') + (noDuels() ? ' (this character doesn\'t duel, so they count only where jobs use them)' : '') + ', and no point leaves a skill if one of your best XP jobs, a quest job or a queued job would drop out of reach. The shaman is paid in dollars only; nuggets and bonds are never used. Its price rises with each point and drops again over the days, so the bot moves a few at a time.</div>';
      html += '</fieldset>';
      b.innerHTML = html;
    },
    // v1.9.6: the Advisor tab: what is worth your energy, from the jobs, quests, duels and the report.
    renderAdvice() {
      if (!UI.ready || state.ui.tab !== 'advice' || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      if (!G.ready() || !C.jobs) {
        b.innerHTML = '<p class="muted">Waiting for the game and the job list…</p>';
        // Stopped bot: read what the advice needs (jobs, map, quests, recipes) once, then show it.
        if (G.ready() && !UI.advKick) {
          UI.advKick = true;
          (async () => {
            await loadJobs();
            await loadMap();
            await loadQuests();
            try {
              await loadCraft();
            } catch (e) {
              /* no recipes: the crafting box says so */
            }
          })()
            .catch((e) => log('Advisor: could not read the game data: ' + e.message, 'warn'))
            .then(() => {
              UI.advKick = false;
              UI.renderAdvice();
            });
        }
        return;
      }
      let opts = [];
      let me = null;
      let crafts = [];
      try {
        opts = adviceOptions();
        me = adviceMeasured();
        crafts = recipeEconomics();
      } catch (e) {
        b.innerHTML = '<p class="warn">Could not work it out: ' + esc(e.message) + '</p>';
        return;
      }
      const v = adviceVerdict(opts);
      const fm = farmMode();
      const btn = (m, label) => '<button data-a="farmmode" data-m="' + m + '"' + (fm === m && !levelUpOn() ? ' class="go"' : '') + '>' + label + '</button>';
      const row = (o) => '<tr' + (v.pick && o.key === v.pick.key ? ' style="font-weight:bold"' : '') + '><td>' + esc(o.label) + '</td><td style="text-align:right">' + (o.xpE > 0 ? o.xpE.toFixed(1) : '–') + '</td><td style="text-align:right">' + (o.cashE > 0 ? '$' + o.cashE.toFixed(1) : '') + '</td><td class="muted">' + esc(o.detail) + '</td></tr>';
      const tbl = '<table style="width:100%;border-collapse:collapse"><tr class="muted"><td></td><td style="text-align:right">XP/energy</td><td style="text-align:right">$/energy</td><td></td></tr>' + opts.map(row).join('') + '</table>';
      const jobs = me.jobs.length ? me.jobs.map((j) => '<div>' + esc(j.name) + ': ' + j.n + ' run' + (j.n > 1 ? 's' : '') + ', ' + j.xpE.toFixed(1) + ' XP/energy</div>').join('') : '<div class="muted">No finished jobs in this report yet.</div>';
      const duelLine = (k, d) => (d ? '<div>' + k + ': won ' + d.won + ' of ' + d.n + ', ~' + num(d.xp) + ' XP' + (d.cash != null ? ', ' + (d.cash >= 0 ? '+$' : '−$') + num(Math.abs(d.cash)) : '') + ' a duel</div>' : '');
      const sk = C.craft ? C.craft.skill : 0;
      const craftRows = crafts.slice(0, 8).map((e) => '<tr><td>' + esc(e.r.productName) + '</td><td style="text-align:right">' + (e.profit >= 0 ? '+$' : '−$') + num(Math.abs(e.profit)) + '</td><td style="text-align:right">' + e.n + '</td><td class="muted">' + (e.skill === 1 ? 'skill up' : e.skill ? 'skill sometimes' : 'no skill') + (e.cooldown ? ', cooling down' : '') + '</td></tr>').join('');
      const bestCraft = crafts.find((e) => e.n > 0 && e.profit >= Math.max(1, Number(S().craftMinProfit) || 0));
      const craftNote = !C.craft
        ? 'Your recipes are read on the next check.'
        : !crafts.length
          ? 'No learned recipes.'
          : bestCraft
            ? (S().craftForProfit ? 'Crafting for profit is on: ' : 'Turn on "Craft for profit" below: ') + bestCraft.n + '× ' + esc(bestCraft.r.productName) + ' sells for $' + num(bestCraft.profit) + ' more each than its ingredients.'
            : 'Nothing you can make now sells for more than its ingredients' + (crafts.some((e) => e.skill > 0 && e.n > 0) ? ', but some still raise your skill (Craft switch in Settings).' : '.');
      const sc = C.duelScan;
      const wl0 = wantedList();
      const bountyNote = wl0.length ? 'Wanted list: ' + wl0.length + ' player' + (wl0.length > 1 ? 's' : '') + ' with a bounty (top $' + num(wl0[0].bounty) + '); bounty hunting is ' + (S().bountyHunt && !noDuels() ? 'on' : 'off') + ' (Duels tab).' : sc && sc.bounties ? sc.bounties + ' player' + (sc.bounties > 1 ? 's' : '') + ' nearby with a bounty on them (counted as $ in the odds).' : 'No bounties seen in the opponent list' + (C.opKeys ? '' : ' (the list is read when duels look for opponents)') + '. If the game shows one there, send Copy diagnostics ("opKeys") so I can read it.';
      b.innerHTML =
        '<fieldset><legend>Best use of your energy</legend><div class="now">' + v.text + '</div>' +
        '<div class="muted">Now: ' + esc(v.doing) + '.</div>' +
        '<div class="row">' + btn('quests', 'Quests first') + btn('xp', 'XP farm') + btn('money', 'Money farm') + '<a href="#" data-tab="level">Level up mode →</a></div></fieldset>' +
        '<fieldset><legend>Options, per energy</legend>' + tbl + '<div class="muted">Energy is what limits you (sleep gives it back), so everything is compared per energy point. Duels: expected XP after the risk of losing, with won cash and bounties at ' + (Number(S().duelCashXp) || 0) + ' XP per $.</div></fieldset>' +
        '<fieldset><legend>What really happened (report since ' + fmtWhen(R().since) + ')</legend>' +
        '<div>XP an hour: ' + (me.xp6 > 0 ? num(me.xp6) + ' (last 6 h)' : '–') + (me.xp24 > 0 ? ', ' + num(me.xp24) + ' (24 h)' : '') + '</div>' + jobs + duelLine('Player duels', me.pduels) + duelLine('NPC duels', me.nduels) + '</fieldset>' +
        '<fieldset><legend>Duel targets</legend>' +
        (sc && sc.list.length ? sc.list.slice(0, 6).map((o) => '<div>' + esc(o.name) + ' <span class="muted">duel level ' + o.dl + ', ~' + Math.round(o.j.p * 100) + '%' + (o.bounty ? ', bounty $' + num(o.bounty) : '') + (o.rec && (o.rec.won || o.rec.lost) ? ', you ' + o.rec.won + '–' + o.rec.lost : '') + ': ' + esc(o.j.why) + ' (' + o.j.perE.toFixed(1) + ' XP/energy)</span></div>').join('') : '<div class="muted">No opponents scanned yet (Duels tab → Check opponents now).</div>') +
        '<div class="muted">' + bountyNote + ' Players who beat you are left alone for ' + (Number(S().duelAvoidDays) || 0) + ' days.</div></fieldset>' +
        '<fieldset><legend>Crafting' + (C.craft ? ' (skill ' + sk + ')' : '') + '</legend>' +
        (craftRows ? '<table style="width:100%;border-collapse:collapse"><tr class="muted"><td></td><td style="text-align:right">profit</td><td style="text-align:right">can make</td><td></td></tr>' + craftRows + '</table>' : '') +
        '<div>' + craftNote + '</div>' + UI.chk('craftForProfit', 'Craft for profit (stock list and quest items kept)') + '</fieldset>';
    },
    renderFarm() {
      if (!UI.ready || state.ui.tab !== 'farm' || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      if (!G.ready()) {
        b.innerHTML = '<p class="muted">Waiting for the game to load…</p>';
        return;
      }
      const s = S();
      const fm = farmMode();
      const modeBtn = (m, label, title) => '<button data-a="farmmode" data-m="' + m + '"' + (fm === m ? ' class="go"' : '') + ' title="' + esc(title) + '">' + label + '</button>';
      const forBtn = (h, label) => '<button data-a="farmfor" data-h="' + h + '">' + label + '</button>';
      const left = state.farmUntil ? state.farmUntil - now() : 0;
      const nowLine =
        fm === 'quests'
          ? 'Quests first; the XP grind is the backup.'
          : '<b class="ok">' + (fm === 'xp' ? 'XP farm' : 'Money farm') + '</b>' + (left > 0 ? ' for ' + fmtSpan(left) + ' more, then back to quests (' + fmtWhen(state.farmUntil) + ')' : ' until you switch back') + '. Quest items and far trips wait' + (s.farmTurnIns ? '; finished quests are still turned in (XP)' : '') + '.';
      // Expected XP: your measured rate (report), else the best job's XP per energy × the energy you get back.
      const rep = state.report;
      const hrs = rep ? (now() - rep.since) / 3600000 : 0;
      const rate = rep && rep.xp0 != null && hrs > 0.5 ? (G.xp() - rep.xp0) / hrs : 0;
      const proj = (h) => {
        if (!(rate > 0) || G.xp() == null) return '';
        const xp = G.xp() + rate * h;
        let lv = G.level();
        while (levelStart(lv + 1) <= xp && lv < 200) lv++;
        return '+' + num(Math.round(rate * h)) + ' XP in ' + h + ' h → level ' + lv + (lv > G.level() ? ' (+' + (lv - G.level()) + ')' : '');
      };
      const from = queueEndPos(G.queue()) || G.position();
      const top = topJobs(from, fm === 'money' ? 'money' : 'xp', 10);
      const durSel =
        '<div class="row"><label>Run length</label><select data-s="farmDuration">' +
        Object.keys(DUR_LABEL).map((k) => '<option value="' + k + '"' + (s.farmDuration === k ? ' selected' : '') + '>' + DUR_LABEL[k] + '</option>').join('') +
        '</select></div>';
      b.innerHTML =
        '<fieldset><legend>What to farm</legend><div class="row">' +
        modeBtn('quests', 'Quests', 'Quests first, XP grind as backup (default)') +
        modeBtn('xp', 'XP', 'The jobs with the most XP per energy (and town construction when it gives as much)') +
        modeBtn('money', 'Money', 'The jobs with the most $ per energy') +
        '</div><div class="row"><span class="muted">For:</span>' + forBtn(0, 'until I switch') + forBtn(12, '12 h') + forBtn(24, '24 h') + forBtn(48, '48 h') + '<span class="muted">then back to quests</span></div>' +
        '<div class="now">' + nowLine + '</div></fieldset>' +
        '<fieldset><legend>Levels</legend><div>' + esc(levelLine(rep) || 'Level ' + G.level()) + '</div>' +
        (rate > 0 ? '<div>At your recent pace: ' + esc(proj(24)) + ' · ' + esc(proj(48)) + '</div>' : '<div class="muted">The pace shows after half an hour of the report.</div>') +
        '<div class="muted">Energy is what limits a long run, so jobs are ranked by XP (or $) per energy; it sleeps at home when energy runs out and goes on.</div></fieldset>' +
        '<fieldset><legend>Best jobs for you now (' + (fm === 'money' ? 'by $' : 'by XP') + ' per energy, from where the queue ends)</legend>' +
        (top.length
          ? '<table style="width:100%;border-collapse:collapse"><tr class="muted"><td>Job</td><td>Run</td><td>XP/energy</td><td>$/energy</td><td>Walk</td></tr>' +
            top.map((c) => '<tr><td>' + esc(c.job.name) + '</td><td>' + fmtDur(c.d.duration) + '</td><td>' + c.xp.toFixed(1) + '</td><td>' + c.money.toFixed(1) + '</td><td>' + (isFinite(c.walk) ? fmtDur(Math.round(c.walk)) + (c.walk > (Number(s.farmMaxWalkMin) || 30) * 60 ? ' <span class="muted">(too far)</span>' : '') : '?') + '</td></tr>').join('') +
            '</table>'
          : '<div class="muted">Loaded once the job list is read (press Start).</div>') +
        '</fieldset>' +
        UI.skillHtml() +
        '<fieldset><legend>Options</legend>' +
        durSel +
        UI.num('duelSafeCash', 'Duel safety: walk home to bank at ($, home within 30 min; 0 = off)') +
        UI.num('farmMaxWalkMin', 'Longest walk to a job (min)') +
        UI.chk('farmTurnIns', 'Still turn in finished quests within 30 min (they give XP)') +
        UI.chk('buildTown', 'XP farm: build up the town when it gives as much XP per energy') +
        UI.chk('useItems', 'Use XP / money items and energy items when out of energy') +
        UI.chk('sleepEnabled', 'Sleep at home when energy runs out, then go on') +
        UI.num('switchBetterPct', 'Move to another job only if better by (%)') +
        '</fieldset>';
    },
    renderItems() {
      if (!UI.ready || state.ui.tab !== 'items' || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      if (!G.ready()) {
        b.innerHTML = '<p class="muted">Waiting for the game to load…</p>';
        return;
      }
      const s = S();
      const reserve = questReserve();
      const src = (base) => {
        const js = jobSources(base);
        if (js.length) return js.slice(0, 2).map((j) => j.name).join(' / ');
        const ls = lockedSources(base)[0];
        return '<span class="bad">' + (ls ? esc(ls.job.name) + ' needs ' + ls.short + ' more labor points' : 'no job drops it: shop or market') + '</span>';
      };
      let html = '';
      html += UI.upgradeHtml(); // v2.2.0
      html += UI.helperHtml();
      // Crafting
      const prof = G.professionId();
      html += '<fieldset><legend>Crafting' + (prof ? ': ' + (PROFESSION[prof] || 'profession ' + prof) + ', skill ' + (C.craft ? C.craft.skill : G.professionSkill()) + (C.craft && C.craft.maxSkill ? ' / ' + C.craft.maxSkill : '') : '') + '</legend>';
      html += UI.chk('autoCraft', 'Craft learned recipes that still raise my skill, as soon as the materials are there (never with items a quest needs)');
      html += UI.chk('craftWhenIdle', 'Quests all waiting: crafting materials first, then the XP grind'); // v2.1.4
      html += UI.num('craftBatch', 'Gather materials for this many crafts of each');
      html += UI.num('craftSharePct', 'While quests have work, use up to this % of the queue for crafting materials');
      if (!prof) html += '<div class="muted">You have no profession yet.</div>';
      else if (!RECIPES[prof]) html += '<div class="muted">Only Field cook recipes are known to the bot.</div>';
      else if (!C.craft || C.craft.prof !== prof) {
        html += '<div class="muted">Loading your recipes…</div>';
        if (!UI.craftKick) {
          UI.craftKick = true;
          Promise.all([loadJobs(), loadCraft(true)]).then(() => UI.renderItems()).catch((e) => log('Could not read your recipes: ' + e.message, 'warn'));
        }
      } else {
        const skill = C.craft.skill;
        const focus = craftFocus().map((r) => r.id);
        const learned = C.craft.recipes.filter((r) => r.learned).sort((a, b) => skillUp(b, skill) - skillUp(a, skill) || b.min - a.min);
        if (!learned.length) html += '<div class="muted">No recipes learned yet. Recipes are bought at the general store or found; learn them by using them from the bag.</div>';
        for (const r of learned) {
          const up = skillUp(r, skill);
          let n = Infinity;
          const mats = r.resources.map((x) => {
            const have = Math.max(0, G.bagCount(x.itemId) - (reserve[x.base] || 0));
            n = Math.min(n, Math.floor(have / x.count));
            return esc(G.itemName(x.base)) + ' ' + have + '/' + x.count + ' <span class="muted">(' + src(x.base) + ')</span>';
          });
          html +=
            '<div class="rc"><b>' + esc(r.productName) + '</b> <span class="' + (up >= 1 ? 'ok' : up > 0 ? '' : 'muted') + '">' + skillWord(up) + ' (' + r.min + '/' + r.mid + '/' + r.max + ')</span>' +
            (r.onCooldown ? ' <span class="muted">· waiting for its cooldown</span>' : isFinite(n) && n > 0 ? ' <b class="ok">· can craft ' + n + '</b>' : '') +
            (focus.indexOf(r.id) >= 0 ? ' <i class="ok">· gathering materials</i>' : '') +
            '<div class="muted">' + mats.join(' · ') + '</div></div>';
        }
        const bl = craftBlockers();
        if (bl.length && !focus.length) html += '<div class="bad">Nothing to gather yet: ' + bl.map(esc).join('; ') + '</div>';
        const next = C.craft.recipes.filter((r) => !r.learned && r.min <= skill + 30).sort((a, b) => a.min - b.min).slice(0, 5);
        if (next.length) html += '<div class="muted">Next recipes to learn: ' + next.map((r) => esc(r.productName) + ' (skill ' + r.min + ')').join(', ') + '</div>';
      }
      html += '</fieldset>';
      // Stock list
      html += '<fieldset><legend>Keep in stock</legend>' + UI.chk('farmMaterials', 'During the XP grind, farm these and the crafting materials at jobs that also give good XP');
      (state.materials || []).forEach((m, i) => {
        const base = baseId(m.id);
        const have = Math.max(0, G.bagCount(base) - (reserve[base] || 0));
        html +=
          '<div class="row"><span style="flex:1">' + esc(G.itemName(base)) + ' <span class="' + (have >= m.count ? 'ok' : '') + '">' + have + '</span> / <input type="number" data-mat="' + i + '" value="' + esc(m.count) + '"> <span class="muted">' + src(base) + '</span></span><button class="x" data-a="matdel" data-i="' + i + '" title="Remove">✕</button></div>';
      });
      html +=
        '<div class="row"><input list="twaf-items" data-f="matitem" style="flex:1" placeholder="add an item (type to search)"><datalist id="twaf-items">' + UI.itemOptions() + '</datalist><input type="number" data-f="matcount" value="10"><button data-a="matadd">Add</button></div>' +
        '<div class="muted">Items your quests need come first and are never counted here.</div></fieldset>';
      // Selling
      html += '<fieldset><legend>Sell what nothing needs</legend>' + UI.chk('autoSell', 'Sell products no quest, recipe or stock list needs, at my home-town general store (while I am in town)') + UI.num('sellKeep', 'Keep this many of each') + UI.chk('sellRecipes', 'Sell recipes of other professions and ones I already know') + UI.num('listDays', 'Market listings: days (an auction from the shop value + $10, for everyone)');
      const sell = sellCandidates();
      if (G.bagItems().length) {
        html += sell.length
          ? '<div class="muted">' + (s.autoSell ? 'Will sell:' : 'Would sell (when switched on):') + '</div>' + sell.slice(0, 25).map((x) => '<div class="row"><span style="flex:1">' + x.count + '× ' + esc(x.name) + ' <span class="muted">~$' + num(x.count * x.price) + '</span></span><button data-a="keep" data-b="' + x.base + '" title="Never sell this">Keep</button></div>').join('')
          : '<div class="muted">Nothing to sell right now.</div>';
      } else html += '<div class="muted">The bag list is not available yet (open your inventory once).</div>';
      // v1.9.7: spare clothes and weapons
      html += '<div style="margin-top:4px"><b>Spare clothes and weapons</b></div><div class="row"><label>Sell them</label><select data-s="sellSpareGear"><option value="market"' + (s.sellSpareGear === 'market' ? ' selected' : '') + '>on the market for everyone (price filled in), else the shop</option><option value="shop"' + (s.sellSpareGear === 'shop' ? ' selected' : '') + '>to the shop</option><option value="off"' + (s.sellSpareGear === 'off' ? ' selected' : '') + '>never</option></select></div>';
      if (s.sellSpareGear !== 'off') {
        const sg = gearSellCandidates(true);
        html += sg.length
          ? sg.slice(0, 12).map((x) => '<div class="row"><span style="flex:1">' + x.count + '× ' + esc(x.name) + ' <span class="muted">' + esc(x.why) + ' · shop pays $' + num(x.count * x.price) + (x.ready ? '' : ' · sold after ' + Math.max(Number(s.spareHoldDays) || 0, isHelperChar() ? 3 : 0) + ' day(s)') + '</span></span><button data-a="keep" data-b="' + x.base + '" title="Never sell this">Keep</button></div>').join('')
          : '<div class="muted">No spare clothes or weapons: extra copies and older pieces no set uses show up here.</div>';
        html += '<div class="muted">Kept: what you wear, your saved clothes, presets, the duel / adventure / construction sets, the best clothes for your jobs, quest items, set pieces and gear above your level. Market price: just under the cheapest offer, never under what the shop pays plus the fee.</div>';
      }
      // Market: what it would buy for quests, buy orders and listings, today's spending.
      const buy = questBuyList();
      html += '<div style="margin-top:4px"><b>Market</b> <span class="muted">(home town; spent today $' + num(dayCount('market').n) + ' of $' + num(s.marketDayMax) + ')</span></div>';
      html += buy.length ? '<div>Quest items to buy: ' + buy.map((e) => esc(G.itemName(e.itemId)) + ' ×' + e.need + (state.buyOrders && state.buyOrders[e.base] ? ' <span class="muted">(wanted order placed)</span>' : '')).join(', ') + '</div>' : '<div class="muted">No quest item needs buying.</div>';
      const listed = Object.keys(state.listed || {}).filter((k) => state.listed[k].ok && now() - state.listed[k].at < (state.listed[k].days || 2) * 86400000);
      if (listed.length) html += '<div class="muted">On the market now: ' + listed.map((k) => esc(G.itemName(Number(k)))).join(', ') + '</div>';
      // Helpful items
      const helpers = usableHelpers();
      const never = state.neverUse || {};
      html += '<div style="margin-top:4px"><b>Items it uses</b> ' + UI.chk('useItems', 'XP and money items at once; energy items when out of energy; health items when hurt').replace('<div class="row">', '<span>').replace('</div>', '</span>') + '</div>';
      html += helpers.length ? helpers.map((o) => '<div class="row"><span style="flex:1">' + o.x.count + '× ' + esc(G.itemName(o.x.itemId)) + ' <span class="muted">(' + o.kind + ')</span></span><button data-a="neveruse" data-b="' + baseId(o.x.itemId) + '">Never use</button></div>').join('') : '<div class="muted">No usable XP, money, energy or health items in the bag.</div>';
      if (Object.keys(never).length) html += '<div class="muted">Never used: ' + Object.keys(never).map((k) => esc(G.itemName(Number(k))) + ' <a href="#" data-a="unnever" data-b="' + k + '">✕</a>').join(', ') + '</div>';
      const kept = Object.keys(state.keepItems || {});
      if (kept.length) html += '<div class="muted">Never sold: ' + kept.map((k) => esc(G.itemName(Number(k))) + ' <a href="#" data-a="unkeep" data-b="' + k + '">✕</a>').join(', ') + '</div>';
      html += '</fieldset>';
      // Clothes
      const dw = state.defaultWear || {};
      const txt = (k, label) => '<div class="row"><label>' + label + '</label><input type="text" data-s="' + k + '" value="' + esc(s[k]) + '" style="flex:2"></div>';
      html +=
        '<fieldset><legend>Clothes</legend>' + UI.chk('autoEquip', 'Before queueing a job, wear the best clothes I own for it (the game\'s own calculator), then change back') +
        '<div class="row"><label>Between jobs wear</label><select data-s="gearNormal"><option value="saved"' + (s.gearNormal === 'saved' ? ' selected' : '') + '>my saved normal clothes</option><option value="duel"' + (s.gearNormal === 'duel' ? ' selected' : '') + '>the duel set (best defence)</option><option value="adventure"' + (s.gearNormal === 'adventure' ? ' selected' : '') + '>the adventure set</option>' + Object.keys(state.presets || {}).map((n) => '<option value="preset:' + esc(n) + '"' + (s.gearNormal === 'preset:' + n ? ' selected' : '') + '>my preset: ' + esc(n) + '</option>').join('') + '</select></div>' +
        '<div class="muted">Saved normal clothes: ' + (Object.keys(dw).length ? Object.keys(dw).map((k) => esc(G.itemName(dw[k]))).join(', ') : 'not saved yet') + '</div>' +
        '<div class="row"><button data-a="wearnow">Save what I am wearing now</button></div>' +
        txt('duelSkills', 'Duel set: skill weights') +
        txt('adventureSkills', 'Adventure set: skill weights') +
        UI.chk('travelGear', 'With auto-equip: my fastest horse for walks (trips, quest givers, the bank)') +
        txt('buildSkills', 'Construction set: skill weights') +
        '<div class="row"><button data-a="wearset" data-set="duel">Wear duel set</button><button data-a="wearset" data-set="adventure">Wear adventure set</button><button data-a="wearset" data-set="build">Wear construction set</button><button data-a="wearset" data-set="travel">Wear fastest horse</button><button data-a="wearset" data-set="saved">Wear saved clothes</button></div>';
      // Your own presets (e.g. "Duel melee", "Fort"): saved from what you wear, put on with one click, and usable
      // as the clothes between jobs.
      const presets = state.presets && typeof state.presets === 'object' ? state.presets : {};
      html +=
        '<div style="margin-top:4px"><b>My presets</b></div>' +
        (Object.keys(presets).length
          ? Object.keys(presets).map((n) => '<div class="row"><span style="flex:1">' + esc(n) + ' <span class="muted">' + Object.values(presets[n]).map((id) => esc(G.itemName(id))).join(', ') + '</span></span><button data-a="wearset" data-set="preset:' + esc(n) + '">Wear</button><button data-a="gearnormal" data-set="preset:' + esc(n) + '" title="Wear this between jobs">Default</button><button class="x" data-a="delpreset" data-n="' + esc(n) + '">✕</button></div>').join('')
          : '<div class="muted">None yet.</div>') +
        '<div class="row"><input type="text" data-f="presetname" placeholder="name, e.g. Duel" style="flex:1"><button data-a="savepreset">Save what I wear as a preset</button></div>';
      if (UI.showUnused) {
        const un = unusedClothes();
        html += '<div class="muted">Clothes no set uses (sell or upgrade them yourself): ' + (un.length ? un.map((x) => esc(strip(x.item.name)) + (x.count > 1 ? ' ×' + x.count : '')).join(', ') : 'none') + '</div>';
      } else html += '<div class="row"><button data-a="unused">Which clothes does no set use?</button></div>';
      html += '<div class="muted">Skill keys: aim, shot, dodge, tactic, appearance, reflex, tough, punch, health, hide, leadership, …</div></fieldset>';
      const dd = state.duels || {};
      html +=
        '<fieldset><legend>Duels and adventures</legend>' + UI.chk('duelNpc', 'Fight saloon NPC duels for XP while I stand in a town (experimental; never players)') +
        UI.num('duelNpcPerDay', 'At most this many a day') + UI.num('duelMinHpPct', 'Only with HP at least (%)') + UI.num('duelLevelOver', 'NPCs at most this many levels above me') +
        '<div class="muted">Today: ' + (dd.day === localDate(new Date()) ? dd.n || 0 : 0) + ' / ' + s.duelNpcPerDay + (dd.pauseUntil > now() ? ' · paused after a lost duel until ' + fmtWhen(dd.pauseUntil) : '') + '. It wears the duel set for them. Adventures are played live, so the bot only keeps the adventure set ready.</div></fieldset>';
      html += '<fieldset><legend>Town</legend>' + UI.num('townSharePct', 'Of every deposit, put this % into the town treasury') + UI.chk('buildTown', 'XP grind: build up my home town when it gives about as much XP per energy as the best job') + UI.chk('buildLast', '...only when no XP job can go (quests, crafting and XP jobs first)') + UI.num('buildMinPct', '...at least this % of the best job (100 = only when as good)');
      html += '<div class="row"><label>Paid by</label><select data-s="buildPay"><option value="town"' + (s.buildPay !== 'player' ? ' selected' : '') + '>the town treasury</option><option value="player"' + (s.buildPay === 'player' ? ' selected' : '') + '>me (cash / bank)</option></select></div>';
      if (C.build && C.build.list.length) {
        html += '<div class="row"><label>Building</label><select data-s="buildKey"><option value="">closest to its next stage</option>' + C.build.open.map((x) => '<option value="' + esc(x.key) + '"' + (s.buildKey === x.key ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></div>';
        html += '<div class="muted">' + C.build.list.map((x) => esc(x.name) + ' ' + x.stage + (x.infinite ? '' : '/' + x.maxStage) + (x.stage < x.maxStage || x.infinite ? ' (' + num(x.bp) + '/' + num(x.next) + ')' : ' ✓')).join(' · ') + '</div>';
        const bx = state.buildXp || {};
        if (C.build.target) html += '<div>Now: <b>' + esc(C.build.target.name) + '</b> · your construction labor points ' + C.build.points + (C.build.points < 0 ? ' <span class="' + (bx.status === 'ok' ? 'ok' : 'bad') + '">(below 0: ' + (bx.status === 'ok' ? 'still pays XP (+' + bx.got + ' in the test), so it builds for XP' : bx.status === 'no' ? 'the test gave no XP: off' : bx.status === 'testing' ? 'testing whether it pays XP' : 'one test run will show whether it pays XP') + ')</span>' : '') + ' · treasury $' + num(C.build.treasury) + (C.build.durs.length ? ' · ' + C.build.durs.filter((d) => d.secs <= 3600).map((d) => fmtDur(d.secs) + ' ~' + Math.round(d.xp) + ' XP' + (d.cost ? ' $' + num(d.cost) : '')).join(', ') : '') + '</div>';
      } else if (C.build) {
        html += '<div class="muted">' + (G.homeTown() ? 'The town hall lists no buildings to work on.' : 'You have no home town.') + '</div>';
      } else if (G.homeTown()) {
        html += '<div class="muted">Reading the town hall…</div>';
        if (!UI.buildKick) {
          UI.buildKick = true;
          loadBuild(true).then(() => UI.renderItems()).catch((e) => log('Could not read the town hall: ' + e.message, 'warn'));
        }
      }
      html += '</fieldset>';
      b.innerHTML = html;
    },
    renderSettings() {
      const b = UI.body();
      if (!b) return;
      const s = S();
      const num = UI.num;
      const chk = UI.chk;
      const durSel = (k) => '<select data-s="' + k + '">' + Object.keys(DUR_LABEL).map((d) => '<option value="' + d + '"' + (s[k] === d ? ' selected' : '') + '>' + DUR_LABEL[d] + '</option>').join('') + '</select>';
      const sel = (k, opts) => '<select data-s="' + k + '">' + opts.map((o) => '<option value="' + esc(o[0]) + '"' + (String(s[k]) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';
      const sec = (key, title, body) => '<details data-sec="' + key + '"' + ((state.ui.secs || {})[key] ? ' open' : '') + '><summary>' + title + '</summary>' + body + '</details>';
      const sw = [
        ['questPriority', 'Quests first'],
        ['autoFinishQuests', 'Turn in quests'],
        ['acceptFollowUps', 'Accept follow-ups'],
        ['acquireQuests', 'New saloon quests'],
        ['pickupQuests', 'Pick up map quests'],
        ['questArea', 'Finish the area first'],
        ['dailyTasks', 'Daily orders (bonds)'],
        ['questCraft', 'Craft quest items'],
        ['xpBackup', 'XP grind when idle'],
        ['pickFirstReward', 'Pick first reward'],
        ['workOnTheWay', 'Jobs on the way'],
        ['sleepEnabled', 'Sleep when tired'],
        ['smartWake', 'Wake early for quests'],
        ['bankEnabled', 'Bank at home'],
        ['autoCraft', 'Craft'],
        ['farmMaterials', 'Gather materials'],
        ['buildTown', 'Build up the town'],
        ['autoSkills', 'Spend skill points'],
        ['marketBuyQuest', 'Buy quest items'],
        ['autoSell', 'Sell junk'],
        ['marketSell', '...on the market'],
        ['marketFlip', 'Market deals'],
        ['useItems', 'Use helpful items'],
        ['openBags', 'Open product bags'],
        ['openBoxes', 'Open boxes and chests'],
        ['learnRecipes', 'Learn recipes'],
        ['loginBonus', 'Login bonus'],
        ['autoEquip', 'Best clothes per job'],
        ['jobBoostItems', 'Job items (labor points)'],
        ['travelGear', 'Fast horse for walks'],
        ['wearQuestItems', 'Wear quest clothes'],
        ['duelNpc', 'NPC duels'],
        ['duelPlayers', 'Player duels'],
        ['recruitTown', 'Town invites'],
        ['waitForMyTasks', 'Wait for my tasks'],
      ];
      const prof = (k, l) => '<option value="' + k + '"' + (s.levelProfile === k ? ' selected' : '') + '>' + l + '</option>';
      b.innerHTML =
        '<fieldset><legend>Profile</legend><div class="row"><label>Defaults for</label><select data-s="levelProfile">' + prof('auto', 'auto (by level; 40+ from level 40)') + prof('starter', 'under level 40') + prof('veteran', 'level 40 and up') + '</select></div>' +
        '<div class="muted">Now: ' + esc(state.profile === 'kept' ? 'your own settings (from before profiles)' : PROFILES[state.profile] ? PROFILES[state.profile].label : 'not set yet') + '. Picking one sets duels, crafting-when-idle, the duel energy share and the buying limits to its defaults (the rest stays).</div></fieldset>' +
        '<fieldset><legend>Main switches</legend><div class="grid2">' +
        sw.map((t) => '<label><input type="checkbox" data-s="' + t[0] + '"' + (s[t[0]] ? ' checked' : '') + '> ' + t[1] + '</label>').join('') +
        '</div><div class="muted">Quest work first, the XP grind as the backup. The sections below hold the limits.</div></fieldset>' +
        sec('quests', 'Quests', '<div class="row"><label>Run length for quest items</label>' + durSel('questDuration') + '</div>' +
          num('shortRunEnergy', 'Auto: fastest run length, if it costs at most this × the energy of the cheapest') +
          '<div class="row"><label>Order</label>' + sel('questOrderMode', [['route', 'Priority: closest to done, least effort'], ['list', 'My order (Quests tab)']]) + '</div>' +
          num('nearWalkMin', 'Walks longer than this count double (min; away mode lifts it)') +
          num('questAreaMin', 'Finish the area first: the area is this walk around the quest giver (min)') +
          num('questRefreshMin', 'Re-read the quest log every (min)') +
          chk('acquireRepeatable', 'Also pick up repeatable quests') + chk('workRepeatable', 'Work on the repeatable quests I have (off: they wait; finished ones are still turned in)') +
          chk('wakeMySleeps', 'Wake me from a sleep I queued myself (at the wake levels)') +
          num('wayWorkMin', 'Jobs on the way: up to this many minutes per trip') +
          '<div class="row"><label>Far trips (sword master, Master Field Cook)</label>' + sel('farTrips', [['always', 'any time, once the quest work nearby is done'], ['away', 'only when I am away or at night']]) + '</div>' +
          chk('questFights', 'Fight quest NPCs ("Defeat X", "Lose against X") from the saloon\'s duel list') +
          chk('farNight', 'Far trips also at night (with "only when I am away")') +
          num('farNightFrom', '...from (hour, 0–23)') +
          num('farNightTo', '...to (hour, 0–23)')) +
        sec('queue', 'Queue, travel and XP backup', num('queueSlots', 'Tasks to keep queued (0 = all the game allows, ' + (G.ready() ? G.queueLimit() : 4) + ' now)') +
          num('maxTravelMin', 'XP grind: longest walk to a job (min)') +
          num('switchBetterPct', 'XP grind: switch job only if better by (%)') +
          num('jobsRefreshMin', 'Re-read job values every (min)') +
          '<div class="row"><a href="#" data-tab="chain">Backup plan (chain of objectives) →</a></div>') +
        sec('sleep', 'Sleep and health', num('sleepTownId', 'Town id to sleep in (0 = home town)') +
          num('questWakeEnergy', 'Wake early for quest work at energy (points)') +
          num('questWakeHpPct', '...and HP (%)') +
          num('wakeEnergyPct', 'Otherwise wake at energy (%)') +
          num('wakeHpPct', 'Wake at HP (%)') +
          num('hpSleepPct', 'Sleep when HP is under (%)') +
          num('safeHpPct', 'Low HP: under this HP (%) check each job\'s danger') +
          num('maxDangerLowHp', '...and skip jobs more dangerous than (%)')) +
        sec('money', 'Money: bank and market', num('bankAbove', 'At home, deposit when cash is at least ($)') +
          num('bankKeep', 'Keep this much cash ($)') +
          num('bankWalkAbove', 'Walk home to bank at ($, home within 30 min)') +
          num('bankWalkForce', 'Walk home from farther at ($)') +
          num('bankWalkMaxMin', '...up to this walk (min)') +
          num('townSharePct', 'Of every deposit, this % to the town treasury') +
          chk('awayBank', 'Bank part of it in other towns when far away (off: home bank only)') +
          num('marketBuyMax', 'Market and shops: at most this per item ($)') +
          num('marketDayMax', '...and this much a day in all ($)') +
          num('marketMinProfit', 'Sell on the market only for at least this much more than the store ($)') +
          num('sellKeep', 'Selling: keep this many of each product') +
          '<div class="muted">Bought only at your home town (where it is picked up), never over the limits. "Market deals" only buys offers priced under what the general store pays, and sells them there at once.</div>') +
        sec('skills', 'Skill points and town', '<div class="row"><label>Free skill points go to</label>' + sel('skillTarget', Object.keys(SKILL_ATTR).map((k) => [k, SKILL_NAME[k]])) + '</div>' +
          '<div class="row"><label>Free attribute points go to</label>' + sel('attrTarget', ['strength', 'flexibility', 'dexterity', 'charisma'].map((k) => [k, SKILL_NAME[k]])) + '</div>' +
          num('skillUnlockMax', 'Up to this many points to open a job a quest or crafting is stuck on') +
          num('buildMinPct', 'Construction in the XP grind when it gives at least this % of the best job\'s XP') +
          '<div class="row"><label>Construction paid by</label>' + sel('buildPay', [['town', 'the town treasury'], ['player', 'me']]) + '</div>' +
          num('recruitPerDay', 'Town invites a day (players without a town nearby)')) +
        sec('duels', 'Duels', num('duelPlayersPerDay', 'Player duels a day') +
          num('duelLevelMargin', '...only opponents with a duel level at least this much under mine (0 = the odds decide: Level up tab)') +
          num('duelMaxWalkMin', '...within this walk (min)') +
          num('duelMaxCash', '...while I carry at most this much cash ($)') +
          num('duelNpcPerDay', 'NPC duels a day') +
          num('duelLevelOver', 'NPCs at most this many levels above me') +
          num('duelMinHpPct', 'Duels only with HP at least (%)') +
          '<div class="muted">Duels wear the duel set (Items tab). Which duels are worth it, and the pause after a loss: Level up tab (risk).</div>') +
        sec('long', 'Long runs and safety', num('stuckReloadMin', 'Reload the page if nothing happens for (min)') +
          num('errorReloadCount', 'Reload after this many errors in a row') +
          num('reloadEveryHours', 'Also reload every (hours, 0 = off)') +
          num('tickSeconds', 'Check every (seconds)') +
          chk('dryRun', 'Dry run (plan and log, queue nothing)') +
          '<div class="muted">The bot never cancels or moves a task you queued; it only adds to the end of the queue.</div>' +
          '<div class="row"><button data-a="reset">Reset settings</button><button data-a="clearbl">Clear job blacklist</button></div>');
    },
    renderLog(force) {
      if (!UI.ready || state.ui.tab !== 'log' || !state.ui.open) return;
      const b = UI.body();
      if (!b) return;
      b.innerHTML =
        '<div class="row"><button data-a="copylog">Copy log</button><button data-a="copydiag">Copy diagnostics</button><button data-a="clearlog">Clear</button></div>' +
        '<div class="log" id="twaf-log">' + state.log.slice(-250).map((l) => '<div class="' + l.l + '">' + l.d.slice(5) + ' ' + l.t + ' ' + esc(l.m) + '</div>').join('') + '</div>';
      const lg = b.querySelector('#twaf-log');
      if (lg) lg.scrollTop = lg.scrollHeight;
    },
    // The quest notes need the job values and job locations as well as the quest log.
    loadQuestTab(force) {
      Promise.all([loadJobs(force), loadMap()])
        .then(() => loadQuests(force))
        .then(() => UI.renderQuests())
        .catch((e) => log('Could not load quests: ' + e.message, 'error'));
    },
    readForm() {
      const f = {};
      UI.el.querySelectorAll('#twaf [data-f]').forEach((n) => (f[n.dataset.f] = n.value));
      return f;
    },
    copy(text) {
      try {
        navigator.clipboard.writeText(text);
        G.message('Copied', 'success');
      } catch (e) {
        window.prompt('Copy this:', text);
      }
    },
    onClick(ev) {
      const t = ev.target;
      if (t.dataset.tab) {
        ev.preventDefault();
        state.ui.tab = t.dataset.tab;
        save();
        UI.render();
        if (t.dataset.tab === 'quests' && G.ready()) UI.loadQuestTab(false);
        if (t.dataset.tab === 'chain' && !C.jobs && G.ready()) loadJobs().then(() => UI.renderBody()).catch((e) => log(e.message, 'error'));
        return;
      }
      const a = t.dataset.a;
      if (!a) return;
      const i = Number(t.dataset.i);
      const ch = state.chain;
      if (a === 'away') {
        setAway(Number(t.dataset.h) || 0);
        UI.planAt = 0;
        save();
        UI.renderStatus(true);
        return;
      }
      if (a === 'start') setRunning(true);
      else if (a === 'stop') setRunning(false);
      else if (a === 'close') {
        state.ui.open = false;
        save();
        UI.render();
      } else if (a === 'preview') preview();
      else if (a === 'diag') diagnostics().then(() => G.message('Diagnostics are in the Log tab', 'success'));
      else if (a === 'up' && i > 0) {
        ch.splice(i - 1, 0, ch.splice(i, 1)[0]);
        if (state.idx === i) state.idx--;
        else if (state.idx === i - 1) state.idx++;
      } else if (a === 'down' && i < ch.length - 1) {
        ch.splice(i + 1, 0, ch.splice(i, 1)[0]);
        if (state.idx === i) state.idx++;
        else if (state.idx === i + 1) state.idx--;
      } else if (a === 'goto') {
        state.idx = i;
        delete state.objState[ch[i].id];
        log('Jumped to objective ' + (i + 1) + ': ' + describe(ch[i]));
      } else if (a === 'del') {
        ch.splice(i, 1);
        if (state.idx > i) state.idx--;
      } else if (a === 'add') {
        const obj = UI.buildObjective(UI.readForm());
        if (!obj) return;
        // Keep a never-ending objective last, otherwise the new one would never be reached.
        const last = ch[ch.length - 1];
        const endless = last && (last.type === 'xp' || last.type === 'job') && last.stop === 'forever';
        if (endless && !(obj.stop === 'forever')) {
          ch.splice(ch.length - 1, 0, obj);
          if (state.idx >= ch.length - 1) state.idx = Math.min(state.idx, ch.length - 2);
        } else ch.push(obj);
        log('Added objective: ' + describe(obj));
      } else if (a === 'loadq') UI.loadQuestTab(true);
      else if (a === 'qdrop') {
        const id = Number(t.dataset.qid);
        const qq = C.quests && C.quests.list.find((x) => x.id === id);
        if (qq && confirm('Drop the quest "' + qq.title + '" in the game?\n\nIt leaves your quest log, so one slot is free for new quests. Story quests can usually be taken again from their giver later; event and repeatable quests may not come back.')) dropQuest(id).then(() => UI.renderQuests());
      } else if (a === 'qup' || a === 'qdown') {
        const ids = orderedQuests().map((x) => x.id);
        const k = ids.indexOf(Number(t.dataset.qid));
        const j = a === 'qup' ? k - 1 : k + 1;
        if (k >= 0 && j >= 0 && j < ids.length) {
          ids.splice(j, 0, ids.splice(k, 1)[0]);
          state.questOrder = ids;
        }
        save();
        UI.renderQuests();
        return;
      }
      else if (a === 'reset') {
        state.settings = Object.assign({}, DEFAULT_SETTINGS);
        log('Settings reset.');
      } else if (a === 'clearbl') {
        state.blacklist = {};
        state.fails = {};
        log('Job blacklist cleared.');
      } else if (a === 'copylog') UI.copy(state.log.map((l) => l.d + ' ' + l.t + ' ' + l.m).join('\n'));
      else if (a === 'copydiag') UI.copy(UI.lastDiag || 'Run diagnostics first (Status tab).');
      else if (a === 'replan') {
        ev.preventDefault();
        UI.planAt = 0;
        UI.renderStatus(true);
        return;
      } else if (a === 'wearset') {
        wearSet(t.dataset.set).then((n) => log('Put on the ' + (t.dataset.set === 'saved' ? 'saved normal' : t.dataset.set) + ' clothes (' + (n || 0) + ' items changed).'));
        return;
      } else if (a === 'tgsend' || a === 'tgcheck' || a === 'tgreport') {
        // telegram edition
        const body = UI.body();
        const txt = body && body.querySelector('[data-f="tgcmd"]');
        const to = body && body.querySelector('[data-f="tgto"]');
        const job = a === 'tgsend' ? tgSendCommands(to ? to.value : '*', txt ? txt.value : '').then(() => txt && (txt.value = '')) : a === 'tgcheck' ? tgTick(true) : tgDailyReport(true);
        job.catch((e) => log('Telegram: ' + e.message, 'warn')).then(() => UI.renderLevel(true));
      } else if (a === 'copyreport') {
        UI.copy('TW AutoFarm report\n' + reportText());
        return;
      } else if (a === 'newreport') {
        if (typeof confirm === 'function' && !confirm('Clear this report and start counting from now?')) return;
        state.report = newReport();
        log('Started a new report.');
      } else if (a === 'matadd') {
        const f = UI.readForm();
        const m = String(f.matitem || '').match(/#(\d+)\)?\s*$/);
        if (!m) return alert('Pick an item from the list');
        if (!Array.isArray(state.materials)) state.materials = [];
        state.materials = state.materials.filter((x) => baseId(x.id) !== Number(m[1]));
        state.materials.push({ id: Number(m[1]), count: Math.max(1, Number(f.matcount) || 10) });
      } else if (a === 'matdel') state.materials.splice(i, 1);
      else if (a === 'keep' || a === 'unkeep') {
        if (!state.keepItems || typeof state.keepItems !== 'object') state.keepItems = {};
        if (a === 'keep') state.keepItems[t.dataset.b] = true;
        else delete state.keepItems[t.dataset.b];
        ev.preventDefault();
      } else if (a === 'wearnow') {
        state.defaultWear = G.wearNow();
        state.dressed = false;
        log('Normal clothes saved: ' + Object.values(state.defaultWear).map((id) => G.itemName(id)).join(', ') + '.');
      } else if (a === 'plantrip') {
        const f = UI.readForm();
        let dest = null;
        if (f.tripdest === 'xy') {
          const m = String(f.tripxy || '').match(/(\d+)\D+(\d+)/);
          if (m) dest = { key: '', x: Number(m[1]), y: Number(m[2]), name: 'the spot ' + m[1] + ',' + m[2] };
        } else dest = (UI.tripOpts || [])[Number(f.tripdest)];
        if (!dest) return alert('Pick a place, or type x, y');
        const trip = { key: dest.key || '', x: dest.x, y: dest.y, name: dest.name, when: f.tripwhen === 'now' || f.tripwhen === 'away' ? f.tripwhen : 'auto', bank: f.tripbank !== '0', phase: 'wait', walks: 0, at: now() };
        if (state.trip) {
          if (!Array.isArray(state.tripQueue)) state.tripQueue = [];
          state.tripQueue.push(trip);
          log('Trip planned after the current one: to ' + dest.name + '.', 'good');
        } else {
          state.trip = trip;
          log('Trip planned: ' + (trip.when === 'now' ? 'now' : trip.when === 'away' ? 'when you go away' : 'when the automation bonus ends or you go away') + ', ' + (trip.bank ? 'home to bank first, then ' : '') + 'to ' + dest.name + '.', 'good');
        }
        UI.planAt = 0;
      } else if (a === 'canceltrip') {
        log('Trip to ' + (state.trip ? state.trip.name : '?') + ' cancelled.');
        endTrip();
        UI.planAt = 0;
      } else if (a === 'deltrip') {
        if (Array.isArray(state.tripQueue)) state.tripQueue.splice(i, 1);
      } else if (a === 'farmmode') {
        const m = t.dataset.m;
        if (m !== 'quests' && helperKeepsQuests()) {
          log(S().helperName + ' stays on quests (its helper keeps it there): quest work and long walks first, the XP grind while quests wait, duels along the way.', 'warn');
          UI.renderBody();
          return;
        }
        S().farmMode = m;
        if (m === 'quests') state.farmUntil = 0;
        log(m === 'quests' ? 'Farm: back to quests.' : 'Farm: ' + (m === 'xp' ? 'XP' : 'money') + ' farming' + (state.farmUntil > now() ? ' until ' + fmtWhen(state.farmUntil) : ' until you switch back') + '. The jobs already queued finish first.', 'good');
        C.planWait = 0;
        UI.plan = null;
        save();
        UI.renderBody();
        return;
      } else if (a === 'shaman') {
        const w = openShaman();
        log(w ? 'Opened the game\'s ' + w + ': the shaman is the Indian symbol in the skills window.' : "Couldn't open the skills window by itself: open Skills in the game and click the Indian symbol (the shaman).", w ? 'good' : 'warn');
        return;
      } else if (a === 'shiftqueue' || a === 'shiftnow') {
        if (!state.shift && !queueShift(shiftPlan(Number(S().shamanMaxPoints) || 5), 'you')) {
          log('Nothing worth moving at the shaman right now.');
          return;
        }
        if (a === 'shiftnow') {
          if (state.shift.status === 'semi') state.shift.status = 'queued';
          C.shiftWait = 0;
          maybeShift()
            .catch((e) => log('Skill shift: ' + e.message, 'warn'))
            .then(() => UI.renderSkills(true));
        } else UI.renderSkills(true);
        return;
      } else if (a === 'shiftcancel') {
        if (state.shift && state.shift.reskill) stopReskill('you stopped it');
        else if (state.shift) endShift('Skill shift cancelled.', 'warn');
        UI.renderSkills(true);
        return;
      } else if (a === 'reskillstart' || a === 'reskillgo') {
        // v2.0.6: the one-time reskill: a confirm box with every point it moves and the most it may cost.
        const s = S();
        const cap = Math.floor(Number(s.reskillMaxCost) || 0);
        const rs = state.reskill;
        const b = a === 'reskillgo' && rs ? rs.build : reskillBuild();
        const p = a === 'reskillgo' && rs ? shiftPlan(9999, rs.build, rs.w) : reskillPlan(b);
        if (!p || !p.total) {
          log('One-time reskill: nothing to move right now.');
          UI.renderSkills(true);
          return;
        }
        const per = Number(state.shamanCost) || 0;
        const spent = a === 'reskillgo' && rs ? Number(rs.spent) || 0 : 0;
        const ask =
          'One-time reskill to the "' + reskillLabel(b) + '" build.\n\n' +
          'Moves ' + p.total + ' skill points:\n' + moveText(p.from) + '\n→ ' + moveText(p.to) + '\n\n' +
          'Paid at the shaman in DOLLARS only (never nuggets or bonds), ' + reskillPaceText() + ', at most $' + num(cap) + ' in all' + (spent ? ' ($' + num(spent) + ' of it already spent)' : '') + '.\n' +
          (per > 0 ? 'Last price: about $' + num(Math.round(per)) + ' a point; it rises with each point, and the bot stops before your limit.' : 'Price not known yet: the first day is one step for you in the shaman window, which shows the price before you press OK.') + '\n\nStart?';
        if (typeof confirm === 'function' && !confirm(ask)) return;
        const err = a === 'reskillgo' ? resumeReskill(cap) : startReskill(b, cap);
        if (err) log('One-time reskill: ' + err + '.', 'warn');
        UI.renderSkills(true);
        return;
      } else if (a === 'reskillstop') {
        stopReskill('you stopped it');
        UI.renderSkills(true);
        return;
      } else if (a === 'skillsload') {
        loadSkillOverview(true).then(() => UI.renderSkills(true)).catch(() => {});
        return;
      } else if (a === 'spendnow') {
        if (!S().autoSkills) {
          log('Spending skill points is off (Skills tab, the first box).', 'warn');
          return;
        }
        C.skillWait = 0;
        maybeSkills()
          .then((did) => {
            if (!did) log('No free skill points to spend right now.');
            return loadSkillOverview(true);
          })
          .then(() => UI.renderSkills(true))
          .catch((e) => log('Could not spend: ' + e.message, 'warn'));
        return;
      } else if (a === 'lvlon') {
        startLevelUp(Number(t.dataset.h) || 0);
        UI.renderLevel(true);
        return;
      } else if (a === 'lvloff') {
        stopLevelUp('you stopped it');
        UI.renderLevel(true);
        return;
      } else if (a === 'risk') {
        setDuelRisk(t.dataset.m);
        log('Duels: ' + RISK[riskKey()].label.toLowerCase() + (S().duelRisk === 'off' ? ' (the bot starts none)' : ' (up to ' + S().duelPlayersPerDay + ' player and ' + S().duelNpcPerDay + ' NPC duels a day)') + '.', 'good');
        save();
        UI.renderLevel(true);
        return;
      } else if (a === 'duelscan') {
        C.duelScanErr = '';
        scanOpponents().then((r) => {
          C.duelScanErr = r && r.error ? 'Could not check: ' + r.error : '';
          UI.renderLevel(true);
        }).catch((e) => {
          C.duelScanErr = 'Could not check: ' + e.message;
          UI.renderLevel(true);
        });
        return;
      } else if (a === 'bountyscan') {
        (async () => {
          await readWanted(true);
          const mine = myDuelLevel();
          if (mine && wantedList().length) await scanBounties(mine);
          else C.bountyScan = { at: now(), mine, wanted: wantedList().length, rows: [], pick: null, error: !mine ? "the game doesn't show your duel level here" : state.bountyReq ? 'No one on the wanted list right now.' : "Couldn't read the wanted list yet: open your town's Sheriff and its bounties once." };
        })().then(() => UI.renderLevel(true)).catch((e) => {
          C.bountyScan = { at: now(), rows: [], error: 'Could not check: ' + e.message };
          UI.renderLevel(true);
        });
        return;
      } else if (a === 'offers') {
        readOwnOffers(true).then(() => UI.renderLevel(true)).catch(() => {});
        return;
      } else if (a === 'askpost') {
        const h = G.homeTown();
        if (h && G.inHomeTown()) askHelper(h).then((n) => {
          log(n ? 'Posted ' + n + ' order(s) for ' + S().helperName + '.' : 'No new orders to post (everything asked for is already on order or here).');
          return readOwnOffers(true);
        }).then(() => UI.renderLevel(true)).catch((e) => log('Could not post: ' + e.message, 'warn'));
        return;
      } else if (a === 'farmfor') {
        const h = Number(t.dataset.h) || 0;
        state.farmUntil = h > 0 ? now() + h * 3600000 : 0;
        if (S().farmMode !== 'xp' && S().farmMode !== 'money') S().farmMode = 'xp';
        log('Farm: ' + (S().farmMode === 'xp' ? 'XP' : 'money') + ' farming ' + (h > 0 ? 'for ' + h + ' h (until ' + fmtWhen(state.farmUntil) + '), then back to quests.' : 'until you switch back.'), 'good');
        UI.plan = null;
        save();
        UI.renderFarm();
        return;
      } else if (a === 'gearcopy') {
        const picked = Array.from(UI.body().querySelectorAll('input[data-gear]:checked')).map((el) => ({ base: Number(el.dataset.gear), count: Number(el.dataset.n) || 1 }));
        const byBase = {};
        for (const g of bagGear()) byBase[g.base] = g;
        const text = gearListText(picked.filter((p) => byBase[p.base]).map((p) => Object.assign({}, byBase[p.base], { count: p.count })));
        UI.gearText = text;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
        } catch (e) {
          /* shown in the box: copy it from there */
        }
        log('Gear list copied (' + picked.length + ' kinds). Paste it on your main character: Items tab → One-time gear transfer → Order these.', 'good');
        UI.renderItems();
        return;
      } else if (a === 'gearorder') {
        const f = UI.readForm();
        const items = parseGearList(f.gearlist);
        let added = 0;
        const skipped = [];
        for (const g of items) {
          const it = G.item(g.base) || {};
          const have = G.bagCount(g.base) + (Object.values(G.wearNow()).map(baseId).indexOf(g.base) >= 0 ? 1 : 0);
          if (Number(it.level) > G.level()) {
            skipped.push(G.itemName(g.base) + ' (level ' + it.level + ')');
            continue;
          }
          // v1.9.2: "3× Sword" = 3 more than you have now (it used to skip a piece you already had one of).
          helperWishes()[g.base] = { count: have + g.count, at: now(), gear: true };
          added++;
        }
        UI.gearText = '';
        log('Gear transfer: ' + added + ' piece(s) to order from ' + S().helperName + ' (buy orders at the shop price, paid from your cash and sent back by the helper; posted next time you are in your home town)' + (skipped.length ? '; skipped ' + skipped.join(', ') : '') + '.', added ? 'good' : 'warn');
        if (G.inHomeTown()) state.lastMarketAt = 0; // post them right away
        save();
        UI.renderItems();
        return;
      } else if (a === 'wishadd') {
        const f = UI.readForm();
        // v2.0.5: an empty name box: a hint, not a log line per click (live: 20 lines in 10 seconds).
        if (!String(f.wishname || '').trim()) {
          G.message('Wish list: type an item name (or its id) in the box first.', 'hint');
          return;
        }
        const base = findItemBase(f.wishname);
        const count = Math.max(1, Math.round(Number(f.wishcount) || 0));
        if (!base) {
          log('Wish list: no item called "' + (f.wishname || '') + '" in your bag, quests or job drops. Try the exact name or the item id.', 'warn');
        } else {
          helperWishes()[base] = { count, at: now() };
          log('Wish list: ' + count + '× ' + G.itemName(base) + '. Ordered from ' + S().helperName + ' next time you are in your home town.', 'good');
        }
        save();
        UI.renderItems();
        return;
      } else if (a === 'wishdel') {
        delete helperWishes()[t.dataset.b];
        save();
        UI.renderItems();
        return;
      } else if (a === 'cmdrun') {
        UI.runCmdBox();
        return;
      } else if (a === 'placemap' || a === 'placeforget') {
        // v2.1.3: places your quests ask for
        const name = t.dataset.place || '';
        if (a === 'placeforget') {
          setPlace(name, '');
          UI.renderStatus(true);
          save();
          return;
        }
        const sel = t.parentNode && t.parentNode.querySelector('select[data-place]');
        const pl = (state.places || {})[name.toLowerCase()];
        const ql = (C.map && C.map.questLocs) || {};
        const k = sel && sel.value;
        const pt = k && Array.isArray(ql[k]) && Array.isArray(ql[k][0]) ? { x: Number(ql[k][0][0]), y: Number(ql[k][0][1]) } : pl;
        if (!pt || !pt.x) log('Pick a spot first, then press Map.', 'warn');
        else if (!showOnMap(pt.x, pt.y)) log('Could not move the game map; the spot is at ' + pt.x + ',' + pt.y + '.', 'warn');
        return;
      } else if (a === 'farmap') {
        const g = farGoals().find((x) => x.id === t.dataset.g);
        if (g && g.key && !showOnMap(g.x, g.y)) log('Could not move the game map; the spot is at ' + g.x + ',' + g.y + '.', 'warn');
        return;
      } else if (a === 'wantnow') {
        t.disabled = true;
        checkWanted(true)
          .catch((e) => log('Shopping list: ' + e.message, 'warn'))
          .then(() => {
            UI.renderStatus(true);
            save();
          });
        return;
      } else if (a === 'fardone' || a === 'faragain') {
        const g = farGoals().find((x) => x.id === t.dataset.g);
        if (g) {
          g.doneAt = a === 'fardone' ? now() : 0;
          g.triedAt = 0;
          if (a === 'fardone' && state.trip && state.trip.goal === g.id) endTrip();
          log(g.name + (a === 'fardone' ? ': marked done.' : ': planned again.'));
        }
        UI.renderStatus(true);
        save();
        return;
      } else if (a === 'savepreset') {
        const name = String(UI.readForm().presetname || '').trim().slice(0, 30);
        if (!name) return alert('Give the preset a name');
        if (!state.presets || typeof state.presets !== 'object') state.presets = {};
        state.presets[name] = G.wearNow();
        log('Preset "' + name + '" saved: ' + Object.values(state.presets[name]).map((id) => G.itemName(id)).join(', ') + '.');
      } else if (a === 'delpreset') {
        if (state.presets) delete state.presets[t.dataset.n];
        if (S().gearNormal === 'preset:' + t.dataset.n) S().gearNormal = 'saved';
      } else if (a === 'gearnormal') {
        S().gearNormal = t.dataset.set;
        C.sets = null;
        log('Between jobs: ' + t.dataset.set.replace('preset:', 'preset ') + '.');
      } else if (a === 'neveruse' || a === 'unnever') {
        if (!state.neverUse || typeof state.neverUse !== 'object') state.neverUse = {};
        if (a === 'neveruse') state.neverUse[t.dataset.b] = true;
        else delete state.neverUse[t.dataset.b];
        ev.preventDefault();
      } else if (a === 'unused') {
        UI.showUnused = true;
      } else if (a === 'scanq') {
        acquireQuests(true).then((got) => UI.loadQuestTab(true) || got).catch((e) => log('Could not look for quests: ' + e.message, 'warn'));
        return;
      }
      else if (a === 'clearlog') state.log = [];
      else return;
      save();
      if (['start', 'stop', 'close'].indexOf(a) < 0) UI.renderBody();
    },
    buildObjective(f) {
      const idOf = (txt) => {
        const m = String(txt || '').match(/#(\d+)\)?\s*$/);
        return m ? Number(m[1]) : 0;
      };
      const type = f.type;
      const o = { id: uid(), type, duration: f.duration || 'auto' };
      if (type === 'xp') {
        o.metric = f.metric;
        o.stop = f.stop;
        o.hours = Number(f.hours) || 1;
        o.level = Number(f.level) || 1;
      } else if (type === 'job') {
        o.jobId = idOf(f.job);
        if (!o.jobId) return alert('Pick a job from the list'), null;
        o.stop = f.stop;
        o.runs = o.hours = o.motivation = Number(f.num) || 1;
      } else if (type === 'item') {
        o.itemId = idOf(f.item);
        if (!o.itemId) return alert('Pick an item from the list'), null;
        o.count = Number(f.count) || 1;
      } else if (type === 'sleep') o.wakePct = Number(f.wakePct) || 100;
      else if (type === 'wait') o.minutes = Number(f.minutes) || 60;
      return o;
    },
    onChange(ev) {
      const t = ev.target;
      if (t.dataset.a2 === 'type') {
        UI.adding = { type: t.value };
        UI.renderChain();
        return;
      }
      if (t.dataset.place != null && t.tagName === 'SELECT') {
        // v2.1.3: you picked the minimap spot of a place a quest asks for
        if (t.value) setPlace(t.dataset.place, t.value);
        save();
        UI.renderStatus(true);
        return;
      }
      if (t.dataset.goal) {
        const g = farGoals().find((x) => x.id === t.dataset.goal);
        const ql = (C.map && C.map.questLocs) || {};
        const pt = t.value && Array.isArray(ql[t.value]) && Array.isArray(ql[t.value][0]) ? ql[t.value][0] : null;
        if (g) {
          if (pt) Object.assign(g, { key: t.value, x: Number(pt[0]), y: Number(pt[1]), auto: false, triedAt: 0 });
          else Object.assign(g, { key: '', x: 0, y: 0 });
          log(g.name + ': ' + (pt ? 'spot set to ' + locLabel(t.value) + ' (' + pt[0] + ',' + pt[1] + ').' : 'spot cleared.'));
        }
        save();
        return;
      }
      if (t.dataset.mat != null && t.dataset.mat !== '') {
        const m = state.materials && state.materials[Number(t.dataset.mat)];
        if (m) m.count = Math.max(0, Number(t.value) || 0);
        save();
        return;
      }
      if (t.dataset.q) {
        const id = Number(t.dataset.q);
        if (t.checked) delete state.excludedQuests[id];
        else state.excludedQuests[id] = true;
        save();
        return;
      }
      if (t.dataset.f === 'shamanfrom' || t.dataset.f === 'shamann') {
        if (t.dataset.f === 'shamanfrom') {
          UI.shamanFrom = t.value;
          UI.shamanN = null;
        } else UI.shamanN = Math.max(0, Number(t.value) || 0);
        UI.renderSkills(true);
        return;
      }
      const k = t.dataset.s;
      if (!k) return;
      if (k === 'loop') state.loop = t.checked;
      else if (t.type === 'checkbox') S()[k] = t.checked;
      else if (t.type === 'number') S()[k] = Number(t.value);
      else S()[k] = t.value;
      if (k === 'helperName' || k === 'mainName' || k === 'tgHelpers') S()[k] = String(t.value).trim();
      if (k === 'tgOn' && t.checked) C.tgAt = 0; // telegram edition: check right away
      if (k === 'helperRole') {
        // helper edition: the helper farms what the main orders and joins the daily meeting; the main asks for items
        if (t.value === 'helper') Object.assign(S(), { helperAsk: true, farmMaterials: true });
        if (t.value === 'main' && S().helperName) S().helperAsk = true;
        log('This character is now ' + (t.value === 'helper' ? 'the helper' : t.value === 'main' ? 'the main character' : 'not set up as main or helper') + ' (Trades tab).', 'good');
        UI.renderLevel(true);
      }
      if (k === 'levelProfile') {
        const kind = t.value === 'auto' ? (G.level() >= 40 ? 'veteran' : 'starter') : t.value;
        applyProfile(kind, 'you picked it');
        UI.renderSettings();
      }
      if (k === 'tickSeconds') restartTimer();
      if (k === 'duelSkills' || k === 'adventureSkills' || k === 'buildSkills' || k === 'gearNormal' || k === 'duelStyle') C.sets = null;
      if (k === 'skillFocus' || k === 'duelStyle' || k === 'autoSkills' || /^shaman/.test(k) || /^reskill/.test(k)) UI.renderSkills(true);
      if (k === 'sellSpareGear') UI.renderItems();
      if (/^upgrade/.test(k)) {
        C.upT = null; // v2.2.0
        UI.renderItems();
      }
      if (k === 'duelHuntPct' || k === 'duelHuntWalkMin') C.pduelWait = 0;
      if (/^bounty/.test(k)) C.bountyWait = 0;
      if (k === 'buildKey' || k === 'buildPay') {
        if (C.build) C.build.at = 0;
        loadBuild(true).then(() => UI.renderItems()).catch((e) => log('Could not read the town hall: ' + e.message, 'warn'));
      }
      if (k === 'autoEquip' && t.checked && !state.defaultWear) {
        state.defaultWear = G.wearNow();
        log('Normal clothes saved: ' + Object.values(state.defaultWear).map((id) => G.itemName(id)).join(', ') + '.');
      }
      save();
      if (k === 'dryRun') UI.render();
    },
  };

  // ---------------------------------------------------------------- start-up
  let timer = null;
  function restartTimer() {
    if (TEST) return;
    if (timer) clearInterval(timer);
    timer = setInterval(tick, Math.max(3, Number(S().tickSeconds) || 6) * 1000);
  }

  // ---------------------------------------------------------------- v2.1.4: commands (for you, or an assistant you let play)
  // A box on the Status tab (and window.TWAF.cmd('...')): one command, the answer below it. Reading (status, quests,
  // log, places, energy), start / stop, a short list of safe settings, places, skipping quests, the one-time reskill
  // with a dollar limit. Money limits only go DOWN here (raise them yourself in Settings); nuggets and bonds are never
  // touched by anything. Every command is written to the log, so you see what was typed.
  const CMD_SETS = {
    farmmode: { key: 'farmMode', vals: ['quests', 'xp', 'money'] },
    duelrisk: { key: 'duelRisk', vals: ['off', 'safe', 'balanced', 'bold', 'hunt'] },
    build: { key: 'skillFocus', vals: ['balanced', 'jobs', 'duel', 'xp', 'build'] },
    duels: { key: 'noDuels', bool: true, invert: true },
    duelenergy: { key: 'duelEnergyPct', num: [0, 100] },
    repeatable: { key: 'workRepeatable', bool: true, also: 'acquireRepeatable' },
    crafting: { key: 'autoCraft', bool: true },
    craftwhenidle: { key: 'craftWhenIdle', bool: true },
    buildlast: { key: 'buildLast', bool: true }, // v2.5.1
    buying: { key: 'marketBuyQuest', bool: true },
    buymax: { key: 'marketBuyMax', num: [0, 1e9], downOnly: true },
    daymax: { key: 'marketDayMax', num: [0, 1e9], downOnly: true },
    wakeenergy: { key: 'questWakeEnergy', num: [0, 150] },
    jobitems: { key: 'jobBoostItems', bool: true },
  };
  const CMD_HELP = [
    'status                      what it is doing, energy, HP, cash, queue, quests',
    'quests                      every open quest and what it still needs (or why it cannot be finished)',
    'log [n]                     the last n log lines (default 15)',
    'energy                      energy used today by duels and by jobs',
    'places                      the places quests ask for, and the minimap spots (numbers) to pick from',
    'place <name> = <number>     that minimap spot is that place (e.g. place Ghost town = 22)',
    'place <name> forget         forget it again',
    'skip <words> / unskip <words>   leave a quest out / take it back (title words)',
    'set <name> <value>          ' + Object.keys(CMD_SETS).join(', ') + ' (buymax / daymax only lower)',
    'reskill                     what the one-time reskill would move, and the price',
    'reskill <dollars>           start it with that limit for the whole reskill (only with the owner\'s number)',
    'reskill stop                stop it',
    'report                      the report since you left (levels, XP, money, quests, items)',
    'work <job> [hours]          that job first for that long (default 2 h), then back to the plan; work stop ends it',
    'sell [count] <item> [at <$ each>]   list it at the home market (now, or next time there; 2 days)',
    'upgrades                    the gear it keeps copies of for upgrades, and what is ready (3 of a level)',
    'skills                      the build, the goals, where the next points go (yours and with gear)',
    'start / stop                the bot on or off',
  ];
  const onOff = (v) => (/^(on|yes|true|1)$/i.test(v) ? true : /^(off|no|false|0)$/i.test(v) ? false : null);
  function statusText() {
    const q = G.queue();
    const rs = state.reskill;
    const blocked = C.lastBlocked ? C.lastBlocked.size : 0;
    const ready = C.quests ? C.quests.list.filter((x) => x.finishable).length : 0;
    const unknown = C.quests && C.map ? unknownPlaces().map((u) => u.name) : [];
    const warn = state.log.filter((l) => l.l === 'warn' || l.l === 'error').slice(-3).map((l) => l.t + ' ' + l.m);
    const me = typeof Character !== 'undefined' && Character.name ? strip(Character.name) : '';
    return [
      'TW AutoFarm ' + VERSION + (me ? ' · ' + me : '') + ' · level ' + G.level() + ' · ' + (state.running ? 'running' : 'STOPPED'),
      'Energy ' + G.energy() + '/' + G.maxEnergy() + ' · HP ' + G.health() + '/' + G.maxHealth() + ' · cash $' + num(G.cash()),
      'Queue ' + q.length + '/' + queueSlots() + (q.length ? ': ' + q.map((t) => (tType(t) === 'job' ? G.jobName(tJobId(t)) : tType(t))).join(', ') : ''),
      'Now: ' + (lastPlanText || '—'),
      'Farm: ' + farmMode() + ' · duels: ' + (noDuels() ? 'off' : riskKey()) + ' (at most ' + (Number(S().duelEnergyPct) || 0) + ' % of the day\'s energy; today duels ' + duelEnergyToday() + ', jobs ' + workEnergyToday() + ')',
      'Build: ' + focusLabel(skillFocusNow()) + (rs ? ' · reskill ' + rs.status + ' ' + rs.done + '/' + rs.total + ' points, $' + num(rs.spent) + ' of $' + num(rs.cap) : ''),
      'Quests: ' + (C.quests ? C.quests.list.length + '/' + (C.quests.capacity || 30) : '?') + ' · ready to turn in ' + ready + ' · can\'t be finished now ' + blocked + (S().workRepeatable ? '' : ' · repeatable quests off'),
      unknown.length ? 'Places nobody knows yet: ' + unknown.join(', ') + ' (command: places)' : 'Places: all known',
      'Money: quest items no job gives bought up to $' + num(S().marketBuyMax) + ' each, $' + num(S().marketDayMax) + ' a day' + (S().marketBuyQuest ? '' : ' (buying off)'),
      warn.length ? 'Last warnings:\n  ' + warn.join('\n  ') : 'No warnings lately.',
    ].join('\n');
  }
  function questsText() {
    if (!C.quests) return 'The quest log is not read yet (the bot reads it when running).';
    return C.quests.list
      .map((x) => {
        const open = x.reqs.filter((r) => !(r.kind === 'item' ? G.bagCount(r.itemId) >= (r.count || 1) : r.solved)).map((r) => r.info);
        const st = x.finishable ? 'READY to turn in' : x.repeatable && !S().workRepeatable ? 'repeatable: off' : state.excludedQuests[x.id] ? 'skipped' : C.lastBlocked && C.lastBlocked.get(x.id) ? 'can\'t finish now: ' + C.lastBlocked.get(x.id) : open.length + ' left';
        return '- ' + x.title + ': ' + st + (open.length && !x.finishable ? ' [' + open.join('; ') + ']' : '');
      })
      .join('\n');
  }
  function placesText() {
    const home = G.homeTown();
    const ql = (C.map && C.map.questLocs) || {};
    const spots = Object.keys(ql)
      .map((k) => {
        const pt = Array.isArray(ql[k]) && Array.isArray(ql[k][0]) ? ql[k][0] : null;
        return pt ? { k, x: Number(pt[0]), y: Number(pt[1]) } : null;
      })
      .filter(Boolean)
      .map((o) => '  ' + o.k + ': ' + locLabel(o.k) + ' (' + o.x + ',' + o.y + ')' + (home ? ' · ' + fmtDur(Math.round(wayTime(home, o))) + ' ' + compass(home, o) + ' from home' : ''));
    const unknown = C.quests ? unknownPlaces() : [];
    const known = Object.values(state.places || {}).filter((p) => p && (p.byYou || p.learned));
    return (
      (unknown.length ? 'Not known yet:\n' + unknown.map((u) => '  ' + u.name + ' (for ' + u.quests.join(', ') + ')').join('\n') : 'Every place your quests ask for is known.') +
      (known.length ? '\nKnown:\n' + known.map((p) => '  ' + p.name + ' (' + p.x + ',' + p.y + ', ' + (p.byYou ? 'picked' : 'learned') + ')').join('\n') : '') +
      '\nMinimap spots (number: name, place, walk from home):\n' + (spots.join('\n') || '  (the map is not read yet)')
    );
  }
  async function runCommand(raw) {
    const text = String(raw || '').trim();
    if (!text) return 'Type a command; "help" lists them.';
    const m = text.match(/^(\S+)\s*(.*)$/);
    const cmd = m[1].toLowerCase();
    const arg = m[2].trim();
    if (!/^(help|status|quests|log|energy|places)$/.test(cmd)) log('Command: ' + text, 'good');
    try {
      if (cmd === 'help' || cmd === '?') return CMD_HELP.join('\n');
      if (cmd === 'status') return statusText() + tgStatusExtra();
      if (cmd === 'report') return reportText() || 'Nothing in the report yet.';
      if (cmd === 'work') return await workCommand(arg);
      if (cmd === 'sell') return sellCommand(arg);
      if (cmd === 'quests') {
        try {
          await loadQuests(false);
        } catch (e) {
          /* the last one read */
        }
        return questsText();
      }
      if (cmd === 'log') {
        const n = Math.max(1, Math.min(80, Number(arg) || 15));
        return state.log.slice(-n).map((l) => l.t + ' ' + l.m).join('\n');
      }
      if (cmd === 'energy') return 'Today: duels ' + duelEnergyToday() + ' energy, jobs and construction ' + workEnergyToday() + '. Duels may use at most ' + (Number(S().duelEnergyPct) || 0) + ' % (0 = no limit). Max energy ' + G.maxEnergy() + ' (100 for everyone; 150 only with the "More energy" premium).';
      if (cmd === 'upgrades') return upgradesText();
      if (cmd === 'skills') {
        await loadSkillOverview(true);
        if (!C.jobs) await loadJobs();
        return skillsText();
      }
      if (cmd === 'places') return placesText();
      if (cmd === 'start' || cmd === 'stop') {
        setRunning(cmd === 'start');
        return cmd === 'start' ? 'Started.' : 'Stopped.';
      }
      if (cmd === 'place') {
        const f = arg.match(/^(.+?)\s+forget$/i);
        if (f) return setPlace(f[1].trim(), '') ? 'Forgot where ' + f[1].trim() + ' is.' : 'No such place.';
        const pm = arg.match(/^(.+?)\s*=\s*(\S+)$/);
        if (!pm) return 'Use: place <name> = <spot number> (see "places").';
        if (!C.map) await loadMap();
        return setPlace(pm[1].trim(), pm[2]) ? pm[1].trim() + ' is now minimap spot ' + pm[2] + '. The bot walks there for the quests that ask for it.' : 'No minimap spot ' + pm[2] + ' (see "places").';
      }
      if (cmd === 'skip' || cmd === 'unskip') {
        if (!arg) return 'Use: ' + cmd + ' <words from the quest title>.';
        const w = arg.toLowerCase();
        const hits = ((C.quests && C.quests.list) || []).filter((x) => x.title.toLowerCase().includes(w));
        if (!hits.length) return 'No open quest has "' + arg + '" in its title.';
        for (const x of hits) {
          if (cmd === 'skip') state.excludedQuests[x.id] = true;
          else delete state.excludedQuests[x.id];
        }
        save();
        return (cmd === 'skip' ? 'Left out: ' : 'Taken back: ') + hits.map((x) => x.title).join(', ');
      }
      if (cmd === 'set') {
        const sm = arg.match(/^(\S+)\s+(.+)$/);
        const def = sm && CMD_SETS[sm[1].toLowerCase()];
        if (!def) return 'Use: set <name> <value>. Names: ' + Object.keys(CMD_SETS).join(', ') + '.';
        const v = sm[2].trim();
        const st = S();
        if (def.vals) {
          const val = v.toLowerCase();
          if (def.vals.indexOf(val) < 0) return sm[1] + ' can be: ' + def.vals.join(', ') + '.';
          st[def.key] = val;
        } else if (def.bool) {
          const b = onOff(v);
          if (b === null) return sm[1] + ' takes on or off.';
          st[def.key] = def.invert ? !b : b;
          if (def.also) st[def.also] = b;
        } else if (def.num) {
          const n = Number(String(v).replace(/[$,\s]/g, ''));
          if (!isFinite(n) || n < def.num[0] || n > def.num[1]) return sm[1] + ' takes a number from ' + def.num[0] + ' to ' + def.num[1] + '.';
          if (def.downOnly && n > (Number(st[def.key]) || 0)) return sm[1] + ' can only go down here (now $' + num(Number(st[def.key]) || 0) + '). The owner raises it in Settings → Money.';
          st[def.key] = n;
        }
        if (def.key === 'skillFocus' || def.key === 'noDuels') C.skillOv = null;
        if (def.key === 'farmMode') C.planWait = 0;
        save();
        return 'Set ' + sm[1] + ' = ' + v + '.';
      }
      if (cmd === 'reskill') {
        await loadSkillOverview(true);
        if (!C.jobs) await loadJobs();
        if (/^stop$/i.test(arg)) return stopReskill('command') ? 'One-time reskill stopped.' : 'No reskill is running.';
        const rs = state.reskill;
        const b = reskillBuild();
        const p = reskillPlan(b);
        const per = Number(state.shamanCost) || 0;
        const planText = p && p.total ? 'The ' + reskillLabel(b) + ' build moves ' + p.total + ' points: ' + moveText(p.from) + ' → ' + moveText(p.to) + '. ' + (per > 0 ? 'Last price ~$' + num(Math.round(per)) + ' a point (at least ~$' + num(Math.round(per * p.total)) + ' in all; it rises with each point).' : 'Price not known yet: the first day is one step at the shaman window, which shows it.') : 'Nothing to move for the ' + reskillLabel(b) + ' build.';
        if (!arg) return (rs ? 'Reskill: ' + rs.status + ', ' + rs.done + ' of ' + rs.total + ' points, $' + num(rs.spent) + ' of $' + num(rs.cap) + '.\n' : '') + planText;
        const cap = Math.floor(Number(arg.replace(/[$,\s]/g, '')) || 0);
        if (!(cap > 0)) return 'Use: reskill <dollars> (the limit for the whole reskill, from the owner).';
        S().reskillMaxCost = cap;
        const err = rs && (rs.status === 'limit' || rs.status === 'stopped') && rs.build === b ? resumeReskill(cap) : startReskill(b, cap);
        return err ? 'Not started: ' + err + '.' : 'One-time reskill started, at most $' + num(cap) + ' in all, dollars only. ' + planText;
      }
      return 'Unknown command "' + cmd + '". "help" lists them.';
    } catch (e) {
      return 'Error: ' + (e && e.message);
    }
  }

  window.TWAF = {
    version: VERSION,
    state,
    caches: C,
    tick,
    step,
    preview,
    diagnostics,
    start: () => setRunning(true),
    stop: () => setRunning(false),
    cmd: (t) => runCommand(t), // v2.1.4: the command box
    // exposed for the test harness
    _: { needsOwnGear, waitingAhead, isBlacklisted, shamanByBot, wearBack, eventItem, tryGearUnlock, dropQuest, giversHere, atGiver, skillPlanFor, shiftProtected, placeBuyOrder, questBuyList, jobsWeights, maybeUpgradeAuto, upCostRatio, upNuggetCheck, recipeSellCandidates, upAutoText, tgTick, tgHelperTick, tgMainTick, tgSendCommands, tgDailyReport, tgCommand, workCommand, sellCommand, tgSellPending, pinnedJob, deliverToMain, sendToMain, helperSide, mainOrders, syncMainStock, upgradeTargets, upgradeable, upCopies, upSpare, maybeUpgradeBuy, upgradesText, watchUpgrade, goalPoints, goalAttrs, skillHave, skillGapRows, skillsText, skillOvFrom, isOwnTask, userTasks, maybeDeposit, bankWalk, planNext, planQuests, planXp, planForItem, itemNeeds, itemCandidates, orderedQuests, pendingYield, pickRoom, parseQuest, loadJobs, loadMap, loadQuests, motFactor, baseId, isDone, describe, queueEndPos, save, load, setKey: (k) => (storeKey = k),
      mixCrafting, dressForQueue, tripStep, tripPlaces, awayBankStop, maybeDepositAway, levelStart, levelLine, maybeUseItems, wearQuestItems, craftBlockers, fastestAnimal, parseStep, timeRuns, stepPlan, loadBuild, planBuild, feederRecipes, planAhead, giversHere, arriveHere, atGiver, maybeDuelNpc, parseSkills, setWear, unusedClothes, materialNeeds, planMaterials, wayStop, sellCandidates, maybeSell, maybeCraft, loadCraft, craftTargets, craftFocus, trackQueue, trackBag, reportSections, reportText, newReport, acquireQuests, visitGiver, dressFor, dressDefault, dressForTask, taskStarted, helperKeepsQuests, seedStock, questReserve, localDate, renderItemsHtml: () => UI.renderItems,
        setAway, awayLeft, maybeSkills, skillPlanFor, blockedJobs, maybeMarket, questBuyList, maybeUseHelpers, itemUseKind, maybeDuelPlayer, presetWear, farGoalStep, farGoals, nightLeft, identifyLocations, checkWanted, shopWalk, pickupStep, locLabel, farmMode, topJobs, xpUnlockTarget, finishQuest, helperWants, askHelper, findItemBase, openGameWindow, openQuestWindows, spareGear, bagGear, gearListText, parseGearList, meetStep, meetIn, duelOdds, judgeDuel, duelPayoff, energyItemFor, useBar, energyAmt, hpAmt, duelBuffOf, startLevelUp, stopLevelUp, setDuelRisk, xpRate, sampleXp, readOwnOffers, tradeRows, rankOpponents, watchPlayerDuel, duelStyle, duelWeights, duelWeapon, keepItem, skillFocusNow, duelPoints, shamanPlan, loadSkillOverview, planNextStop, askHelper, duelWalkSecs, useItem, dayCount, isBox, adviceOptions, adviceMeasured, adviceVerdict, recipeEconomics, oppRecord, oppBounty, questRewardXp, questRecipeFor, resolveSpot, itemNeeds, questCashNeed, duelPayoff, buyFromShop, jobBoosts, maybeJobBoost, balancedWeights, balancedAttrs, sharePoints, maybeUseItems, maybeCraft, maybeDuelNpc, planQuests, bankWalk, atGiver, helperCashNeed, inQuestArea,
        noDuels, keyJobs, hpPerPoint, unlockGoals, pointText, skillGoals, placedPoints, shiftWeights, shiftPlan, shamanFromCode, shamanTpl, shamanPayload, watchShaman, learnShaman, queueShift, maybeShift, runShift, shiftTargets, gearSellCandidates, gearForShop, gearInUse, sellOnMarket, isHelperChar,
        nearPos, farGoalStep, questsIdleNow, fightTargets, questFights, farTripsAnyTime, isWalkTask, spotNear, walkTypesFromCode, watchTasks, shiftDraining, shiftCashNeed, playerDuelCashMax, wakeTarget, handleSleep, findPlace, lookAheadQuests, laItem, noteLookAhead, QUEST_CHAINS, lpNoBonus, maxTake, armRestructure, placeGiver, isUnknownEmployer, duelStep, duelWants, endDuelSession, goSleep, walkKey, reasonSettings, cancelOwnWaiting, reskillChunk,
        parseWanted, readWanted, wantedList, wantedBounty, bountyFromCode, watchBounty, learnWanted, scanBounties, maybeBounty,
        jobsWeights, jobsWorkWeights, jobsAttr, reskillBuild, reskillPlan, startReskill, resumeReskill, stopReskill, reskillOn, shiftCost, endShift,
        duelEnergyOk, duelEnergyToday, workEnergyToday, workedJobs, workedSkills,
        questBlockMap, unknownPlaces, setPlace, learnPlaces, placeFromStep, goName, addJob, queueTask, walkFor,
        onMarketItem, boostFor, runCommand, statusText, planMaterials, planNextStop,
        sameItem, slotFree, profileTick, applyProfile },
  };

  // The log is kept across page loads and updates; mark where a new version starts so old lines are told apart.
  function markVersion() {
    const was = state.scriptVersion;
    if (was === VERSION) return;
    state.scriptVersion = VERSION;
    if (state.log.length) log('──── Now running TW AutoFarm ' + VERSION + (was ? ' (was ' + was + ')' : '') + '. Lines above are from the older version. ────', 'good');
    save(true);
  }

  function boot() {
    if (!G.ready()) return setTimeout(boot, 1000);
    storeKey = 'TWAF:' + location.host + ':' + Character.playerId;
    load();
    markVersion();
    watchShaman();
    watchUpgrade(); // v2.2.0
    watchBounty();
    watchTasks();
    if (TEST) return;
    UI.init();
    if (state.running) log('Page loaded (' + VERSION + '): resuming.' + (S().dryRun ? ' (dry run)' : ''));
    restartTimer();
    setTimeout(tick, 3000);
  }
  boot();
});
