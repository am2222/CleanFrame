# CleanFrame

A quieter home screen for Samsung The Frame. Your apps, a photograph and the time, with an interface made for the TV remote.

![CleanFrame browser preview using the bundled Manrope font](docs/images/cleanframe-dock.jpg)

> **This is a personal fork of [nthnclrk/CleanFrame](https://github.com/nthnclrk/CleanFrame).** All credit for the original launcher goes to the upstream author. This copy is adapted for a **Samsung AU8000** (not a Frame TV) and adds an **Apple Aerial video background**, an **idle screensaver**, a **self-updating build** served from GitHub Pages, a new app icon, and uses CleanFrame as the TV's native Home. See [What's different in this fork](#whats-different-in-this-fork). Where the sections below say "I" or "my", that is the original author's writing unless noted; the upstream repo tracks their hardware (a Frame LS03D), not this one.

The original author built CleanFrame for one TV — a Samsung The Frame running Tizen — and shared the code and setup notes as a starting point for others to build on.

## What's different in this fork

- **Apple Aerial video background.** A new "Aerial video" background plays Apple's Aerial clips behind the Home UI, using the playback logic from [jeancarlos/aerial-tizen](https://github.com/jeancarlos/aerial-tizen) (MIT) via Samsung AVPlay. A still poster is shown first so there's something on screen while the 4K stream buffers. Each clip's location caption fades in.
- **Ambient photos background.** An "Ambient photos" background rotates across a large pool of photos — filterable by **Library** (Scenery, from [dconnolly/chromecast-backgrounds](https://github.com/dconnolly/chromecast-backgrounds); or Space, from NASA) — hotlinked the same way the Aerial clips stream. Text stays readable on any photo through a fixed readability wash, and it rotates on the same interval as the wallpapers. See [Asset sources](docs/asset-sources.md#ambient-photos).
- **Idle screensaver.** After a few minutes of no input, the image background gives way to the Aerial videos; any key or click wakes it.
- **Self-updating build.** The installed widget is a thin shell that loads the UI from a public GitHub Pages copy, so pushing to this repo updates the TV app with no reinstall. See [Self-updating](#self-updating-github-pages).
- **Native Home on the AU8000.** The physical Home button opens CleanFrame instead of Samsung Home. This edits guarded TV system settings over the SDK connection; **restore tooling and a step-by-step guide are kept locally** under `.local/native-home/au8000/` (git-ignored, since it holds device data). Always restore before uninstalling.
- **New app icon** and assorted fixes (visible focus over video, clip captions, screensaver timer).

This fork was exercised on a **Samsung UN43AU8000FXZC, Tizen 6.5, 32-bit ARM** — a non-Frame model, so there is no real Art Mode; the former "Art Mode" button is now the screensaver.

## Self-updating (GitHub Pages)

`app/boot.js` + `app/manifest.js` load the UI (`main.js`, `style.css`, the Aerial/wallpaper catalogs) from one of two places:

- **Bundled** inside the widget — used on first launch and whenever offline, so cold start is fast and never waits on the network.
- **Remote** at `https://am2222.github.io/CleanFrame/` — once `boot.js` has confirmed it's reachable (it checks `version.json` in the background), it switches to the Pages copy on the *next* launch. If the remote copy ever fails to start, it falls back to the bundled copy.

`.github/workflows/pages.yml` publishes `app/` to Pages on every push to `main` (stamping the version from the commit SHA). You only need to rebuild and reinstall the `.wgt` when the shell itself changes (privileges, `boot.js`, `index.html`); routine UI changes reach the TV automatically.

`.github/workflows/release.yml` attaches an unsigned public-font `.wgt` to each `vX.Y.Z` tag for reference — installing still needs a locally-signed widget.

## Install with Apps2Samsung (easiest)

CleanFrame is published as a signed [Apps2Samsung](https://apps2samsung.com) **independent repository**, so you can install and auto-update it from your phone without building or signing anything yourself.

1. Install **Apps2Samsung** on your phone and pair it with your TV (its own guide covers the TV's Developer Mode).
2. In Apps2Samsung, open **Settings → Installing → Your sources** and add this source URL:
   ```
   https://am2222.github.io/CleanFrame/repository.json.signed
   ```
3. When prompted, **approve the key fingerprint**:
   ```
   63b94e126c1f7cf730803364ccf1e208d7fe36afff173c74342cf5b9e2b62108
   ```
4. Open **CleanFrame** in that source and **install**. Apps2Samsung shows the real version, icon and screenshot, signs the widget with your own certificate, and pushes it to the TV.
5. For updates, reopen the source — Apps2Samsung offers the new version whenever one is released. (CleanFrame also updates its own UI in place via GitHub Pages, so most changes arrive without reinstalling.)

> A valid signature means "published by this repository's key", not that Apps2Samsung reviewed the app. Adding the bare GitHub repo URL instead also works, but it only shows the file's upload date, not the version. The manifest is built and re-signed by `pages.yml` (via `scripts/make-repository.py`), daily and on each release; the private key lives only in the `CLEANFRAME_REPO_KEY` Actions secret.

To build and sign the widget yourself instead, see [Put it on a TV](#put-it-on-a-tv).

**Use it at your own risk.** The web launcher targets Tizen 5.0 and later for installation, with [owner reports](docs/compatibility.md) across several models. That minimum is not a promise that every device flow is verified. The TV setup scripts and native Home helpers still reflect specific computers and firmware, so adapt them and test on your own hardware.

I highly recommend forking it and building on top of it, ideally with a coding agent that can help you understand and adapt the setup. Start with the browser preview, make the interface your own, then work through TV installation when you're ready. Native Home/startup changes need particular care; the setup guide covers the risks and recovery steps.

## Try the interface

You need Node.js 22.13+ (22 LTS), or 24+, and Python 3.10+ to run the browser preview.

```sh
git clone https://github.com/am2222/CleanFrame.git
cd CleanFrame
npm ci
npm run dev:public
```

Open [localhost:4795/home/](http://localhost:4795/home/). Use the arrow keys, Enter and Escape, or click the controls. App launches and Samsung screens require a TV; the preview reports that limitation when you select them.

The public preview uses the included Manrope, Geist and Newsreader fonts.

## What you can change

- Choose a List or Dock layout, with icons, names or both.
- Use a photograph, light or dark background, with a simple 12-hour clock.
- Adjust typography, focus and glass materials through the same Settings interface.
- Choose and reorder Home apps; discover installed apps on the TV.
- Select from fifteen wallpapers and save your preferences locally.
- Open Settings → Samsung → Inputs to choose a discovered HDMI source.

The glass and blur are rendered ahead of time. The TV loads the finished images and uses transforms and opacity for focus feedback.

## Use a coding agent

Open this repo in a local coding agent and give it a bounded change:

```text
Read AGENTS.md, docs/development.md and docs/interaction-behaviour.md.
Help me adapt CleanFrame. Start with the public-font browser preview.
My first change is: <describe one change>.
Preserve remote navigation, saved preferences and the ES5 runtime.
Run the source checks and relevant browser checks. Show the result.
This task is browser-only: do not connect to a TV, sign or install a
package, or change Home/startup settings.
```

See [working with an agent](docs/for-agents.md) for the TV setup prompt and the distinction between UI work, app installation and native Home changes. An agent needs local computer access for TV work; a hosted chat cannot reach your TV merely by reading this repo.

## Put it on a TV

Use the staged [Samsung The Frame setup guide](docs/agent-tv-setup-guide.md) to understand the process used on my TV and adapt it to yours. It covers the remote's Developer Mode sequence, official Samsung tools, your own certificates and app identity, installation, visible checks and recovery.

The [latest release](https://github.com/am2222/CleanFrame/releases/latest) includes an unsigned, public-font widget for inspection and adaptation. For your installation, build from source using your own identity in `.local/signing.json` and sign with your own certificates. The download is not a ready-to-install signed package.

Signing supports an ignored `.local/signing.json` based on `signing.example.json`: select your SDK, existing certificate profile and your own SDK-generated app identity. See [local signing setup](docs/development.md#local-tv-tools-and-signing). The TV installation commands and native Home helper still contain reference-machine assumptions. Your agent must check the installed-app IDs and each device stage with you. Installing the app and assigning the remote Home button are separate steps.

| Area | Evidence and limits |
| --- | --- |
| Reference hardware | Samsung QA55LS03DAWXXY / LS03D, firmware 2130.0, Tizen 9.0, 32-bit ARM |
| App installation | Signed installation and launch commands succeeded through 0.6.1. Latest rendering and remote feel still need physical observation. |
| App launch and Home | Netflix/YouTube launch and physical Home from Netflix were confirmed on the reference setup. |
| Still open | Normal power-on after streaming/Art Mode, corrected Smart Hub escape and native Art Mode destinations need definite physical checks. |
| Other TVs | Web installation target: Tizen 5.0+. See the attributed [device reports](docs/compatibility.md) for tested flows and omissions. Android TV, Google TV, LG webOS and Roku need separate implementations. |

The optional [2020 LS03T profile](scripts/native-home/frame-2020/README.md) supplies experimental owner-configured native source. It leaves the reference helper unchanged and is not an unattended installer.

The detailed [device record](docs/tv-status.md) separates observed results from SDK responses. Native Home/startup uses undocumented, guarded helpers; it is optional and can fail after firmware changes. Keep a recovery baseline before attempting that work. The app can be opened manually without it.

## Develop and check

```sh
npm run check
npm run check:tools
npx playwright install chromium
CLEANFRAME_PUBLIC_FONTS=1 npm run check:browser
npm run check:public
npm run export:public
```

`npm run check`, including its `check:device` command, runs only source checks and synthetic device-adapter tests. It never connects to a TV. The browser checks use isolated Chromium profiles and a loopback preview. They never contact a TV. The public export creates `dist/CleanFrame-public-unsigned.wgt`, with public fonts and notices. It needs your own identity and signing before installation. It does not certify asset redistribution rights or device compatibility.

| Location | Purpose |
| --- | --- |
| `app/` | Current packaged UI and runtime assets |
| `scripts/` | Preview, validation, asset generation and reference TV tools |
| [Development](docs/development.md) / [testing](docs/testing.md) | Runtime map, preferences, checks and device boundaries |
| [Assets](docs/assets.md) / [third-party notices](THIRD_PARTY_NOTICES.md) | Rendering recipes, font separation and asset provenance |
| [Asset sources](docs/asset-sources.md) | Photo credits and verification of the bundled third-party assets |
| `.local/`, `dist/` | Ignored private setup, recovery data, generated files and packages |

## Contribute

Fork it, experiment and build something that suits your TV. If you find a useful fix or improve the setup instructions, contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before a larger change. Reports should include model, firmware and the observed result, with private identifiers removed.

## Licence and credits

This is a fork of [nthnclrk/CleanFrame](https://github.com/nthnclrk/CleanFrame) — all credit for the original launcher goes to its author, and the original MIT licence applies. The Aerial video background adapts playback code from [jeancarlos/aerial-tizen](https://github.com/jeancarlos/aerial-tizen) (MIT); the Aerial clips are Apple's and stream from Apple's servers. Neither project is affiliated with this fork.

CleanFrame's original code and documentation use the [MIT licence](LICENSE). Fonts, photographs and logos retain their own terms; read [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Paid Pangram binaries are excluded from Git and public exports. A local package may include them, so keep personal builds separate from public downloads.

The [release review](docs/public-release.md) records the publication checks. Third-party assets retain the terms listed in their notices. CleanFrame is an independent project with no Samsung or streaming-service affiliation.

[TV Detox](https://github.com/Ansub/tv-detox) is a useful example of making an agent-assisted TV project approachable. Its Android setup is a different implementation; the prompts and instructions here are written for CleanFrame and Tizen.
