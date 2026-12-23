# TW AutoFarm: telegram edition

Everything in the [helper edition](HELPER.md), plus **commands and reports by in-game telegram**. Your main character
tells one or more helper characters what to do: status, work on a job, sell something, change a setting, start or
stop. Each helper answers in the same telegram and can send a daily report.

> [!WARNING]
> **Read this first. The West's terms forbid a second account of your own in the same world.** The General Terms and
> Conditions, art. 5.4: one account per game world, and multi-accounts "can be punished with an immediate ban".
> Automation is against the terms too (art. 11.1). Every extra account is one more that can be banned, and the main
> can go with them.
>
> **Telegrams are stored on InnoGames' servers.** Every command and every answer is a written record there.
>
> You use this at your own risk.

**[➜ Install the telegram edition](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/telegram/tw-autofarm.user.js)**
on **every** character, the main and each helper. It replaces any other TW AutoFarm edition and keeps your settings.
Updates come from this `telegram` branch by themselves.

---

## How it works

1. The main character sends a telegram to its helpers. The **subject starts with `AF`**, and the text has **one
   command per line**. The panel's **Send** button writes it for you, but a telegram you write by hand works too.
2. Every few minutes (5 by default), each helper reads its telegrams. It runs the lines of a telegram only if:
   - the subject starts with `AF`, and
   - the game says the post was written by the **main character's player id**.

   Anyone else's telegram is ignored. So are commands already in the inbox when you switched telegrams on.
3. The helper answers **in the same telegram** with what each command printed.
4. The main character's panel shows the answers and reports (Trades tab → **Telegram commands**).

A stopped helper still reads its telegrams while its game tab is open, so `start` works.

## Set up

First set up **Main and helper** on each character, as in the [helper edition](HELPER.md#set-up). The helper needs the
main character's name and player id.

Then, on the Trades tab → **Telegram commands**:

| On the main character | On each helper |
|---|---|
| Tick **Send commands by telegram and collect the answers** | Tick **Obey command telegrams from …** |
| Type the **helpers' names**, comma-separated | Optional: tick **Obey commands that change things** (off: only the read-only commands below) |
| | Optional: **Daily report** at an hour of your choice |

![Telegram commands on the main character](docs/img/telegram-main.png)

![Telegram commands on a helper](docs/img/telegram-helper.png)

## Commands

**Always allowed** (they only read):

| Command | Answer |
|---|---|
| `status` | Level, energy, HP, cash, queue, what it's doing, quests, and any `work` or `sell` command waiting |
| `report` | The report since you left: levels, XP, money, quests, items |
| `quests` | Every open quest and what it still needs, or why it can't be finished |
| `log 20` | The last 20 log lines |
| `energy` | Energy used today by duels and by jobs |
| `places` | The places quests ask for |
| `upgrades` | The gear it keeps copies of for item upgrades, what's ready (3 of a level) and what's missing |
| `skills` | The build, the next level's points, the goals, and the skills under and over their share (with and without gear) |
| `help` | The full list |

**Only with "Obey commands that change things"** on the helper:

| Command | What it does |
|---|---|
| `start` / `stop` | Starts or stops the bot |
| `work Picking cotton 2h` | That job first for that long (default 2 h, at most 24 h), then back to the normal plan. `work stop` ends it |
| `sell 10 Feather at 9` | Lists 10 Feathers at the home-town market, now or next time it's there: an auction from the shop value + $10, with $9 each as the buy-now price, for the days set in Items → Sell what nothing needs (5 by default; 2 before 2.4.0). Without a price: 90 % of the store's price. Items its own quests need are kept |
| `set farmmode xp` | One of: `farmmode` (quests, xp, money), `duelrisk`, `build`, `duels`, `duelenergy`, `repeatable`, `crafting`, `craftwhenidle`, `buying`, `buymax`, `daymax` (these two only lower), `wakeenergy`, `jobitems` |
| `skip <words>` / `unskip <words>` | Leaves a quest out, or takes it back |
| `place <name> = <spot>` | Tells it where a quest place is |
| `reskill` / `reskill <dollars>` | Shows the one-time skill redistribution, or starts it with that dollar limit |

Several lines run in order, and the answer lists each one:

```text
To:      HelperA; HelperB
Subject: AF: morning
status
work Picking cotton 3h
sell 10 Feather at 9
```

## Reports

- **Daily report:** pick an hour on the helper. It sends `AF report: <name>` to the main character once a day, with the
  status and the report.
- **Now:** the helper's **Send one now** button, or the command `report` from the main character.

## Good to know

- **Not seen in a live game yet.** The telegram requests come from the game's own code (send, list, read, reply) but
  haven't been tried live with AutoFarm. If something is off, the log says so (`Telegrams: …`). Send **Copy
  diagnostics** and **Copy log** in an [issue](https://github.com/opsecfreak/tw-autofarm/issues).
- **Long threads:** a helper reads the first page of a telegram. Send each batch of commands as a new telegram (the
  **Send** button does) rather than replying in a very long thread.
- **Answers are cut at about 2,000 characters.** Use `log 10` rather than `log 80`.
- **`sell` lists for everyone** on the home-town market. AutoFarm can't list for town members only yet, because the
  game's value for it isn't known. The [Market Helper](docs/MARKET-HELPER.md) add-on can: it learns the value from
  one listing of yours.
- **Dry run** (Settings) sends and runs nothing.
- **Back to another edition:** install the [helper](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/helper/tw-autofarm.user.js)
  or [normal](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js) edition. It replaces
  this one and keeps your settings.

Which script to use, and how the editions differ:
[Which Script Do I Need?](https://github.com/opsecfreak/tw-autofarm/wiki/Which-Script-Do-I-Need)
