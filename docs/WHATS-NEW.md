# What's new in 2.0 to 2.5.1

**Jobs keep going (2.5.1)**
- **Skill shifts the bot plans never hold up work.** Before, a shift it planned let the queue run empty for the
  shaman: no new tasks for up to 3 hours, and its own waiting tasks were cleared. Where the bot can't press the
  shaman's OK itself, the shift then waited for you and was dropped after 12 hours. Now:
  - when only you can do it, it is an idea in the log ("Skill shift idea, one step for you whenever you like"). The
    bot keeps working; the points you free at the shaman go where the idea says. The idea ends after 12 hours.
  - when the bot can do it itself, it does it only when the queue happens to be empty. It is skipped after a day.
  - a shift you start yourself still lets the queue run empty first.
- **Jobs that need their own clothes are no longer dropped one after another.** The game checks labor points when
  a job is queued, in what you wear at that moment. Now:
  - after the 2.5.0 clothes test your clothes go back on, and the job list is read again in them;
  - a job that only opens in its own clothes goes in right behind the running task, with its clothes on first.
    While one waits for that place, the queue is kept short (the running task and one more). Nothing stops.
  - a job the game drops when queued behind another task is learned the same way.
- **No quest work: crafting and XP first, town building last.** The order is quest work, then crafting materials,
  then XP jobs, then town construction. Construction runs only when no XP job can go (for example HP too low for
  the dangerous ones), with at most 2 runs queued. Items tab → **Town** → "...only when no XP job can go"
  (`set buildlast off` for the old way).

**Quests that can't move, Health, and the quest log (2.5.0)**
- **Event items are left to you.** When the market refuses a buy order with "This item can't be sold" (holiday items
  like Winter purple scarf), the item counts as an event item from then on. It only comes from the event itself, so
  the bot no longer looks for it on the market, orders it or tries jobs for it. Its quest says so and waits for you.
- **Skill points to Health and the jobs your quests need** (jobs & quests first and balanced builds):
  - **Health:** 30 % of every batch of new points goes to Health, for more HP and fewer jobs skipped as too
    dangerous.
  - **Locked quest jobs:** a job a quest needs that you can't do yet counts double. If it's too far to open in one
    go, it still gets half of the rest of the batch, and the log says how many labor points are left.
  - **Riding** gets less, since gear lifts it a lot.
  - **The shaman** never lowers Health.
- **A locked quest job is tried in your best clothes for it** once. If it opens, the bot does it in those clothes.
  If not, it tries again in 12 hours.
- **Arriving somewhere** (your own walk or the bot's): it finds the quest giver of a minimap spot known only by its
  number too, turns in and accepts what's offered. If your quest log is full, the game refuses new quests, and the
  log now says so plainly.
- **Drop** (Quests tab): next to each quest that can't be finished now. It asks first, then cancels that quest in the
  game so a slot is free. Story quests can usually be taken again from their giver later; event and repeatable
  quests may not come back.


**Purchases, market and upgrades (2.4.0)**
- **Upgrades by itself, for dollars only** (Items tab → **Upgrades**, on by default). When 3 copies of one level are
  in your bag, it upgrades the piece itself when all of these hold:
  - the estimated price is at most **$2,000**;
  - you carry at least **twice the estimate in cash**, so the game takes dollars;
  - the day's upgrade limit has room.

  It learns the price from one upgrade you do by hand: it records what the game charged. Until then it says the
  piece is ready and waits. It upgrades one piece at a time, and a minute after each one it checks your nuggets. If
  they ever went down, automatic upgrades stop for good, and the log says so in red. A worn copy doesn't count: take
  it off, or it waits for a third copy in the bag.
- **Upgrade copies from the market.** Copies the home-town shops don't sell are bought on the market, cheapest
  first, at up to **$1,000** a piece (Items tab → Upgrades). If none is offered, it puts up a buy order at your home
  market.
- **Selling more of what you don't need:**
  - recipes of other professions, and copies of recipes you already know;
  - a second copy of a set piece that can't be upgraded (one is kept). Upgradeable pieces keep the copies an upgrade
    needs.
- **Market listings are auctions:**
  - bids start at the shop value + $10, so no more "auction price not high enough";
  - they run **5 days** (Items tab → **Sell what nothing needs**), open to everyone;
  - your price is still the buy-now price.
- **"Slept: 0/1" quest steps** no longer "need you". The next sleep runs to the full wake levels, so the step
  counts.
- **For selling a full bag yourself,** with filters, prices, and town members or everyone, see the
  [Market Helper](MARKET-HELPER.md) add-on.


**Skill points by goals (2.3.0)**
- **Gear counts half.** Each skill counts as your own points plus half of what clothes, sets and buffs add (half, since
  clothes change per job). Each new point goes to the skill furthest below its share of your build. A skill your gear
  already lifts far over its share (Riding on a good horse) gets no points until the others catch up, and skills
  nothing lifts get more.
- **Every level spreads:** no skill takes more than 60 % of a batch.
- **Attribute points** go the same way.
- **With and without gear:** Skills tab → **Where new points go** shows your points, what gear adds, each skill's
  share and how far below it is. The `skills` command says the same in text.
- **Unchanged:** a few points still go first to open a job a quest is stuck on, and health stays in every build.


**Item upgrades (2.2.0)**
- **The game's rule:** 3 identical items of the same level combine into 1 item a level higher, up to level 5. Level 1
  takes 3 copies, level 2 takes 9, level 3 takes 27. You do it in the game: Inventory → **Upgrade Items**, after
  taking off the piece you wear. Items that need a level under 20 can't be upgraded (except the donkey and grey rags).
- **What the bot does** (Items tab → **Upgrades**, on by default):
  - **Keeps copies.** Spare-gear selling no longer sells the copies an upgrade needs, for the clothes, weapons and
    horses you wear or a set of yours uses.
  - **Buys missing copies.** Once an hour in your home town, it buys them at the tailor, gunsmith and general store:
    at most $500 a piece and $1,500 a day by default.
  - **Tells you when three are ready**, in the log and on the Items tab. The `upgrades` command lists them.
- **The upgrade click stays yours.** The game charges dollars or nuggets depending on the item, and the bot never
  spends nuggets. When you upgrade once by hand, the bot records what the game sends (Copy diagnostics), so a later
  version can take that step for upgrades that cost dollars.


Installed copies update themselves from this repo. Every switch below is in **Settings** and can be turned off.

**Quests, especially when you have a lot of them**
- **It works on quests that can be finished.** A quest that can't be finished right now counts much less, so your
  energy goes elsewhere. That means an open step with no way to do it: an item no job drops and no shop or market
  sells within your limit, a job you lack the labor points for, a fort battle, a place nobody knows. The Quests tab
  says why next to each one, and the quest comes back by itself once a way opens.
- **Same-series quests:** an item no job, recipe or market gives, needed by a quest that has an open quest of the same
  series, is taken to come from that quest. That quest goes first.
- **Repeatable quests are off by default** (Settings → Quests). Finished ones are still turned in.
- **Places like "Go to Waupee's Indian village":** the bot learns a place the moment its step ticks, or you pick the
  minimap spot once on the Status tab (**Places your quests ask for**). Then it walks there by itself, after the
  quest work nearby, and turns in and accepts quests on arrival.
- **Far quests:** long walks are followed to the end, a walk the game drops is retried via the job next to the
  place, and quest fights ("Defeat X") are fought from the saloon's duel list.
- **Crafting when quests wait:** once no quest can move, it farms the materials for the recipes that still raise
  your profession skill, then falls back to the XP grind.
- **Job items** ("+50 labor points towards …") are used when a quest job lacks labor points, and such quests stay
  open while the item is in your bag.

**Duels**
- **Duels run as their own session.** The queue runs empty first, because the game won't change clothes behind a
  queued job. Then the duel set goes on, checked piece by piece, the duels are fought, and your normal clothes go
  back on.
- **Duel-set safety:** quest clothes stay on, whichever item id the game reports. With no weapon in hand there is no
  fight. Anything a quest wants worn goes back on right after.
- **Energy share:** duels use at most a third of the day's energy (Duels tab). Quests and jobs get the rest.

**Money and skills**
- **Buying:** only quest items no job gives, at most $1,000 each and $2,500 a day by default. An item bought in
  another town isn't bought again while it waits to be picked up.
- **Skills:** a "jobs & quests first" build, and a one-time skill redistribution at the shaman. It is paid in dollars
  only, within a limit you set, with a confirm box. The shaman never lowers skills the jobs you work most rely on.
- **Level profiles:** different defaults under level 40 and from 40 on (see [Quick start](GETTING-STARTED.md#quick-start)).
- **Command box** (Status tab): `status`, `quests`, `log 20`, `places`, `set duelrisk safe`… (`help` lists them).

**Fixes**
- A job the game drops right after it was queued is no longer counted as a run, so quests stop looking "stuck".
- It wakes up once the energy fills the queue, not for a single job.
- Timed steps like "(1 hour 4 minutes 45 seconds / 3 hours)" add up right.
- The same "No job drops X" lines no longer repeat after every page reload.
- Clothes go on before a job starts, because the game reads them at the start.

---

[← Documentation](README.md) · [Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)
