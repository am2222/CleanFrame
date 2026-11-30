# CleanFrame

A quieter home screen for Samsung Tizen TVs: your apps, a photo or video, and the time — built for the remote.

![CleanFrame preview](docs/images/cleanframe-dock.jpg)

> Personal fork of [nthnclrk/CleanFrame](https://github.com/nthnclrk/CleanFrame) (all credit to the original author), adapted for a **Samsung AU8000** (not a Frame TV) and used as the TV's native Home. Tested on a **UN43AU8000FXZC, Tizen 6.5**. Where the text says "I"/"my", that's the original author unless noted.

## What's different in this fork

- **Aerial video background** — Apple's Aerial clips behind the Home UI, via [aerial-tizen](https://github.com/jeancarlos/aerial-tizen) (MIT).
- **Ambient photos background** — rotates a large photo pool, filterable by Library: **Scenery** ([chromecast-backgrounds](https://github.com/dconnolly/chromecast-backgrounds)) and **Space** (NASA), with a readability wash. See [asset sources](docs/asset-sources.md#ambient-photos).
- **Idle screensaver** — after a few idle minutes the background gives way to the Aerial videos; any key wakes it.
- **Self-updating** — the installed widget is a thin shell that loads its UI from GitHub Pages, so most changes reach the TV with no reinstall.
- **Native Home on the AU8000** — the Home button opens CleanFrame. This edits guarded TV settings; restore tooling is kept locally under `.local/native-home/au8000/`. Restore before uninstalling.
- New app icon and assorted fixes.

## Install with Apps2Samsung (easiest)

CleanFrame is published as a signed [Apps2Samsung](https://apps2samsung.com) independent repository — install and auto-update from your phone, no building required.

1. Install **Apps2Samsung** and pair it with your TV.
2. **Settings → Installing → Your sources**, and add this URL:
   ```
   https://am2222.github.io/CleanFrame/repository.json.signed
   ```
3. Approve the key fingerprint:
   ```
   63b94e126c1f7cf730803364ccf1e208d7fe36afff173c74342cf5b9e2b62108
   ```
4. Open **CleanFrame** and install. It shows the real version, icon and screenshot, signs the widget with your own certificate, and offers updates.

Prefer to build and sign yourself? See [Put it on a TV](#put-it-on-a-tv).

## Try it in a browser

Needs Node 22.13+ (or 24+) and Python 3.10+.

```sh
git clone https://github.com/am2222/CleanFrame.git
cd CleanFrame && npm ci && npm run dev:public
```

Open [localhost:4795/home/](http://localhost:4795/home/) — arrow keys, Enter, Escape, or click. App launches and Samsung screens need a real TV.

## Customise

List or Dock layout; photo / aerial video / ambient / light / dark backgrounds; typography, focus and glass; reorder Home apps; pick HDMI inputs — all from Settings, saved locally. Glass and blur are pre-rendered, so the TV just loads finished images.

To adapt it with a coding agent, point it at `AGENTS.md`, `docs/development.md` and `docs/interaction-behaviour.md`, and keep changes browser-only until you're ready for TV work. See [working with an agent](docs/for-agents.md).

## Put it on a TV

Follow the [setup guide](docs/agent-tv-setup-guide.md): Developer Mode, Samsung tools, your own certificates and app identity, install, checks and recovery. The [latest release](https://github.com/am2222/CleanFrame/releases/latest) has an **unsigned** public-font widget for inspection — build and sign with your own identity (`.local/signing.json`; see [signing](docs/development.md#local-tv-tools-and-signing)) before installing. Native Home/startup uses undocumented, guarded helpers; it's optional and can break after firmware updates, so keep a recovery baseline. Tested flows and open items are in [compatibility](docs/compatibility.md) and [tv-status](docs/tv-status.md).

**Use it at your own risk.** Targets Tizen 5.0+; the scripts reflect specific hardware and firmware, so adapt and test on your own.

## Develop and check

```sh
npm run check          # source + synthetic device checks; never touches a TV
npx playwright install chromium
CLEANFRAME_PUBLIC_FONTS=1 npm run check:browser
```

`app/` is the runtime UI, `scripts/` the preview/validation/TV tools; `.local/` and `dist/` are git-ignored. More in [development](docs/development.md), [testing](docs/testing.md) and [assets](docs/assets.md).

## Licence and credits

Fork of [nthnclrk/CleanFrame](https://github.com/nthnclrk/CleanFrame) under [MIT](LICENSE) — all credit to the original author. Aerial playback adapts [aerial-tizen](https://github.com/jeancarlos/aerial-tizen) (MIT); the clips are Apple's. Fonts, photos and logos keep their own terms — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [asset sources](docs/asset-sources.md). Paid Pangram fonts are excluded from Git and public exports. Independent project, no Samsung or streaming-service affiliation. Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
