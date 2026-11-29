# TW AutoFarm

A Tampermonkey userscript for the browser game [The West](https://www.the-west.net/). It runs inside the game page
and uses the game's own objects and requests (the same ones the normal buttons use).

> **Use at your own risk.** The game's rules may not allow automation. Your account is your responsibility.

## What it does

- **Quests:** reads your open quests and farms the items they need at the right jobs. It also picks up, accepts and
  turns in quests (follow-ups too) and wears quest items.
- **Farming modes:**
  - **Level up:** XP jobs, with finished quests still turned in.
  - **XP farm** and **money farm:** the best job per energy within a walk limit.
  - **Task chain:** your own list of jobs, item targets and grinds.
- **Clothes:** the best set for each job, a duel set for duels, and your fastest horse for walks.
- **Energy and health:** uses energy and health items. It sleeps in the best hotel room when out of energy or hurt,
  and gets up early when there's energy for a few runs.
- **Money:** banks at home, walking home once cash passes a limit. Part of each deposit can go to the town treasury.
  It also sells farmed items at the general store and buys quest items at shops or on the market.
- **Duels:** an optional risk level (Safe, Balanced, Bold, Hunt). The win-chance estimate learns from your own
  results. Safety rules:
  - cash is banked first;
  - duels only with enough HP;
  - never your own town or alliance.
- **Skills:** spends free points on a duel build, on the skills that open better XP jobs, or on construction.
  The Skills tab plans a shaman re-skill.
- **Town:** builds up your home town when it gives about as much XP as the best job.
- **Report:** a summary of what it did while you were away (levels, XP, money, quests, jobs, items, sleep) and
  a log.
- **Leaves your own tasks alone:** while tasks you queued yourself are in the queue, it adds, cancels and banks
  nothing.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Open `tw-autofarm.user.js`, copy it into a new Tampermonkey script, and save.
3. Load the game in **one tab only**. A **TW AutoFarm** panel appears. Pick a mode on the Level up or Status tab.

Settings are stored in the browser, per character.

## Optional: a helper character

If you play a second character in the same town, AutoFarm on the main character can post buy orders at the home
market for items you want from it. Set **Settings → helper name** and switch **helper orders** on. Both are off by
default. Filling the orders on the helper's side is not part of this script.

## Tests

The logic is tested against a fake copy of the game:

```
node test/harness.test.js
```

The tests need Node 18 or newer, with no packages to install.

## Not built yet

- Moving skill points with the shaman. The Skills tab shows a plan, and you move the points in the game yourself.
- Town-only market listings.
