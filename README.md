# Free Adv Twitch Script

An independently maintained continuation of VAFT, published as a fork of the original GitHub repository. [Report a playback problem](https://github.com/FkManu/TwitchAdSolutions/issues)

**Current release · [68.5.136.2](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.2)**

VAFT can check several playlists in parallel, keep up to two recently verified alternatives ready and reload a frozen live player. When every compatible feed contains ads, playback can pause until live video returns. A 20-second recovery target is not guaranteed.

**Upgrading from 68.5.136.1?** Switch once to a link below. The old commit links always serve 68.5.136.1, and its userscript disabled updates. The new URLs follow the `main` branch. Choose one installation method and disable duplicate VAFT scripts or filters.

<a name="try-the-experimental-build"></a>

## Install with uBlock Origin

[Current uBlock Origin resource (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft-ublock-origin.js)

1. In the full uBlock Origin dashboard, open **My filters**, add this rule and apply changes.

   ```text
   twitch.tv##+js(twitch-videoad)
   ```

2. Under **Settings**, enable **I am an advanced user** and open the gear icon. Replace the previous VAFT URL in `userResourcesLocation`. Keep any unrelated URLs.

   ```text
   userResourcesLocation https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft-ublock-origin.js
   ```

3. Apply changes, disable and re-enable uBlock Origin, then reload Twitch. Keep this URL for future releases. The extension may cache resources, so check the version in the console if an update seems delayed.

## Install with Tampermonkey

[Install or update the userscript (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft.user.js)

Open the link with Tampermonkey installed, confirm the installation or update and reload Twitch. The existing script name still includes `preview` so Tampermonkey can recognize the installation. Keep update checks enabled to receive future versions from `main` on Tampermonkey’s schedule. You can also check for updates manually.

## Verify installation

Open the console on a Twitch live stream. Look for `[FkManu 68.5.136.2]` and `hookWorkerFetch (vaft)`. If you see `CONFLICT`, check for duplicate installations. When reporting playback problems, include the version, browser and relevant log lines. Remove private URLs and tokens.

## Roll back to 68.5.136.1

These original permalinks still serve the [previous stable release](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.1). For uBlock Origin, replace the VAFT resource URL with the pinned URL. For Tampermonkey, disable the current script before installing the previous version and check that only one copy runs.

- [68.5.136.1 · uBlock Origin permalink (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/f4c648e4a88cf94fc132bbebe422b807accf9985/vaft/vaft-ublock-origin.js)
- [68.5.136.1 · Tampermonkey permalink (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/f4c648e4a88cf94fc132bbebe422b807accf9985/vaft/vaft.user.js)

[Older 37.0.1 release](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v37.0.1) · [Test results and reproduction steps in Italian](vaft/PROVA-68.5.136.2.md)

## Credits and history

This release builds on [ryanbr’s VAFT 68.5.136](https://github.com/ryanbr/TwitchAdSolutions/commit/0fbb1a9593b662f32078b5178fc21b171a4ab974). The original [pixeltris/TwitchAdSolutions](https://github.com/pixeltris/TwitchAdSolutions) repository was archived on March 5, 2026. Original work by pixeltris and the TwitchAdSolutions contributors is distributed under the [MIT license](LICENSE).

`video-swap-new` and `strip` are retired and kept for historical reference.
