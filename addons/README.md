# Add-on scripts

Separate Tampermonkey scripts that work next to TW AutoFarm (any edition) or on their own. Each one shows up in
Tampermonkey as its own script, with its own button in the game. Installing one never replaces AutoFarm, and none of
them needs AutoFarm.

| Add-on | What it does | Button | Install | Guide |
|---|---|---|---|---|
| **TW Market Helper** | Sorts your bag into what you still need and what can go, and sells what you tick in one go (market or shop). Watches your auctions and bids again in the last seconds up to your cap. Buys under your buy-now limits. Remembers prices and reads your outbid telegrams. | red **Market** | [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/addons/tw-market-helper.user.js) | [MARKET-HELPER.md](../docs/MARKET-HELPER.md) |
| **TW Item Manager** | Sorts your bag, lists spare items for town members by itself, and puts on the best gear you own. | green **Items** | [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/item-manager/tw-item-manager.user.js) | [ITEM-MANAGER.md](https://github.com/opsecfreak/tw-autofarm/blob/item-manager/ITEM-MANAGER.md) (branch `item-manager`) |

![The Market Helper's Sell tab](../docs/img/market/sell.png)

## Which one?

- **To sell:** the **Market Helper**. You pick what goes, with filters for clothes, weapons, potions and so on, and
  sell it in one go. It also handles auctions and buying.
- **For gear:** the **Item Manager** puts on your best set for a job, duels or travel. Its own selling (by itself,
  for town members) overlaps with the Market Helper's.
- **Both:** the Market Helper's Sell tab has a button that turns the Item Manager's automatic listing off, so only
  one of them sells.

> The game's rules may not allow scripts that act for you, and these aren't approved by InnoGames. You use them at
> your own risk. They spend and earn in-game dollars only and never use nuggets.

---

[← Repository](../README.md) · [Documentation](../docs/README.md)
