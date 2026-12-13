# Free Adv Twitch Script

An independently maintained continuation of VAFT, published as a fork of the original GitHub repository. [Report a playback problem](https://github.com/FkManu/TwitchAdSolutions/issues)

**Stable release · [68.5.136.1](https://github.com/FkManu/TwitchAdSolutions/releases/latest)**

VAFT tries another stream when a backup playlist has incompatible segment numbers. After a player reload, it catches up gradually for moderate delays. Playback can still pause when no compatible live feed is available.

**Choose one installation method.** Disable any other Twitch ad blocker or older VAFT installation first. If you already installed 68.5.136.1, you have the stable build. The scripts are unchanged.

<a name="try-the-experimental-build"></a>

## Install with uBlock Origin

[68.5.136.1 · uBlock Origin permalink (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/f4c648e4a88cf94fc132bbebe422b807accf9985/vaft/vaft-ublock-origin.js)

1. In the uBlock Origin dashboard, open **My filters**, add this rule, and apply changes.

   ```text
   twitch.tv##+js(twitch-videoad)
   ```

2. Under **Settings**, enable **I am an advanced user** and open the gear icon. Set `userResourcesLocation` to the Raw URL below. If you used a previous VAFT URL, including the local test server, replace that URL and keep any unrelated resource URLs.

   ```text
   userResourcesLocation https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/f4c648e4a88cf94fc132bbebe422b807accf9985/vaft/vaft-ublock-origin.js
   ```

3. Apply changes, disable and re-enable uBlock Origin, then reload Twitch.

## Install with Tampermonkey

[68.5.136.1 · Tampermonkey permalink (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/f4c648e4a88cf94fc132bbebe422b807accf9985/vaft/vaft.user.js)

Open the link with Tampermonkey installed, confirm installation and reload Twitch. The script still has `preview` in its name because the tested build was promoted unchanged. Automatic updates are disabled.

## Go back to 37.0.1

If the new version causes playback issues, you can restore the previous stable release. It reloads the player at the end of an ad. [37.0.1 release notes](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v37.0.1)

- **uBlock Origin**. Replace the VAFT URL in `userResourcesLocation` with the link below. Apply the change, disable and re-enable uBlock Origin, then reload Twitch. [37.0.1 uBlock Origin script (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/7f712b22f30ff40c39ede05a3eed263a09e8032d/vaft/vaft-ublock-origin.js)
- **Tampermonkey**. Disable 68.5.136.1 first. Open the link below, confirm installation and reload Twitch. [37.0.1 Tampermonkey userscript (Raw)](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/7f712b22f30ff40c39ede05a3eed263a09e8032d/vaft/vaft.user.js)

## Verify installation

Open the console on a Twitch live stream. Look for `[FkManu 68.5.136.1]` and `hookWorkerFetch (vaft)`. If you see `CONFLICT`, check for duplicate installations. When reporting playback problems, include the version, browser and relevant log lines. Remove private URLs and tokens.

The Raw links are pinned to a commit. To update or roll back, switch to the link for the version you want. Contributors can find test and release instructions in the [maintenance notes](vaft/MANUTENZIONE.md).

## Credits and history

This release builds on [ryanbr’s VAFT 68.5.136](https://github.com/ryanbr/TwitchAdSolutions/commit/0fbb1a9593b662f32078b5178fc21b171a4ab974). The original [pixeltris/TwitchAdSolutions](https://github.com/pixeltris/TwitchAdSolutions) repository was archived on March 5, 2026. Original work by pixeltris and the TwitchAdSolutions contributors is distributed under the [MIT license](LICENSE).

`video-swap-new` and `strip` are retired and kept for historical reference.
