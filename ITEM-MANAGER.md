# TW Item Manager

A **separate** Tampermonkey script, not a TW AutoFarm edition. It sorts your bag into what you still need and what can
go. After a day for you to look the list over, it lists the spare items at your home-town market, **for town members
only**. It also finds the best gear you own for duels, construction, travel or any job, and puts it on.

**[➜ Install TW Item Manager](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/item-manager/tw-item-manager.user.js)**

> **Selling a full bag yourself?** The newer [TW Market Helper](https://github.com/opsecfreak/tw-autofarm/blob/main/docs/MARKET-HELPER.md)
> add-on (on `main`, in `addons/`) sorts the bag the same way. You pick what goes, with filters for clothes, weapons,
> potions and more, and it sells it all in one go, for everyone or town members. It also handles auctions and buying.
> The Item Manager still puts on your best gear. If you run both, the Market Helper can turn the Item Manager's
> automatic listing off. All add-ons: [addons/README.md](https://github.com/opsecfreak/tw-autofarm/blob/main/addons/README.md).

| | TW AutoFarm (any edition) | TW Item Manager |
|---|---|---|
| What it does | Plays your character: quests, jobs, sleep, bank, duels | Sorts your bag, sells spare items to your town, best gear |
| Button in the game | brown **AutoFarm** | green **Items** |
| In Tampermonkey | "TW AutoFarm" | "TW Item Manager", a second script |
| Updates from | `main` (or the `helper` / `telegram` branch) | `item-manager` branch |
| Needs the other? | No | No: it runs alone, or next to any AutoFarm edition |

> **Your account, your call.** The West's rules may not allow scripts that act for you, and this one isn't approved by
> InnoGames. You use it at your own risk.

## Install (about a minute per character)

1. You need Tampermonkey, the same as for AutoFarm ([Installation](https://github.com/opsecfreak/tw-autofarm/wiki/Installation), steps 1 and 2).
2. Open the install link above and press **Install**. If you have AutoFarm, it stays as it is. Tampermonkey keeps
   them as two scripts.
3. Reload the game, in one tab. A green **Items** button appears at the top left, under AutoFarm's.

## First steps

1. **Teach it "town members only", once per character.** The game doesn't publish the number its market sends for
   "town members", so nothing is listed until the script knows it.
   - Items → Offload → **Teach it**.
   - In the game's market, sell any one cheap item and set who may buy it to **town members**.
   - The panel asks whether that listing was town members only. Press **Yes**.
2. **AutoFarm sells too?** The Offload tab says so. Press **Let the Item Manager do the selling**. This switches off
   three things in AutoFarm: spare gear, products on the market, and products to the store. You can switch them back on
   AutoFarm's Items tab.
   - Why: two scripts selling from one bag get in each other's way, and AutoFarm lists for everyone.
3. **Look over "Can go" within a day.** Press **Keep** on anything you want to hold on to. It's never offered again;
   undo it from the Kept list.

![The Offload tab](docs/img/item-manager-offload-town.png)

## How it decides

| Never offered | Can go |
|---|---|
| Anything an open quest asks for (to hand in or to wear) | Products nothing needs, above the 3 it keeps of each |
| Ingredients of every recipe of your profession, learned or not | Products above what your quests need |
| What you wear, and AutoFarm's normal clothes and presets | Extra copies of clothes you wear |
| Your best set for every job, both duel styles, construction, adventure and travel (from the game's own best-items calculator) | Extra copies of a piece one of those sets uses (one is kept) |
| Set pieces (for the set bonus), unless you change that | Pieces you levelled out of: no set of yours uses them, and what you wear in that slot is the same level or higher |
| Food, buffs, boxes, premium items, nuggets, bonds, tickets | Recipes for another profession |
| Anything above your level, and anything that can't be sold | |
| AutoFarm's stock list, kept items and the quest items it remembers | |
| **Everything, while the quest log or recipes couldn't be read** | |

**Is it smart enough to know?** For the common cases, yes:
- extra copies;
- old pieces your better ones replaced;
- stacks of products no quest or recipe wants.

It follows clear rules built from what the game tells it, and every line says why.

**What it can't know:**
- quests you haven't opened yet;
- what you collect for its own sake, or event items you're keeping;
- what town members would actually pay.

That's why it is careful:
- An item waits 24 hours on the list before it goes up.
- Set pieces, and unused clothes as new as what you wear, stay unless you tick those options.
- Nothing at all goes while the quest log can't be read.

## Selling

- **Where and when:** only at your home-town market, while you're in town. One item per check, 8 listings a day at most.
- **Price:** halfway between what the store pays you and what it charges, so a town member pays less than at the store
  and you get more than the store gives. Settings → Town price.
- **Listings** stay up 3 days. Money from sales and anything unsold is picked up when you're in town.
- **Unsold items** go up once more. If they come back again, they go to the store: the general store, tailor or
  gunsmith. Settings → "Not sold after this many listings" (0 = keep listing).
- **Refused items:** if the market won't take an item ("can't be sold"), it's kept from then on.

## Gear tab

![The Gear tab](docs/img/item-manager-gear.png)

- **For:** duel (melee or shooter, from your weapon), construction, travel (your fastest horse) or any job.
- The tab shows what you wear against the best you own. **Wear it** puts the changes on.
- Clothes a quest wants worn stay on.
- **While nothing is queued:** pick a set to wear whenever your queue is empty. A duel set, for example, defends you
  while you're idle. It's checked every 5 minutes.
  - It never changes clothes while TW AutoFarm runs, because AutoFarm dresses for every job and duel itself.

## Next to TW AutoFarm

- Its own button, panel, settings and storage. It never changes AutoFarm's settings, except with the one button
  above that hands the selling over.
- It reads AutoFarm's kept items, stock list, remembered quest items, normal clothes and presets, so it never offers
  what AutoFarm relies on.
- AutoFarm's **Market deals** only buy offers priced under what the store pays. The Item Manager's prices are above
  that, so AutoFarm (yours or a town member's) won't buy your town listings to resell them.

## Not checked in the real game yet

- **"Town members only":** the number comes from your own listing. Check in the market that your first automatic
  listing says town members.
- **Sold or not:** worked out from whether the items came back after the listing ran out.
- **Selling clothes and weapons to the tailor and gunsmith:** the same request AutoFarm uses, and that isn't confirmed
  live either.
- **Speed:** working out the best set for every job uses the game's calculator about 150 times an hour.

Problems: open an [issue](https://github.com/opsecfreak/tw-autofarm/issues) with the Item Manager's **Log** tab and a
screenshot of the Offload tab.

## For developers

`node test/item-manager.test.js` runs its tests against a fake game (Node 18+, nothing to install).
`test/item-manager-preview.html` shows the panel on a fake game page.
