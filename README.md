# TW AutoFarm

A Tampermonkey userscript for the browser game [The West](https://www.the-west.net/). It adds an **AutoFarm** panel
to the game page and plays your character for you, so you can leave it running and come back to level-ups.

It does quest work, levelling, money farming, banking, sleeping, clothes and duels.

**📖 [Read the wiki](../../wiki):**
[Installation](../../wiki/Installation) ·
[Getting started](../../wiki/Getting-Started) ·
[Features](../../wiki/Features) ·
[Safety and open source](../../wiki/Safety-and-Open-Source) ·
[FAQ](../../wiki/Troubleshooting-and-FAQ)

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
4. [Banking and your town](#4-banking-and-your-town)
5. [The tabs, one by one](#5-the-tabs-one-by-one)
6. [Safety: what it never does](#6-safety-what-it-never-does)
7. [Troubleshooting](#7-troubleshooting)
8. [Optional: a helper character](#8-optional-a-helper-character)
9. [For developers](#9-for-developers)

**New in 2.0 to 2.1.5:** see [What's new](#whats-new-in-20-to-215).

---

## What's new in 2.0 to 2.1.5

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

AutoFarm installs like the other userscripts for The West, such as TW-Calc, The West Essentials and the scripts of
the community group [The-West-Scripts](https://github.com/The-West-Scripts) ("The West UserScript Developers
Community"). A browser extension, Tampermonkey, runs one script file inside your game page. It takes about two
minutes.

1. **Install Tampermonkey** from your browser's store:

   | Browser | Where |
   |---|---|
   | Chrome / Brave / Opera | [Chrome Web Store](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) |
   | Firefox | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/tampermonkey/) |
   | Microsoft Edge | [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd) |
   | Safari | [tampermonkey.net](https://www.tampermonkey.net/?browser=safari) |

   **Chrome, Edge, Brave:** also open the extension's details (right-click the icon → **Manage extension**) and
   switch on **Allow User Scripts** (on older versions: **Developer mode**, top right of `chrome://extensions`).
   Without it the script installs but never runs.
2. **Install the script:** open **[Install TW AutoFarm](../../raw/main/tw-autofarm.user.js)** and press **Install**
   on the page Tampermonkey shows.
3. **Check it:** open the game in **one** tab. A brown **AutoFarm** button appears at the top left. Click it, then
   press **Start**.

**Updates** come by themselves, about once a day (Tampermonkey icon → **Check for userscript updates** to check now).
Your settings and history are kept. The manual way, staying on a version, and uninstalling are on the wiki:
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

## 4. Banking and your town

Carried cash can be lost if another player beats you in a duel, so the bot banks it for you. Here is how it works and
how to set it up for **your** town.

### Your home town is the bank

The bot banks at your **home town**, the town you're a member of. It's set up for your town when:

1. **You've joined the town.** Ask the town founder or a councillor for an invite and accept it, or found your own
   town. Check in the game: your character profile shows your town.
2. **The town has a bank.** Banks are a town building. If yours has none yet, it has to be built at the town hall
   first. The bank's deposit fee is set by the town.

There's nothing to type in. The bot reads your home town from the game and uses it automatically: the bank, the
hotel for sleeping, the market and the general store.

If you change towns later, the bot follows. It reads the town again every time the page loads.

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
- **Far trips**: quest places the game doesn't name; pick the spot once and it remembers;
- **Shopping list**: quest items no job gives, which it buys at shops or the market (within your limits);
- **Preview next**: shows what it would do, without doing it;
- **Copy diagnostics**: for bug reports.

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
  - **auto**: duel skills while duels are on, otherwise skills that open jobs with more XP;
  - **duel**, **XP jobs** or **construction**: pick one yourself.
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
- **Money: bank and market** (see [Banking](#4-banking-and-your-town))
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
| No **AutoFarm** button | 1. Tampermonkey icon: is **TW AutoFarm** listed and switched on? 2. Chrome/Edge: is **Allow User Scripts** on (see [Install](#step-1-install-tampermonkey))? 3. Reload the game page. |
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

To switch it on, on the **main** character:
1. Go to the **Items** tab → **Items from your helper**.
2. Type the helper's character name.
3. Tick **Ask … for items**.

Filling the orders on the helper's side isn't part of this script; the helper fills them by hand.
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
