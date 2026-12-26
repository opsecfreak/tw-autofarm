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
to the game page and plays your characters for you: quests, levelling, money, banking, sleep, clothes, duels,
crafting and item upgrades. Leave it running and come back to level-ups.

**[➜ Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/telegram/tw-autofarm.user.js)** ·
[Documentation](docs/README.md) ·
[Command card](docs/COMMANDS.md) ·
[Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) ·
[Add-ons](addons/README.md)

![The AutoFarm button and panel in the game page](docs/img/overview.png)

> **Read this first.** The game's rules may not allow automation, and AutoFarm isn't approved by InnoGames. You use it
> at your own risk. The script only does what the game's own buttons do, from inside your game tab, and sends your data
> nowhere else.

## Install in four steps

1. Add **[Tampermonkey](https://www.tampermonkey.net/)** to your browser.
2. Chrome, Edge, Brave: right-click its icon → **Manage extension** → switch on **Allow User Scripts**.
3. Open **[the install link](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/telegram/tw-autofarm.user.js)** and
   press **Install**.
4. Open The West in **one tab**, click the brown **AutoFarm** button, press **Start**.

Pictures for every step: [docs/INSTALL.md](docs/INSTALL.md). Updates come by themselves, about once a day.

## What it does

- **Quests:** farms the items each quest needs at the best job, buys the ones no job gives (within your limits),
  turns quests in and takes the follow-ups. Quests that can't be finished right now wait, and say why. Event items
  are left to you, and **Drop** frees a slot in a full quest log.
- **Levels:** when no quest needs anything, it works the jobs with the most XP per energy point.
- **Looks after itself:** sleeps in your town's hotel when energy or HP runs out, uses energy and health items,
  reloads the page if the game hangs.
- **Money and the market:**
  - banks in your home town before you carry much;
  - sells what nothing needs, including other professions' recipes, as 5-day auctions from the shop value + $10;
  - buys quest items and upgrade copies within your limits.
- **Clothes and duels:** the best set for each job, the duel set for duels, duels only when the odds are good.
- **Skills and upgrades:**
  - spends new skill points where you're furthest behind (gear counted half);
  - keeps the copies an item upgrade needs;
  - upgrades by itself when 3 are ready, for dollars only, never nuggets.
- **Shows its work:** a log line for everything, a report since you left, an Advisor tab, a command box.

## Documentation

| Read | For |
|---|---|
| [Install](docs/INSTALL.md) | The four steps with pictures, updates, uninstalling |
| [Getting started](docs/GETTING-STARTED.md) | The panel, what to press for quests, XP, money or duels, level profiles |
| [Your town](docs/TOWN.md) | What your town needs, banking, the treasury share, a message to share with your town |
| [The tabs](docs/TABS.md) | Every tab, one by one |
| [Command card](docs/COMMANDS.md) | Every command for the command box ([page version](docs/command-card.html)) |
| [What's new](docs/WHATS-NEW.md) | 2.0 to 2.5.1 |
| [Safety](docs/SAFETY.md) | What it never does |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | No button, two tabs, not banking and more |
| [A helper character](docs/HELPER-CHARACTER.md) | Asking a second character in your town for items |
| [Market Helper (add-on)](docs/MARKET-HELPER.md) | Selling what you don't need, auctions with last-second bids, buy-now, prices |
| [For developers](docs/DEVELOPERS.md) | Tests, the preview page, the license |

The [wiki](https://github.com/opsecfreak/tw-autofarm/wiki) has all of this and more: best settings, tweaking, the log
and report, privacy.

## Add-on scripts

Separate scripts with their own button. They run next to AutoFarm or on their own, and never replace it. All of them
are listed in [addons/](addons/README.md).

| Add-on | What it does | Install |
|---|---|---|
| **[TW Market Helper](docs/MARKET-HELPER.md)** | Sorts your bag into what you still need and what can go, and sells what you tick in one go: on your home-town market (everyone or town members, 1 to 7 days) or to the shop. Watches your auctions and bids again in the last seconds, never above your cap. Buys under your buy-now limits. Remembers prices and reads the game's outbid telegrams. | [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/addons/tw-market-helper.user.js) |
| **[TW Item Manager](https://github.com/opsecfreak/tw-autofarm/blob/item-manager/ITEM-MANAGER.md)** | Spare items to your town's market by itself, and your best gear on | [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/item-manager/tw-item-manager.user.js) |

![The Market Helper's Sell tab, with filters](docs/img/market/sell-filters.png)

## This edition

This branch (`telegram`) is the **telegram edition**. Install it on every character that plays with it, and read **[TELEGRAM.md](TELEGRAM.md)** for the setup and the warning. The documentation in `docs/` is shared with the normal edition; the helper side is in [HELPER.md](HELPER.md) and the telegram commands are in TELEGRAM.md and the [command card](docs/COMMANDS.md#in-the-telegram-edition).

One character only? Use the [normal edition](https://github.com/opsecfreak/tw-autofarm) and its [release](https://github.com/opsecfreak/tw-autofarm/releases/latest). All three side by side: [Which script do I need?](https://github.com/opsecfreak/tw-autofarm/wiki/Which-Script-Do-I-Need)

## License

Free and open source under the [MIT License](LICENSE).
