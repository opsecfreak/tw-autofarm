# TW Market Helper (add-on)

A separate Tampermonkey script for The West's market:
- **Selling:** it sorts your bag into what quests, crafting, your sets and upgrades still need and what can go. You
  tick what goes, and it sells it all in one go: on your home-town market or to the shop.
- **Auctions:** it watches the auctions you bid on. If someone outbids you in the last seconds, it bids again, never
  above your cap.
- **Buying and prices:** it buys listings under your price limit. It remembers what items really sell for.

**[➜ Install TW Market Helper](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/addons/tw-market-helper.user.js)** ·
[the script](../addons/tw-market-helper.user.js) · [all add-ons](../addons/README.md)

It works alone or next to TW AutoFarm (any edition). It shows up in Tampermonkey as its own script and never replaces
AutoFarm.

![The Sell tab](img/market/sell.png)

> **Read this first.** The game's rules may not allow scripts that act for you (art. 11.1), and this one isn't
> approved by InnoGames. You use it at your own risk.
>
> It spends and earns **in-game dollars only**:
> - Bids, listings and shop sales are dollars, and it never uses nuggets.
> - It never bids before you turn on live bidding, and never above your caps.
> - It never sells anything you didn't tick and confirm.

## Contents

1. [Install](#install)
2. [Set up once](#set-up-once)
3. [The Sell tab: sell what you don't need](#the-sell-tab-sell-what-you-dont-need)
4. [The Auctions tab: last-second bids up to your cap](#the-auctions-tab-last-second-bids-up-to-your-cap)
5. [Browse, Buy-now, Prices, News](#browse-buy-now-prices-news)
6. [What it never does](#what-it-never-does)
7. [Troubleshooting](#troubleshooting)
8. [How it works](#how-it-works)

## Install

1. Have **Tampermonkey**. On Chrome, Edge or Brave, switch on **Allow User Scripts** too. These are steps 1 and 2 of
   [Install](INSTALL.md).
2. Open **[the install link](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/addons/tw-market-helper.user.js)**
   and press **Install**.
3. Reload the game. A red **Market** button shows at the top left, under AutoFarm's button. Click it to open the
   panel.

![The Market button](img/market/btn.png)

Updates come by themselves from this repository, like AutoFarm's. Run the game in **one tab**: a second tab of the
same character waits.

## Set up once

Open **Market → Settings**.

![Money](img/market/settings-money.png)

| Setting | What to put |
|---|---|
| Pay bids from | **Bank account only** (the default), bank account else cash, or cash only |
| Total cap | The most all your leading bids together may hold. The game takes the money when you bid and pays it back if you're outbid. Until you set one, nothing is bid. |
| Buy-now purchases a day | What the Buy-now tab may spend in a day (0 = nothing) |

![Live bidding](img/market/settings-live.png)

Bidding starts in **practice**: the Log says what it *would* bid, and nothing is bid. When you're ready, press **Turn
on live bidding…**. It shows your caps and asks. The header then says **LIVE**, and the button **Market ●**.

## The Sell tab: sell what you don't need

### 1. It sorts your bag

Open **Sell**. In a few seconds it reads three things:
- your quest log;
- your profession's recipes;
- the game's best-items calculator (your best sets for every job, duels, construction and travel).

Then it lists what can go, each item with the reason.

| It offers | It never offers |
|---|---|
| Products no quest or recipe of yours needs (3 of each kept) | Anything a quest asks for |
| Recipes of another profession | Ingredients of your profession's recipes, learned or not |
| Recipes you already know | What you wear, and pieces of your best sets |
| A second copy of a set piece (one kept) | The copies kept to upgrade a piece (AutoFarm's count; 3 without AutoFarm) |
| Extra copies of what you wear or a set uses | The last 5 of each potion, food, buff or box |
| Clothes you've outgrown that no set of yours uses | Premium items, bonds, tickets, nuggets |
| Potions, food, buffs and boxes above 5 of each | Anything above your level |

Next to TW AutoFarm, it keeps what AutoFarm keeps: its kept items, its stock list, its quest items and its upgrade
copies.

### 2. Pick what goes: filters, search, tick

**Nothing is ticked until you tick it.** With a full bag that's 200 rows, so use the filters:

![Filters](img/market/sell-filters.png)

| Control | What it does |
|---|---|
| Filters | **All · Clothes · Weapons · Horses · Products · Recipes · Potions, food, boxes · Set pieces**, each with how many it has and how many are ticked. Guns say "gun" in the Kind column. |
| Search | A name or a reason: `pistol`, `set`, `another profession`. |
| Sort | By value, name, how many you have, or kind. |
| Start with | **all spare**, or **1 of each** (every row starts at quantity 1). |
| Button row | **Tick · Untick · Qty 1 · Qty all spare · Market · Shop · Suggested prices**, for the rows the filter shows. |
| Untick everything | Clears every tick, in all filters. |

Example: **Clothes → Tick → Qty 1**, then **Weapons → Tick**.

![Clothes ticked](img/market/sell-clothes.png)

Each row can be changed:
- untick it, or press **Keep** so it's never offered again (the Kept list at the bottom undoes that);
- change how many to sell, or the price;
- pick **Market** or **Shop**.

The panel is wide. Drag its bottom-right corner to make it wider or narrower: it keeps that width.

### 3. Prices

Press **Check market prices** once. It looks up each item on the market, then suggests the first of these it has:
1. what the item went for before;
2. $1 under the cheapest buy-now price seen;
3. halfway between what the shop pays and the shop's own price.

It never suggests less than what the shop pays + $1. **Where** says Shop when your price, less the market fee, would
be no more than what the shop pays.

The fee is the market window's own formula. It learns your market's level from your first listing; until then it
shows an estimate.

### 4. How to list

![How to list](img/market/sell-howto.png)

| Choice | What it means |
|---|---|
| Who may buy | **Everyone**, or **Town members only** |
| Days | 1 to 7 |
| Auction (ticked) | Bids start at the shop value + $10, which avoids "auction price not high enough". Your price is the buy-now price. |
| Auction (unticked) | Buy-now price only |

**Town members only, taught once.** The game doesn't publish the number it sends for "town members", so the helper
learns it from you:

![Teach it](img/market/sell-teach.png)

1. Pick **Town members only**, then press **Teach it**.
2. In the game's own market window, sell any one cheap item by hand, with who may buy set to **town members**.
3. The Sell tab asks whether that listing was for town members. Say yes. From then on it works.

### 5. Sell

Walk to your **home town** and press **Sell the N ticked now**:
- It sells everything ticked, whatever filter you're on.
- It shows the list and the totals and asks first.
- Then it lists the market rows one by one and sells the shop rows.

Days later, in your home town, **Pick up at the market** collects the money and anything that didn't sell. It only
picks up at the market of the town you're standing in, because picking up from elsewhere costs nuggets.

**If TW AutoFarm sells by itself too**, the Sell tab says so:

![Others sell too](img/market/sell-others.png)

**Let this panel do the selling** turns off AutoFarm's own selling of spare gear, products and recipes, and TW Item
Manager's automatic listing. You can turn each back on in its own panel. Two scripts selling from one bag get in each
other's way.

## The Auctions tab: last-second bids up to your cap

![Auctions](img/market/auctions.png)

1. Open **Auctions**. The auctions you bid on are there by themselves. Add others from **Browse** with **Watch**.
2. Type **your cap** in each auction you want defended: the most you'd pay. Leave **Snipe (last seconds)**.
3. Turn on live bidding (Settings).
4. Keep the game open when they end, in its own window. Firefox and Chrome slow down a hidden or minimized tab.

| When | What it does |
|---|---|
| More than 10 min left | Reads your bids and the game's watch list every minute |
| Last 10 min · 90 s · 13 s | Every 20 s · every 5 s · every second |
| Last 10 s, someone else leads | Bids the offer + $5 or + 2% (whichever is more), never above your cap. If outbid again, it bids again. |
| Cap reached | Stops. The status says "cap reached". |
| It ends | News: "Won … pick it up at the market in &lt;town&gt;", or "Lost … it went for $X" |

| How | Bids |
|---|---|
| Snipe (last seconds) | Only in the last 10 seconds, when someone else leads |
| Keep on top | As soon as you're outbid, any time |
| Buy now if within cap | At the buy-now price, when that's at most your cap |
| Watch only | Never |

A bid that would reach the buy-now price is made at the buy-now price (the item is yours at once). Won items wait at
the seller's town market: walk there to pick them up. It never picks up from a distance, because that costs nuggets.

> Sniping beats people who bid early. Someone with a higher limit who also bids in the last second can still win.
> Only the buy-now price is a sure win.

### If you play more than one character

![Your characters](img/market/settings-chars.png)

> **The West's terms allow one account per player per world (art. 5.4), and a second account of your own in the same
> world can get both banned.** Two accounts of one player bidding on the same auction is exactly what gets noticed.
> You use this at your own risk.

If you do, list your characters in **Settings → Your characters**, main one first, the same list on each of them.
Then:
- they never bid against each other: not when one of them leads, and never again once one of them bid on that
  auction;
- they never bid on what one of them sells (those rows say **yours: by hand**);
- the first one snipes from 10 seconds, the others from 6, so the first one's bid shows up before they look.

Put each auction's cap on one character only.

## Browse, Buy-now, Prices, News

![Browse](img/market/browse.png)

- **Browse** searches the market. Type `chest`, or leave the box empty for everything. Each offer shows:
  - the current offer and the buy-now price;
  - the seller, their town and the walking time;
  - the shop price, what the shop pays, and what the item went for before.

  **Watch** (with a cap) adds it to Auctions. **Buy** asks before it buys. Green marks a buy-now price under what the
  shop pays.
- **Buy-now** buys at the buy-now price. Add lines like "Holiday 2022 chest, at most $900 each". Every 2 minutes it
  searches and buys any listing within the limit, with live bidding on and within the daily buy-now cap. It skips
  what your own characters sell.

![Buy-now](img/market/buynow.png)

- **Prices** combines two sources:
  - shop values from the game's own item list (the same numbers the wiki shows);
  - every buy-now price, offer and sale the helper saw. The list grows with every search.

  Each browser keeps its own list: **Copy my price list** in one, **Add a pasted list** in another.
- **News** reads the game's **"You were outbid"** telegrams every minute and tells you:
  - what you bid;
  - the offer now, or that someone paid the buy-now price;
  - how much came back to your bank account and your cash.

  Wins, losses and sales show here too. It opens those telegrams, so they show as read.

![News](img/market/news.png)

## What it never does

- **Spend nuggets.** Bids, listings and shop sales are dollars. If nuggets ever go down right after a bid, live
  bidding turns off and it says so in red.
- **Pick anything up away from where you stand.** Picking up from another town's market costs nuggets.
- **Sell or list by itself.** Only what you ticked, after **Sell the N ticked now** and your yes, and only in your home
  town.
- **Bid without your OK.** Nothing until you turn on live bidding. Never above an auction's cap or the total cap.
- **Bid against your own characters**, or on what they sell (when you list them).
- **Run twice.** A second game tab of the same character waits.
- **Send your data anywhere.** Everything stays in your browser. The only requests go to the game, the same ones its
  own windows send.

## Troubleshooting

| You see | Do this |
|---|---|
| No Market button | Tampermonkey: is **TW Market Helper** listed and switched on? Reload the game tab. On Chrome: Allow User Scripts. |
| "Another game tab runs the Market Helper for this character" | Close the other game tab. This one takes over within 15 seconds. |
| "not enough money: … (bank only)" | Put money in the bank, or Settings → Pay bids from → Bank account, else cash. |
| "total cap: …" | Raise the total cap (Settings → Money). |
| "cap reached: …" | Someone bid more than your cap. Raise it if the item is worth it to you. |
| "no cap set" | Type a cap in the Auctions tab. Without one, nothing is bid. |
| "Town members only isn't known yet" | Teach it once (Sell tab), or pick Everyone. |
| "Sell the N ticked now" is grey | You're not in your home town, or nothing is ticked: pick a filter, then Tick. |
| An item you need is on the Sell list | Press **Keep**. If a whole kind is wrong, see Settings → Selling. |
| Anything else | The **Log** tab shows everything it did and why. Paste it into an [issue](https://github.com/opsecfreak/tw-autofarm/issues). |

## How it works

It runs inside the game page and uses the requests the game's own windows send:

| Window | Requests |
|---|---|
| Market | `building_market`: `search`, `fetch_bids` (your bids), `get_watchlist`, `to_watchlist`, `bid`, `putup` (a listing), `fetch_all` (pick up, home town only) |
| Shops | `building_tailor`, `building_gunsmith`, `building_general`: `sell` |
| Quests and crafting | `building_quest`: `get_open_quests`; `crafting` |
| Telegrams | `messages`: `get_messages`, `get_message` (it only reads) |

It also uses the game's item list for shop prices, and its best-items calculator for the sets it keeps. Settings,
watched auctions and the price list are saved in your browser's storage for the game site, per character and world.

**For developers:** `node test/market-helper.test.js` runs 28 tests against a fake game. `test/market-preview.html`
shows the panel on a fake game page. Add `?open=1&tab=sell` (or `watch`, `market`, `hunt`, `prices`, `news`,
`settings`) and `&me=Rider&chars=Rider,Helper`. The screenshots here come from that page.

---

[← Documentation](README.md) · [Add-ons](../addons/README.md) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/addons/tw-market-helper.user.js)
