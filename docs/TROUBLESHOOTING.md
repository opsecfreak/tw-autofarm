# Troubleshooting

| Problem | Fix |
|---|---|
| No **AutoFarm** button | 1. Tampermonkey icon: is **TW AutoFarm** listed and switched on? 2. Chrome/Edge: is **Allow User Scripts** on (see [Install, step 2](INSTALL.md#step-2-chrome-edge-and-brave-only-allow-user-scripts))? 3. Reload the game page. |
| "Another game tab is running AutoFarm: this tab waits" | Close the other game tab. This tab takes over within a minute. |
| The panel is off the screen | Zoom the browser out (Ctrl and −) until you see it, drag its title bar back, then zoom in again (Ctrl and 0). |
| It stopped doing anything | Look at the top line of the **Status** tab and the end of the **Log**. Most often it's out of energy and sleeping, or waiting for your own tasks. |
| It isn't banking | See [If it isn't banking](TOWN.md#if-it-isnt-banking). |
| It doesn't take new quests when it gets somewhere | Your quest log is probably full (30 of 30): the game refuses new quests then, and the log says so. Drop quests that can't be finished (Quests tab → **Drop**). |
| It builds the town instead of doing quests | Every open quest is waiting on something it can't do: the Quests tab says why for each. Since 2.5.1 building is the last thing it falls back to, after crafting and XP jobs. Pick unknown places once (Status tab), drop stuck quests, or get the missing items yourself. |
| "The game dropped X right after it was queued", several in a row | Update to 2.5.1: jobs that need their own clothes now go in right behind the running task. Older versions queued them in another task's clothes, and the game checks labor points at that moment. |
| "invalid session" in the log | You were logged out, or logged in somewhere else. Log in again in this tab. |
| Anything else | Send **Copy diagnostics** and **Copy log** (Log tab) to whoever gave you this script. Diagnostics don't contain your password. |

---

[← Documentation](README.md) · [Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)
