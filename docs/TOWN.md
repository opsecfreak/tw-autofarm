# Your town

AutoFarm works from your **home town**, the town you're a member of. It banks there, sleeps in its hotel, shops at its
store and market, and helps build it. There's nothing to type: it reads your town from the game every time the page
loads, and follows you if you move to another town.

# What your town needs

| Building | What the bot uses it for |
|---|---|
| **Bank** | Deposits, so a lost duel costs you little. The deposit fee is set by the town. |
| **Hotel** | Sleeping when energy or HP runs low, in the best room the hotel has. |
| **General store** | Selling spare products and buying quest items. |
| **Market** | Quest items no job gives, and orders between your own characters. |

No town yet? Ask a founder or councillor for an invite, or found your own. Without a home town the bot can't bank or
sleep in a hotel.

# What it does for your town

![Items tab → Town](img/town.png)

| What | Default | Where to change it |
|---|---|---|
| **Treasury share:** part of every deposit goes into the town treasury, which pays for town buildings | 10 % | Items tab → **Town** (0 = keep it all) |
| **Town building:** during the XP grind it works on the town's buildings when that gives at least 60 % of the best job's XP | on, paid by the treasury | Items tab → **Town** |
| **Never duels your town:** player duels and bounty hunting skip your town and your alliance | always | |
| **Town invites:** invites players without a town nearby, 2 a day. Only founders and councillors may invite | off | Settings → **Town invites**, and Settings → **Skill points and town** |

![Settings → Skill points and town](img/settings-town.png)

# Share it with your town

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

# Banking

Carried cash can be lost if another player beats you in a duel, so the bot banks it in your home town.

# When it deposits

![Settings → Money: bank and market](img/settings-money.png)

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

# Sleeping in your town

The bot sleeps in your home town's hotel, in the best room it has. To sleep somewhere else, set **Settings → Sleep
and health → Town id to sleep in** (0 = home town).

# If it isn't banking

Open the **Log** tab. The bot says why it isn't banking, for example:

| Log message | Means |
|---|---|
| "…but banking is switched off" | Switch **Bank at home** back on at the top of Settings. |
| "…not depositing: 'deposit when cash is at least' is $…" | Your cash is under that amount. |
| "Carrying $… but home is … away, over the … min limit" | Raise "…up to this walk (min)". |
| "Could not deposit: …" | The game refused the deposit (no bank, for example). The game's reason follows. |

**No home town at all:** the bot can't bank or sleep in a hotel. Join a town first.

---

[← Documentation](README.md) · [Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)
