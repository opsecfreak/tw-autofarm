# Install

About two minutes, the same way as TW-Calc, The West Essentials and the other scripts of the community group
[The-West-Scripts](https://github.com/The-West-Scripts): a browser extension, Tampermonkey, runs one script file inside
your game page.

# Step 1: add Tampermonkey to your browser

| Browser | Get it from |
|---|---|
| Chrome / Brave / Opera | [Chrome Web Store](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) |
| Firefox | [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/tampermonkey/) |
| Microsoft Edge | [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/tampermonkey/iikmkjmpaadaobahmlepeloendndfphd) |
| Safari | [tampermonkey.net](https://www.tampermonkey.net/?browser=safari) |

![Step 1: press Add on Tampermonkey's store page](img/install-1-tampermonkey.png)

# Step 2: Chrome, Edge and Brave only: allow user scripts

Right-click the Tampermonkey icon → **Manage extension** → switch on **Allow User Scripts**. On older browsers it's
**Developer mode**, at the top right of the extensions page. Tampermonkey's own FAQ has
[real screenshots of this switch](https://www.tampermonkey.net/faq.php?q=Q209#Q209). Firefox and Safari skip this step.

![Step 2: right-click the Tampermonkey icon, Manage extension, switch on Allow User Scripts](img/install-2-allow.png)

# Step 3: install the script

**[➜ Install TW AutoFarm](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)**, then press **Install** on the page Tampermonkey shows.

![Step 3: press Install on Tampermonkey's install page](img/install-3-install.png)

# Step 4: start it

Open The West in **one tab only**, click the brown **AutoFarm** button at the top left, and press **Start**.

![Step 4: click the AutoFarm button, then press Start](img/start.png)

That's it. It picks a [profile](GETTING-STARTED.md#profiles-under-level-40-and-40-and-up) by your level, and works for the town you're
in (see [Your town](TOWN.md)).

| Didn't work? | Fix |
|---|---|
| The install link only shows text | Tampermonkey isn't on yet. Do step 1 (and step 2 on Chrome, Edge, Brave), then open the link again. |
| No **AutoFarm** button in the game | Step 2 is missing, or the game tab was open during the install: reload the game page. |
| "Another game tab is running AutoFarm" | Close the other game tab. |

**Updates** come by themselves, about once a day (Tampermonkey icon → **Check for userscript updates** to check now).
Your settings and history are kept. Staying on a version and uninstalling are on the wiki:
[Installation](https://github.com/opsecfreak/tw-autofarm/wiki/Installation).

---

[← Documentation](README.md) · [Wiki](https://github.com/opsecfreak/tw-autofarm/wiki) · [Install](https://raw.githubusercontent.com/opsecfreak/tw-autofarm/main/tw-autofarm.user.js)
