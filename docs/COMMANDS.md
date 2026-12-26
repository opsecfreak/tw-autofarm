# Command card

Every command TW AutoFarm 2.5.1 takes. Type them in the command box: AutoFarm panel → **Status** tab → **Commands**,
one command, then Enter. `help` lists them in the game too.

There's also a page version with copy buttons and a filter: download
[command-card.html](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/docs/command-card.html) (or take it
from the [release](https://github.com/opsecfreak/tw-autofarm/releases/latest)) and open it in your browser.

## Ask (read only)

| Command | What you get back |
|---|---|
| `status` | Level, energy, HP, cash, queue, what it's doing now, quests, last warnings |
| `quests` | Every open quest, what it still needs, or why it can't be finished right now |
| `log 10` | The last 10 log lines (default 15, at most 80) |
| `energy` | Energy used today by duels and by jobs, and the duel share limit |
| `places` | Places quests ask for that nobody knows yet, and the minimap spot numbers to pick from |
| `skills` | The build, the next level's points, the goals, and which skills are below or over their share, with and without gear |
| `upgrades` | The gear it keeps copies of for item upgrades, what's ready (3 of one level) and what's still missing |
| `help` | The full list |

## Tell it what to do

| Command | What it does |
|---|---|
| `start` / `stop` | Turns the bot on or off |
| `set <name> <value>` | Changes one setting (names below). Money limits can only go down this way |
| `skip <words>` / `unskip <words>` | Leaves out the quests with those words in the title, or takes them back |
| `place Ghost town = 22` | Tells it which minimap spot a quest place is (see `places`). `place Ghost town forget` undoes it |
| `reskill` | Shows what the one-time skill redistribution would move, and the price |
| `reskill 5000` / `reskill stop` | Starts it with that dollar limit for the whole move, or stops it. Dollars only, never nuggets |

## Names for `set`

| Name | Values | Example |
|---|---|---|
| `farmmode` | quests · xp · money | `set farmmode money` |
| `duelrisk` | off · safe · balanced · bold · hunt | `set duelrisk safe` |
| `duels` | on · off | `set duels off` |
| `duelenergy` | 0–100: the % of the day's energy duels may use (0 = no limit) | `set duelenergy 25` |
| `build` | balanced · jobs · duel · xp · build: where new skill points go | `set build jobs` |
| `repeatable` | on · off: work on and pick up repeatable quests | `set repeatable off` |
| `crafting` | on · off | `set crafting on` |
| `craftwhenidle` | on · off: crafting materials first when every quest waits | `set craftwhenidle on` |
| `buildlast` | on · off: town construction only when no XP job can go, at most 2 runs queued (2.5.1) | `set buildlast on` |
| `buying` | on · off: buy quest items no job gives | `set buying off` |
| `buymax` | $ per piece (only lower) | `set buymax 500` |
| `daymax` | $ a day (only lower) | `set daymax 1500` |
| `wakeenergy` | 0–150: wake up for quests once energy is back to this | `set wakeenergy 40` |
| `jobitems` | on · off: use "+labor points" job items | `set jobitems on` |

## Good combinations

| You want | Type, one after another |
|---|---|
| A quick look | `status`, then `quests` |
| Why is it stuck? | `status`, `quests`, `log 10` |
| A money day | `set farmmode money` (and `set farmmode quests` to go back) |
| Play it safe | `set duelrisk safe`, `set duelenergy 20` |
| Gear and skills | `skills`, `upgrades` |

## Good to know

- `set` can only lower money limits. Raise them in Settings → Money.
- Item upgrades: since 2.4.0 the bot does them itself, for dollars only. It needs 3 copies in the bag, the price
  within Items → Upgrades, and twice the price in cash. If nuggets ever go down, it stops for good. The rest are your
  click (Inventory → **Upgrade Items**).
- Dry run (Settings → Long runs and safety) plans and logs, but queues nothing.

## In the telegram edition

The [telegram edition](https://github.com/opsecfreak/tw-autofarm/tree/telegram) is for a main character with helper
characters (one account per player per world is the game's rule: read its warning first). It adds three commands:

| Command | What it does |
|---|---|
| `report` | The report since you left: levels, XP, money, quests, items |
| `work Picking cotton 3h` | That job first for that long (default 2 h), then back to the plan. `work stop` ends it |
| `sell 10 Feather at 9` | Lists 10 at the home-town market: an auction from the shop value + $10, with $9 each as the buy-now price, for 5 days |

A main character can also send any of these commands to its helpers by in-game telegram. The subject starts with
`AF`, with one command per line. See
[TELEGRAM.md](https://github.com/opsecfreak/tw-autofarm/blob/telegram/TELEGRAM.md).

---

[← Documentation](README.md) · [Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)
