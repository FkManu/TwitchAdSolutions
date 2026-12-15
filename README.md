<h1 align="center">Free Adv Twitch Script</h1>

<p align="center">
  <strong>VAFT for Twitch live streams</strong><br>
  Maintained by FkManu · <a href="https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.2">Release 68.5.136.2</a>
</p>

<p align="center">
  <a href="#install-with-ublock-origin"><strong>uBlock Origin</strong></a> ·
  <a href="#install-with-tampermonkey"><strong>Tampermonkey</strong></a> ·
  <a href="#verify-installation">Verify installation</a> ·
  <a href="#troubleshooting">Troubleshooting</a>
</p>

VAFT checks several Twitch playlists in parallel during ad breaks and keeps up to two verified alternatives ready. If every compatible feed contains ads, playback may pause until live video returns.

> [!IMPORTANT]
> **Use one method at a time.** Disable other Twitch ad scripts and duplicate VAFT filters before you start.

<a name="try-the-experimental-build"></a>

## Install with uBlock Origin

**Updating from 68.5.136.1?** Keep your filter and start at step 2. Switch once to the URL below to follow future releases.

1. In the full uBlock Origin dashboard, open **My filters**. Add this rule on its own line and click **Apply changes**.

   ```text
   twitch.tv##+js(twitch-videoad)
   ```

2. Under **Settings**, enable **I am an advanced user** and click the gear icon. In `userResourcesLocation`, replace `unset` or the old VAFT URL with the [resource URL](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft-ublock-origin.js) below. Keep other URLs separated by spaces.

   ```text
   https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft-ublock-origin.js
   ```

3. Apply the changes, disable and re-enable uBlock Origin, then reload Twitch.

## Install with Tampermonkey

**Updating from 68.5.136.1?** That version disabled update checks. Follow these steps once to turn them back on.

1. With Tampermonkey enabled, **[open the VAFT userscript](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/main/vaft/vaft.user.js)**.
2. Confirm **Install** or **Update**. The name still includes `preview` for compatibility.
3. Keep automatic update checks enabled and reload Twitch.

## Verify installation

On a Twitch live stream, open **Developer Tools → Console** and reload the tab. Look for both messages.

| Console text | What it confirms |
| --- | --- |
| `[FkManu 68.5.136.2]` | The current script loaded. |
| `hookWorkerFetch (vaft)` | VAFT is handling the player’s playlist requests. |

## Troubleshooting

<details>
<summary><strong>I still see the old version or a CONFLICT message</strong></summary>

- **Old version** — Check that the URL contains `/main/vaft/`. In uBlock Origin, disable and re-enable the extension. In Tampermonkey, reopen the userscript link and confirm the update.
- **CONFLICT** — Keep either the uBlock Origin rule or the Tampermonkey script enabled. Check for duplicate copies, then reload Twitch.

</details>

<details>
<summary><strong>The player pauses during an ad break</strong></summary>

`Ads blocked · waiting for live video` can last over 20 seconds if every feed has ads. If live video is available but the picture freezes, VAFT can reload the player automatically.

If playback stays frozen, [report a playback problem](https://github.com/FkManu/TwitchAdSolutions/issues). Include your browser, installation method, script version, video quality and relevant console lines. Remove private URLs, cookies and tokens.

</details>

<a name="roll-back-to-6851361"></a>

<details>
<summary><strong>Restore the previous stable release (68.5.136.1)</strong></summary>

These links are pinned to [68.5.136.1](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.1).

- **uBlock Origin** — Replace the VAFT URL in `userResourcesLocation` with the [pinned resource URL](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/f4c648e4a88cf94fc132bbebe422b807accf9985/vaft/vaft-ublock-origin.js). Apply changes, then disable and re-enable the extension.
- **Tampermonkey** — Disable the current script, install the [pinned userscript](https://raw.githubusercontent.com/FkManu/TwitchAdSolutions/f4c648e4a88cf94fc132bbebe422b807accf9985/vaft/vaft.user.js) and enable it.

Reload Twitch after switching.

</details>

## Credits and history

<a name="go-back-to-3701"></a>

**Why did the version jump from 37 to 68?** We switched to a newer VAFT codebase. Our four-part versions used the upstream number followed by our revision.

| Upstream VAFT | Releases in this fork |
| --- | --- |
| [pixeltris · 37.0.0](https://github.com/pixeltris/TwitchAdSolutions) | [37.0.1 · legacy](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v37.0.1) |
| [ryanbr · 68.5.136](https://github.com/ryanbr/TwitchAdSolutions/commit/0fbb1a9593b662f32078b5178fc21b171a4ab974) | [68.5.136.1](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.1) → [68.5.136.2](https://github.com/FkManu/TwitchAdSolutions/releases/tag/v68.5.136.2) |

Starting with **69.0.0**, this fork will use its own `major.minor.patch` version. Keep your existing `main` links. Upstream changes will be credited in the release notes.

Thanks to pixeltris, ryanbr and the TwitchAdSolutions contributors. Only `vaft` is maintained here.

[Technical notes and test results (Italian)](vaft/PROVA-68.5.136.2.md) · [MIT license](LICENSE)
