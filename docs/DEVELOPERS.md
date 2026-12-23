# For developers

The logic is tested against a fake copy of the game. The tests need Node 18 or newer, with no packages to install:

```
node test/harness.test.js
```

`test/ui-preview.html` shows the panel on a fake game page, with nothing sent to The West. Serve the folder (for
example `python -m http.server`) and open `/test/ui-preview.html`. The screenshots in these docs come from that
page:

| Add to the URL | Does |
|---|---|
| `?open=1` | opens the panel |
| `&start=1` | presses Start |
| `&tab=duels` | shows a tab |
| `&sec=money` | opens a Settings section |

## The Market Helper add-on

```
node test/market-helper.test.js
```

28 tests against a fake game: the bag sorting, prices, mass selling, town-members-only, auctions, the outbid
telegrams. `test/market-preview.html` shows its panel on a fake game page: `?open=1&tab=sell` (or `watch`, `market`,
`hunt`, `prices`, `news`, `settings`), `&me=Rider&chars=Rider,Helper`. See [MARKET-HELPER.md](MARKET-HELPER.md).

# License

Free and open source under the [MIT License](../LICENSE): use it, change it and share it, keeping the copyright notice.

# Not built yet

- Moving skill points with the shaman. The Skills tab shows the plan, and you move the points in the game yourself.
- Town-only market listings in AutoFarm. The [Market Helper](MARKET-HELPER.md) add-on lists for town members only.
  It learns the value from one listing of yours.

---

[← Documentation](README.md) · [Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)
