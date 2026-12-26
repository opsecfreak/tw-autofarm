# The tabs, one by one

# Status

![Status tab](img/status.png)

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

![Status tab → Commands, after "status"](img/commands.png)

![Status tab → Places your quests ask for](img/places.png)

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

# Advisor

![Advisor tab](img/advisor.png)

What your energy is best spent on right now: the XP grind, money, quest work or duels, compared per energy point.
The buttons switch the mode. Further down: what really happened since you left, duel targets, and which recipes make a
profit or raise your crafting skill.

# Level up

See [Level up mode](GETTING-STARTED.md#level-up-mode) above. Further down the tab:
- **Food, drinks and buffs**: which item types it may use;
- the pace (XP per hour).

# Duels

![Duels tab](img/duels.png)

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

# Skills

![Skills tab](img/skills.png)

- **Spend new skill points by myself**: each level gives 1 attribute point and 3 skill points.
- **New points go to:**
  - **balanced** (the default): duel skills, the skills of your best XP jobs, and health;
  - **jobs & quests first**: job, quest and crafting skills, health, riding; duels after;
  - **auto**: duel skills while duels are on, otherwise skills that open jobs with more XP;
  - **duel**, **XP jobs** or **construction**: pick one yourself.
- **Where new points go** (balanced and jobs builds, 2.3.0): each skill with your points, what gear adds, its share,
  and how far below it is. Points go to what's furthest below. Gear counts half, so a skill your gear lifts gets fewer.
- **Health and quest jobs** (2.5.0): 30 % of every batch goes to Health. A job a quest needs that you can't do yet
  gets half of the rest, towards it, and it is tried once in your best clothes first. The shaman never lowers Health.
- **Attributes and skills**: your current numbers, with your duel skills marked.
- **Shaman: move points already spent**: the in-game shaman lets you take back skill points for dollars. The tab
  works out how many points you put into a skill yourself, and where they would go in your build.
  1. Press **Open the shaman**, then click the Indian symbol in the game's skills window.
  2. Take the points out and confirm.
  3. Press **Spend free points now**, or leave them and the bot spends them within 20 minutes.

  The shaman gets more expensive the more points you move, and cheaper again over the following days. Moving a few
  at a time costs less. A shift the bot plans by itself never holds up work (2.5.1): when only you can do it, the log
  suggests it.

# Quests

![Quests tab](img/quests.png)

Your open quests, what each one still needs, and how the bot plans to get it:
- the job that drops the item;
- or the shop or market that sells it;
- or "do this one yourself" (fort battles, for example).

Quests are turned in automatically once they're finished, and new saloon quests and follow-ups are accepted. When you
arrive at a quest giver, by your own walk or the bot's, it turns in and accepts what is offered there.

A quest that can't be finished now says why (an event item, a place nobody knows, an earlier part given somewhere
unknown, labor points). Next to it, **Drop** cancels it in the game after asking you, so one quest log slot is free
(2.5.0). With a full quest log (30 of 30) the game takes no new quests.

# Farm

![Farm tab](img/farm.png)

- **What to farm:** Quests (default), XP or Money. XP and Money can run for a set time, then it goes back to quests.
- **Best jobs for you now:** ranked by XP and $ per energy, with the walk.
- **Options:**
  - run length;
  - duel-safety banking amount;
  - longest walk to a job;
  - turn in finished quests while farming;
  - build up the town, only when no XP job can go (2.5.1; Items tab → Town);
  - use items;
  - sleep at home when out of energy.

# Items

![Items tab](img/items.png)

- **Crafting:**
  - crafts the recipes that still raise your profession skill, when you have the materials;
  - gathers materials;
  - learns new recipes.
- **Keep in stock:** products to keep farming during the XP grind.
- **Sell what nothing needs:** sells products that no quest, recipe or stock list needs, at your home-town general
  store. It keeps a few of each. It also sells recipes of other professions and copies of recipes you know (2.4.0).
  Market listings are auctions from the shop value + $10, for everyone, for the days you set (5 by default).
- **Market:** buys quest items within your limits, at your home town only. It also buys the copies an upgrade needs
  at up to $1,000 a piece, or puts up a buy order for them (2.4.0).
- **Items it uses:** XP and money items at once, energy items when out of energy, health items when hurt.
- **Clothes:** the best set per job, using the game's own item calculator. A job that only opens in its own clothes
  goes in right behind the running task, with its clothes on first (2.5.1).
- **Upgrades:**
  - keeps the copies an upgrade needs;
  - buys missing ones at the home-town shops, or on the market, within your limits;
  - when 3 are in the bag, upgrades the piece itself, for dollars only (2.4.0). It stops for good if nuggets ever go
    down.

  See [What's new](WHATS-NEW.md).

# Trades

![Trades tab](img/trades.png)

Only used with a [helper character](HELPER-CHARACTER.md). Otherwise it says so.

# Report

![Report tab](img/report.png)

A summary since the report started:
- levels and XP;
- money earned and banked;
- quests done;
- jobs run;
- items found, crafted and sold;
- sleep and skill points.

**Copy report** puts it on your clipboard, and **Start a new report** resets it.

**HTML reports:** paste a copied report or log into the offline [report viewer](report.html) (download it and
open it in your browser) for charts, per-hour rates and a searchable log, then **Save as HTML**. See the
[HTML reports](https://github.com/opsecfreak/tw-autofarm/wiki/HTML-Reports) wiki page.

# Settings

![Settings tab](img/settings.png)

At the top are on/off switches for each thing the bot does. Untick anything you want to do yourself.

Below them are sections with the limits:
- **Quests**
- **Queue, travel and XP backup**
- **Sleep and health**
- **Money: bank and market** (see [Your town](TOWN.md))
- **Skill points and town**
- **Duels**
- **Long runs and safety**

Long runs and safety includes **Dry run**: it plans and logs, but queues nothing. That's good for trying it out.

# Log

![Log tab](img/log.png)

Everything the bot did, with times. **Copy log** and **Copy diagnostics** are what to send when asking for help.

---

[← Documentation](README.md) · [Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)
