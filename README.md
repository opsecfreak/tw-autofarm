# TW AutoFarm: telegram edition

> [!WARNING]
> **This is the `telegram` branch**: the helper edition plus **commands and reports by in-game telegram** between a
> main character and one or more helpers. **The West's terms allow one account per player per world (art. 5.4): a
> second account of your own there can get both banned, and telegrams are stored on the game's servers.** Read
> **[TELEGRAM.md](TELEGRAM.md)** first.
>
> **[➜ Install the telegram edition](../../raw/telegram/tw-autofarm.user.js)** (on every character) ·
> **[Set it up](TELEGRAM.md#set-up)** · **[Commands](TELEGRAM.md#commands)** ·
> [Which script do I need?](../../wiki/Which-Script-Do-I-Need)
>
> One character only? Use the [normal edition](https://github.com/opsecfreak/tw-autofarm). Main plus helper without
> telegrams? The [helper edition](https://github.com/opsecfreak/tw-autofarm/tree/helper).

A Tampermonkey userscript for the browser game [The West](https://www.the-west.net/). It adds an **AutoFarm** panel
to the game page and plays your character for you, so you can leave it running and come back to level-ups.

It does quest work, levelling, money farming, banking, sleeping, clothes and duels.

**📖 [Read the wiki](../../wiki):**
[Installation](../../wiki/Installation) ·
[Getting started](../../wiki/Getting-Started) ·
[Features](../../wiki/Features) ·
[Safety and open source](../../wiki/Safety-and-Open-Source) ·
[FAQ](../../wiki/Troubleshooting-and-FAQ)

**One character?** This is the edition for you. **A main character with helpers?** There's a helper edition and a
telegram edition on their own branches: see **[Which script do I need?](../../wiki/Which-Script-Do-I-Need)**

![The AutoFarm button and panel in the game page](docs/img/overview.png)

> **Read this first.** The game's rules may not allow automation, so you use this at your own risk. Your account is
> your responsibility.
>
> The script only does what the game's own buttons do, from inside your game tab. It doesn't send your data anywhere
> else.


---

## Contents

1. [Install](#1-install)
2. [Open the panel](#2-open-the-panel)
3. [Quick start](#3-quick-start)
4. [Your town](#4-your-town)
5. [The tabs, one by one](#5-the-tabs-one-by-one)
6. [Safety: what it never does](#6-safety-what-it-never-does)
7. [Troubleshooting](#7-troubleshooting)
8. [Optional: a helper character](#8-optional-a-helper-character)
9. [For developers](#9-for-developers)

**New in 2.0 to 2.3.0:** see [What's new](#whats-new-in-20-to-230).

---

## What's new in 2.0 to 2.3.0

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
- **Level profiles:** different defaults under level 40 and from 40 on (see [Quick start](#3-quick-start)).
- **Command box** (Status tab): `status`, `quests`, `log 20`, `places`, `set duelrisk safe`… (`help` lists them).

**Fixes**
- A job the game drops right after it was queued is no longer counted as a run, so quests stop looking "stuck".
- It wakes up once the energy fills the queue, not for a single job.
- Timed steps like "(1 hour 4 minutes 45 seconds / 3 hours)" add up right.
- The same "No job drops X" lines no longer repeat after every page reload.
- Clothes go on before a job starts, because the game reads them at the start.

---

## 1. Install

About two minutes, the same way as TW-Calc, The West Essentials and the other scripts of the community group
[The-West-Scripts](https://github.com/The-West-Scripts): a browser extension, Tampermonkey, runs one script file inside
your game page.

### Step 1: add Tampermonkey to your browser

| Browser | Get it from |
|---|---|
| Chrome / Brave / Opera | [Chrome Web Store](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) |
| Firefox | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/tampermonkey/) |
| Microsoft Edge | [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd) |
| Safari | [tampermonkey.net](https://www.tampermonkey.net/?browser=safari) |

![Step 1: press Add on Tampermonkey's store page](docs/img/install-1-tampermonkey.png)

### Step 2: Chrome, Edge and Brave only: allow user scripts

Right-click the Tampermonkey icon → **Manage extension** → switch on **Allow User Scripts**. On older browsers it's
**Developer mode**, at the top right of the extensions page. Tampermonkey's own FAQ has
[real screenshots of this switch](https://www.tampermonkey.net/faq.php?q=Q209#Q209). Firefox and Safari skip this step.

![Step 2: right-click the Tampermonkey icon, Manage extension, switch on Allow User Scripts](docs/img/install-2-allow.png)

### Step 3: install the script

**[➜ Install TW AutoFarm (telegram edition)](../../raw/telegram/tw-autofarm.user.js)**, then press **Install** on the page Tampermonkey shows.

![Step 3: press Install on Tampermonkey's install page](docs/img/install-3-install.png)

### Step 4: start it

Open The West in **one tab only**, click the brown **AutoFarm** button at the top left, and press **Start**.

![Step 4: click the AutoFarm button, then press Start](docs/img/start.png)

That's it. It picks a [profile](#profiles-under-level-40-and-40-and-up) by your level, and works for the town you're
in (see [Your town](#4-your-town)).

| Didn't work? | Fix |
|---|---|
| The install link only shows text | Tampermonkey isn't on yet. Do step 1 (and step 2 on Chrome, Edge, Brave), then open the link again. |
| No **AutoFarm** button in the game | Step 2 is missing, or the game tab was open during the install: reload the game page. |
| "Another game tab is running AutoFarm" | Close the other game tab. |

**Updates** come by themselves, about once a day (Tampermonkey icon → **Check for userscript updates** to check now).
Your settings and history are kept. Staying on a version and uninstalling are on the wiki:
[Installation](../../wiki/Installation).

---

## 2. Open the panel

1. Log in to The West and enter your world as usual.
2. Keep the game open in **one tab only**. The script runs in every game tab, and two copies would fight over your
   task queue. If you open a second tab anyway, the second one waits and says so in the log.
3. A small brown **AutoFarm** button appears near the top left of the game.

![Click the AutoFarm button to open or close the panel](docs/img/open-button.png)

**Using the button and panel:**

| To do this | Do this |
|---|---|
| Open or close the panel | Click the **AutoFarm** button. |
| Close the panel | The **✕** at its top right also closes it. Closing only hides the panel: the bot keeps running. |
| Move the button | Drag it. |
| Move the panel | Drag its dark title bar. |
| Start the bot | Press **Start** in the title bar. |
| Stop the bot | Press **Stop**. Stopping never cancels tasks that are already in your queue. |

The button turns **green with a dot** (`AutoFarm ●`) while the bot is running. With the panel closed, that's the
quick way to see it's on.

Settings are saved in your browser, separately for each character and world. If you play on two computers, set it up
on both.

---

## 3. Quick start

Pick what you want and press the buttons shown. Each mode changes only what the bot does next, and you can switch at
any time.

| I want to… | Press |
|---|---|
| **Level up fast and leave it running** | **Level up** tab → **Level up until I stop** (or 12 h / 24 h / 48 h) |
| **Do my quests** (the default) | **Farm** tab → **Quests**, then **Start** |
| **Make money** | **Farm** tab → **Money** (until I switch, or for 12 / 24 / 48 h), then **Start** |
| **Grind XP but keep doing quests** | **Farm** tab → **XP** |
| **Go away for a few hours** | **Status** tab → **Going away?** → 1 h / 3 h / 5 h / 12 h (far quests and trips are done then) |
| **Duel players I can beat** | **Duels** tab → pick a risk level (see [Duels](#duels)) |

### Profiles: under level 40, and 40 and up

One script, two sets of defaults (Settings → **Profile**). A new install picks one by your level. On **auto** it
moves to the 40+ profile once you reach level 40, and a profile you pick by hand stays.

![Settings → Profile](docs/img/profile.png)

| | Under level 40 | Level 40 and up |
|---|---|---|
| When quests wait | the XP grind (levels first) | crafting materials for your profession, then the XP grind |
| Duels | saloon NPCs only, *safe* risk, at most 25 % of the day's energy | NPCs, players and bounties at *balanced*, at most 33 % |
| Buying quest items no job gives | up to $300 each, $1,000 a day | up to $1,000 each, $2,500 a day |
| Repeatable quests | off | off |

Picking a profile changes only the settings in this table. Installs from before 2.1.5 keep their own settings.

### Level up mode

![Level up tab](docs/img/level.png)

Leave it running and come back to level-ups. In this mode:
- **Jobs:** only XP jobs. Finished quests are still turned in.
- **Clothes:** the best set for each job, and the fastest horse for walks.
- **Energy:** an energy item is used before going to sleep.
- **Duels:** run if you set a risk on the Duels tab.

**Stop** puts your own settings back.

---

## 4. Your town

AutoFarm works from your **home town**, the town you're a member of. It banks there, sleeps in its hotel, shops at its
store and market, and helps build it. There's nothing to type: it reads your town from the game every time the page
loads, and follows you if you move to another town.

### What your town needs

| Building | What the bot uses it for |
|---|---|
| **Bank** | Deposits, so a lost duel costs you little. The deposit fee is set by the town. |
| **Hotel** | Sleeping when energy or HP runs low, in the best room the hotel has. |
| **General store** | Selling spare products and buying quest items. |
| **Market** | Quest items no job gives, and orders between your own characters. |

No town yet? Ask a founder or councillor for an invite, or found your own. Without a home town the bot can't bank or
sleep in a hotel.

### What it does for your town

![Items tab → Town](docs/img/town.png)

| What | Default | Where to change it |
|---|---|---|
| **Treasury share:** part of every deposit goes into the town treasury, which pays for town buildings | 10 % | Items tab → **Town** (0 = keep it all) |
| **Town building:** during the XP grind it works on the town's buildings when that gives at least 60 % of the best job's XP | on, paid by the treasury | Items tab → **Town** |
| **Never duels your town:** player duels and bounty hunting skip your town and your alliance | always | |
| **Town invites:** invites players without a town nearby, 2 a day. Only founders and councillors may invite | off | Settings → **Town invites**, and Settings → **Skill points and town** |

![Settings → Skill points and town](docs/img/settings-town.png)

### Share it with your town

Paste this into your town forum or chat:

```text
TW AutoFarm: a free, open-source script that plays your character while you're away
(quests, levels, banking, sleep). Install, about 2 minutes:
1. Add Tampermonkey to your browser (Chrome, Firefox or Edge add-on store).
   Chrome/Edge/Brave: right-click its icon > Manage extension > switch on "Allow User Scripts".
2. Open https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js and press Install.
3. Open the game in ONE tab, click AutoFarm at the top left, press Start.
Guide with pictures: https://github.com/opsecfreak/tw-autofarm/wiki/Installation
It banks in our town, sleeps in our hotel, puts 10% of each deposit into the town treasury
and never duels our town or alliance. Not approved by InnoGames: use it at your own risk.
```

**When several town members use it:**
- Each copy plays only its own character. They don't talk to each other or get in each other's way.
- **Market deals** (on by default) buys offers at your home market that are priced under what the general store
  pays, and sells them at the store. If your town passes items to each other cheaply on the market, switch **Market
  deals** off (Settings → main switches) so the bot doesn't take them.
- Everyone's treasury share and town building add up, so the town's buildings go up faster. A member who'd rather keep
  all their cash sets the share to 0.

### Banking

Carried cash can be lost if another player beats you in a duel, so the bot banks it in your home town.

### When it deposits

![Settings → Money: bank and market](docs/img/settings-money.png)

The bank settings are under **Settings** tab → **Money: bank and market**:

| Setting | Default | What it means |
|---|---|---|
| At home, deposit when cash is at least | $100 | Whenever you're standing in your home town with this much or more, it deposits. |
| Keep this much cash | $0 | Left in your pocket after a deposit, for example for shop purchases. |
| Walk home to bank at | $5,000 | Once you carry this much, it walks home to bank after the queued tasks, if home is within 30 min. |
| Walk home from farther at | $10,000 | At this much, it walks home from farther away… |
| …up to this walk (min) | 120 | …up to this many minutes. |
| Of every deposit, this % to the town treasury | 10 | Part of each deposit goes to your town's treasury, which pays for town buildings. Set it to **0** if you'd rather keep it all. |
| Bank part of it in other towns when far away | off | When you're far from home, bank part of your cash in a nearby town whose deposit fee is low enough. |

**Duel safety lowers the walk-home amount.** It's set on the **Farm** tab ("Duel safety: walk home to bank at",
default **$1,000**). As long as home is within 30 minutes, the bot walks home to bank at that amount, so you never
carry much where duellers can take it. Set it to 0 to use only the $5,000 / $10,000 rule.

**What happens on a walk home:**
- The tasks already in your queue finish first.
- No new jobs are added until it has banked.
- It deposits as soon as it arrives, then goes back to work.

### Sleeping in your town

The bot sleeps in your home town's hotel, in the best room it has. To sleep somewhere else, set **Settings → Sleep
and health → Town id to sleep in** (0 = home town).

### If it isn't banking

Open the **Log** tab. The bot says why it isn't banking, for example:

| Log message | Means |
|---|---|
| "…but banking is switched off" | Switch **Bank at home** back on at the top of Settings. |
| "…not depositing: 'deposit when cash is at least' is $…" | Your cash is under that amount. |
| "Carrying $… but home is … away, over the … min limit" | Raise "…up to this walk (min)". |
| "Could not deposit: …" | The game refused the deposit (no bank, for example). The game's reason follows. |

**No home town at all:** the bot can't bank or sleep in a hotel. Join a town first.

---

## 5. The tabs, one by one

### Status

![Status tab](docs/img/status.png)

What it's doing now and what it plans next:
- level progress, energy, HP, cash and the queue;
- **Going away?**: tell it you'll be gone for 1–12 h, and it uses the time for far quests and trips;
- **Commands**: type a short command and press Run (or Enter); `help` lists them;
- **Places your quests ask for**: places like "Go to Ghost town" that the game doesn't locate. Pick the minimap spot
  once, or walk there once yourself, and it remembers;
- **Far trips**: far quest givers; pick the spot once and it remembers;
- **Shopping list**: quest items no job gives, which it buys at shops or the market (within your limits);
- **Preview next**: shows what it would do, without doing it;
- **Copy diagnostics**: for bug reports.

![Status tab → Commands, after "status"](docs/img/commands.png)

![Status tab → Places your quests ask for](docs/img/places.png)

| Command | What it does |
|---|---|
| `status` | What it's doing, energy, HP, cash, queue, quests |
| `quests` | Every open quest and what it still needs, or why it can't be finished |
| `log 20` | The last 20 log lines |
| `energy` | Energy used today by duels and by jobs |
| `places` / `place <name> = <number>` | The places quests ask for, and picking one |
| `skip <words>` / `unskip <words>` | Leave a quest out, or take it back |
| `set <name> <value>` | Change a setting, e.g. `set duelrisk safe` (money limits can only go down) |
| `reskill` | What a one-time skill redistribution would move, and the price (`reskill <dollars>` starts it with that limit) |
| `start` / `stop` | Start or stop the bot |

### Advisor

![Advisor tab](docs/img/advisor.png)

What your energy is best spent on right now: the XP grind, money, quest work or duels, compared per energy point.
The buttons switch the mode. Further down: what really happened since you left, duel targets, and which recipes make a
profit or raise your crafting skill.

### Level up

See [Level up mode](#level-up-mode) above. Further down the tab:
- **Food, drinks and buffs**: which item types it may use;
- the pace (XP per hour).

### Duels

![Duels tab](docs/img/duels.png)

Pick how much risk you accept:

| Risk | Win chance needed | Walk | Checks | A day (player / NPC) | Pause after a loss |
|---|---|---|---|---|---|
| Off | no duels started | | | | |
| Safe | 80% | 10 min | every 10 min | 3 / 5 | 12 h |
| Balanced | 65% | 10 min | every 10 min | 6 / 10 | 6 h |
| Bold | 50% | 10 min | every 10 min | 10 / 20 | 2 h |
| Hunt | 70% (you set it) | 3 min (you set it) | every 3 min | 30 / 20 | 1 h |

The win chance learns from your own results, so it gets more accurate the more you duel.

**Duel safety, always:**
- cash is banked first: player duels only with $100 or less on you;
- HP 80% or more;
- never your own town or alliance.

**Duel clothes (auto-equip):**
- It works out whether you're a **melee** fighter or a **shooter**: from your Vigor vs Shooting skill, or you can
  pick.
- It wears the best duel set and weapon for that style for each duel, and while idle or asleep.

**Check opponents now** lists who is in range, how far away they are, and your chance against each.

### Skills

![Skills tab](docs/img/skills.png)

- **Spend new skill points by myself**: each level gives 1 attribute point and 3 skill points.
- **New points go to:**
  - **balanced** (the default): duel skills, the skills of your best XP jobs, and health;
  - **jobs & quests first**: job, quest and crafting skills, health, riding; duels after;
  - **auto**: duel skills while duels are on, otherwise skills that open jobs with more XP;
  - **duel**, **XP jobs** or **construction**: pick one yourself.
- **Where new points go** (balanced and jobs builds, 2.3.0): each skill with your points, what gear adds, its share,
  and how far below it is. Points go to what's furthest below. Gear counts half, so a skill your gear lifts gets fewer.
- **Attributes and skills**: your current numbers, with your duel skills marked.
- **Shaman: move points already spent**: the in-game shaman lets you take back skill points for dollars. The tab
  works out how many points you put into a skill yourself, and where they would go in your build.
  1. Press **Open the shaman**, then click the Indian symbol in the game's skills window.
  2. Take the points out and confirm.
  3. Press **Spend free points now**, or leave them and the bot spends them within 20 minutes.

  The shaman gets more expensive the more points you move, and cheaper again over the following days. Moving a few
  at a time costs less.

### Quests

![Quests tab](docs/img/quests.png)

Your open quests, what each one still needs, and how the bot plans to get it:
- the job that drops the item;
- or the shop or market that sells it;
- or "do this one yourself" (fort battles, for example).

Quests are turned in automatically once they're finished, and new saloon quests and follow-ups are accepted.

### Farm

![Farm tab](docs/img/farm.png)

- **What to farm:** Quests (default), XP or Money. XP and Money can run for a set time, then it goes back to quests.
- **Best jobs for you now:** ranked by XP and $ per energy, with the walk.
- **Options:**
  - run length;
  - duel-safety banking amount;
  - longest walk to a job;
  - turn in finished quests while farming;
  - build up the town when it's worth it;
  - use items;
  - sleep at home when out of energy.

### Items

![Items tab](docs/img/items.png)

- **Crafting:**
  - crafts the recipes that still raise your profession skill, when you have the materials;
  - gathers materials;
  - learns new recipes.
- **Keep in stock:** products to keep farming during the XP grind.
- **Sell what nothing needs:** sells products that no quest, recipe or stock list needs, at your home-town general
  store. It keeps a few of each.
- **Market:** buys quest items within your limits, at your home town only.
- **Items it uses:** XP and money items at once, energy items when out of energy, health items when hurt.
- **Clothes:** the best set per job, using the game's own item calculator.
- **Upgrades:** keeps the copies an upgrade needs, buys missing ones at the home-town shops within your limits,
  and says when 3 are ready (see [What's new](#whats-new-in-20-to-230)).

### Trades

![Trades tab](docs/img/trades.png)

Only used with a [helper character](#8-optional-a-helper-character). Otherwise it says so.

### Report

![Report tab](docs/img/report.png)

A summary since the report started:
- levels and XP;
- money earned and banked;
- quests done;
- jobs run;
- items found, crafted and sold;
- sleep and skill points.

**Copy report** puts it on your clipboard, and **Start a new report** resets it.

**HTML reports:** paste a copied report or log into the offline [report viewer](docs/report.html) (download it and
open it in your browser) for charts, per-hour rates and a searchable log, then **Save as HTML**. See the
[HTML reports](../../wiki/HTML-Reports) wiki page.

### Settings

![Settings tab](docs/img/settings.png)

At the top are on/off switches for each thing the bot does. Untick anything you want to do yourself.

Below them are sections with the limits:
- **Quests**
- **Queue, travel and XP backup**
- **Sleep and health**
- **Money: bank and market** (see [Your town](#4-your-town))
- **Skill points and town**
- **Duels**
- **Long runs and safety**

Long runs and safety includes **Dry run**: it plans and logs, but queues nothing. That's good for trying it out.

### Log

![Log tab](docs/img/log.png)

Everything the bot did, with times. **Copy log** and **Copy diagnostics** are what to send when asking for help.

---

## 6. Safety: what it never does

- **Your own tasks:** while tasks you queued yourself are in the queue, the bot adds, cancels and banks nothing. It
  waits until they're done. Switch: **Wait for my tasks**.
- **Your own sleep:** a sleep you queued yourself is only ended once energy and HP reach the wake levels. Switch it
  off in Settings → Sleep and health: **Wake me from a sleep I queued myself**.
- **Items it never uses:** automation bonuses, premium/VIP items, nuggets, bonds, tickets, reset items and character
  bonuses, whatever their text says.
- **Your own town and alliance:** never duelled.
- **Purchases:** never over your limits (Settings → Money).
- **Other towns' markets:** only offers in a town within 30 min of home (Settings → Money). It walks there to pick
  them up. Everything else is bought at home.
- **Stopping:** pressing Stop never cancels anything already queued.

---

## 7. Troubleshooting

| Problem | Fix |
|---|---|
| No **AutoFarm** button | 1. Tampermonkey icon: is **TW AutoFarm** listed and switched on? 2. Chrome/Edge: is **Allow User Scripts** on (see [Install, step 2](#step-2-chrome-edge-and-brave-only-allow-user-scripts))? 3. Reload the game page. |
| "Another game tab is running AutoFarm: this tab waits" | Close the other game tab. This tab takes over within a minute. |
| The panel is off the screen | Zoom the browser out (Ctrl and −) until you see it, drag its title bar back, then zoom in again (Ctrl and 0). |
| It stopped doing anything | Look at the top line of the **Status** tab and the end of the **Log**. Most often it's out of energy and sleeping, or waiting for your own tasks. |
| It isn't banking | See [If it isn't banking](#if-it-isnt-banking). |
| "invalid session" in the log | You were logged out, or logged in somewhere else. Log in again in this tab. |
| Anything else | Send **Copy diagnostics** and **Copy log** (Log tab) to whoever gave you this script. Diagnostics don't contain your password. |

---

## 8. Optional: a helper character

If you play a second character in the **same town**, the main character can ask it for items:
1. The main character posts **buy orders** at your home market.
2. The helper fills them.
3. The main character picks the items up next time it's home.

In this edition (the telegram edition includes the helper edition), the helper's AutoFarm fills them by itself, and can send its bank money to the main
character. The main can also send its helpers commands by telegram and get their reports: **[TELEGRAM.md](TELEGRAM.md)**. Set both up on the **Trades** tab → **Main and helper**: **[HELPER.md](HELPER.md)** has the steps, the
settings and the warning about the game's terms.
- **Price:** orders go up at the shop price, then 2× and 4× if the game says "too low".
- **Cash:** they're paid from the cash the main character carries, so that much is kept out of the bank.
- **Limit:** quest-item orders are capped at "helper orders a day" (Settings, $500 by default).

---

## 9. For developers

The logic is tested against a fake copy of the game. The tests need Node 18 or newer, with no packages to install:

```
node test/harness.test.js
```

`test/ui-preview.html` shows the panel on a fake game page, with nothing sent to The West. Serve the folder (for
example `python -m http.server`) and open `/test/ui-preview.html`. The screenshots in this README come from that
page:

| Add to the URL | Does |
|---|---|
| `?open=1` | opens the panel |
| `&start=1` | presses Start |
| `&tab=duels` | shows a tab |
| `&sec=money` | opens a Settings section |

### License

Free and open source under the [MIT License](LICENSE): use it, change it and share it, keeping the copyright notice.

### Not built yet

- Moving skill points with the shaman. The Skills tab shows the plan, and you move the points in the game yourself.
- Town-only market listings.
