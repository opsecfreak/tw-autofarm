# TW AutoFarm: helper edition

> On the `telegram` branch: the **telegram edition** includes everything on this page. Install it from
> [TELEGRAM.md](TELEGRAM.md) instead, and set up **Main and helper** as described here.

For players who run a **main character** and a **helper character** in the same town. The helper farms what the
main character needs, fills the main's buy orders at the home-town market by itself, and can send its bank money to
the main character.

> [!WARNING]
> **Read this first. The West's terms forbid a second account of your own in the same world.** The General Terms and
> Conditions, art. 5.4: one account per game world, and multi-accounts "can be punished with an immediate ban". If
> both characters are yours and in the same world, **both accounts can be banned**, along with everything on them.
> Automation is against the terms too (art. 11.1).
>
> The game's rules do allow **two different players** to trade with each other and use the bank transfer, even when
> they share an internet connection or a computer. They must never duel each other or put bounties on each other.
> ([The West support: shared connections](https://support.innogames.com/kb/TheWest/en_DK/886))
>
> You use this at your own risk.

**[➜ Install the helper edition](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/helper/tw-autofarm.user.js)**
on both characters. It replaces the normal TW AutoFarm if you have it, and keeps your settings. Updates come from this
`helper` branch by themselves.

---

## How it works

| | Main character | Helper character |
|---|---|---|
| **1. Orders** | Posts buy orders at the home-town market for quest items that take a lot of energy to farm, or that no job gives, at the shop price | Reads the main's orders every 10 minutes while it's in the home town. It knows them by the main's player id |
| **2. Farming** | | Puts what the main ordered on its stock list, so its XP grind farms it |
| **3. Delivery** | | Sells into exactly those orders once it has enough. Its own quests keep what they need. Nobody else's orders are touched |
| **4. Pick-up** | Picks the items up next time it's home | Picks up the money the main paid |
| **5. Money back** | Gets the helper's bank money by bank transfer | Only if you tick it: sends what's in its bank above a floor ($300) to the main, every 15 minutes in town |

A **daily meeting** (optional) brings both home at the same hour, so orders go up, get filled and get picked up in
one visit.

## Set up

You need TW AutoFarm installed for both characters. Each character plays in its own browser or browser profile
(the game keeps one login per browser), in one tab.

### On the main character

Trades tab → **Main and helper**:

1. **This character is:** the main character.
2. **Helper's name:** the helper character's name.
3. Tick **Ask the helper for items**.
4. Note **this character's name and player id**, which the box shows. The helper needs them.

![Main and helper on the main character](docs/img/helper-role-main.png)

### On the helper character

Trades tab → **Main and helper**:

1. **This character is:** the helper. This also switches on farming the stock list.
2. **Main character's name** and **player id**: from the main's box.
3. **Sell into its buy orders** is on by default.
4. **Send bank money to it** is off by default. Tick it if you want the helper's money to go to the main. It keeps
   $300 in the bank and sends only when at least $200 can go. You can change both amounts.

![Main and helper on the helper character](docs/img/helper-role-helper.png)

### On both

**Daily meeting at home** (Trades tab): pick the **same hour** on both. It's stored in UTC, so it's the same moment
on both computers whatever their clocks say. Both walk home if they're within 45 minutes, and wait 30 minutes.

![The Trades tab on the main character](docs/img/helper-trades.png)

## Settings

| Setting | Default | Where | What it does |
|---|---|---|---|
| This character is | not set up | Trades → Main and helper | Main character, helper, or neither |
| Helper's name | – | main | Shown in the log and on the Trades tab |
| Ask the helper for items | off (tick it) | main | Buy orders at your home market for the helper to fill |
| Ask for a quest item once farming it takes this much energy | 30 | main, Items tab | Below that, the main farms it itself |
| At most this much $ in orders a day | 500 | main, Items tab | The daily cap on quest-item orders |
| Main character's name | – | helper | Bank transfers go to this name |
| Main character's player id | 0 | helper | Its buy orders are recognised by it. Nothing is delivered without it |
| Sell into its buy orders | on | helper | Delivery every 10 minutes in the home town |
| Send bank money to it | **off** | helper | Bank transfers to the main character |
| …keep this much in the bank | $300 | helper | Never sent |
| …send only when at least this much can go | $200 | helper | Avoids many small transfers and fees |
| Daily meeting at home | off | both, Trades tab | Same hour on both |

## What the log says

| Line | Means |
|---|---|
| `Farming for <main>: 10× Feather is on the stock list` | The main ordered it, and the helper's XP grind farms it |
| `Delivered 10× Feather to <main> (its buy order, $90)` | Filled; the main picks it up at home |
| `Sent $700 from the bank to <main> (fee $35)` | Bank transfer done; the fee the game took is learned for the next one |
| `Bank transfer to <main> refused: …` | The game's reason follows. It tries again in 6 hours, or in 15 minutes if it was the fee |
| `Could not deliver …` | The game refused the sale; the game's reason follows |

## Good to know

- **Not yet seen in a live game:** the bank transfer's reply (the fee and the new balance) and the player id on a buy
  order are read the way the game is expected to send them. If something is off, the log says so. Send **Copy
  diagnostics** and **Copy log** in an [issue](https://github.com/opsecfreak/tw-autofarm/issues).
- **The helper never posts orders, and never sells into anyone else's.** Its normal "sell into buy orders that pay
  more" stays off on the helper.
- **Duels:** each character follows its own Duels tab. Player duels never pick your own town or alliance, and both
  characters are in the same town.
- **Going back to the normal edition:** install from the
  [main link](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js). It replaces this
  one and keeps your settings.

Everything else works exactly as in the normal edition: see the [README](README.md) and the
[wiki](https://github.com/opsecfreak/tw-autofarm/wiki).
