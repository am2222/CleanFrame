# Media line, Jellyfin/Seerr and Ambient sources Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make CleanFrame faster on the TV, then use the owner's own Jellyfin and Seerr servers for a minimal "what to watch" line, a personal Ambient source, requests, plus a keyless art Ambient library, dim mode and a clock screensaver.

**Architecture:** One new ES5 module, `app/media.js` (`window.CleanFrameMedia`), owns all Jellyfin and Seerr traffic, sign-in state and caching; `main.js` only asks it for data and renders. Art is prepared offline like the existing Ambient catalogue (`scripts/fetch-art.py` → `catalog.js`), so the TV does no pixel analysis. Playback stays in the Moonfin app: CleanFrame only launches it.

**Tech Stack:** ES5 for `app/`, CSS for Chromium 85 (Tizen 6.5), Node `node:test` + `vm` for unit tests (pattern of `scripts/test-device.mjs`), Playwright browser checks (`scripts/check-browser.mjs`), Python 3 + Pillow for offline catalogue scripts. APIs: Jellyfin 10.x/12.x REST, Seerr 3.x REST (`/api/v1`).

**Spec:** the feature ranking agreed in conversation on 2026-11-30 (items 1–7; item 8, CleanFrame's own player, dropped because Moonfin is the player).

## Global Constraints

- `app/` code is ES5, no flex `gap` (`scripts/check.py` enforces), runs on Tizen 5.0+ (`required_version="5.0"`), tested on Tizen 6.5 / Chromium 85.
- No live blur or pixel analysis on the TV animation path (AGENTS.md). Accent colours come from offline scripts or Jellyfin BlurHash DC values, never from canvas reads.
- Nothing plays video in CleanFrame. OK on a title launches Moonfin (deep link if Task 0 finds one, else plain launch).
- Every network feature fails quietly: on error the line/source/button is simply absent and Home behaves as today.
- No secrets and no LAN addresses in the repository. Server URLs and tokens live only in the TV's `localStorage` (`cf.media.v1`).
- Network work waits for focus to rest 300 ms; nothing is fetched while `document.hidden`.
- New `main.js`/`media.js` files must be added to `app/manifest.js` (`js` list, before `main.js`) and to `scripts/make-manifest.py` if it lists files, so the Pages copy loads them.
- Each task ships on its own branch from `origin/main` with `--no-track`, passes `npm run check` and `CLEANFRAME_PUBLIC_FONTS=1 npm run check:browser`, and is handed to the owner to commit. PR titles follow Conventional Commits.
- Settings labels fit their cells at 1920 px (check screenshots); short names: "Media", "Jellyfin", "Seerr", "Library", "Art", "Dim".

## Review Focus

1. Server unreachable at launch (TV on, media server asleep or Wi-Fi down): Home must render immediately with no line and no spinner; retry next focus after 60 s, not in a loop.
2. Token revoked or expired (Jellyfin 401, Seerr 401/403): mark that service "Signed out" in Settings once, stop calling it, never show an error toast on Home.
3. Long or unusual titles (60+ chars, accents, CJK, emoji): one line, ellipsis, no layout shift of the dock.
4. Empty results (no resume items, empty library, no backdrops, Seerr trending empty): fall through to the next source; Ambient "Library" hidden when it has fewer than 5 images.
5. Day boundary and wrong TV clock: the per-day cache key uses local date; a cache from "tomorrow" (clock moved back) is treated as stale, not trusted forever.

---

### Task 0: Spike on the TV — network access and Moonfin launch

**Files:**
- Create: `docs/media-spike.md` (findings only, no code merged)

**Interfaces:**
- Produces: decisions used by Tasks 2, 3, 6: `SEERR_AUTH` = `apikey` | `cookie` | `proxy`; `MOONFIN_ID` (Tizen app id); `MOONFIN_DEEPLINK` = appcontrol data key or `none`.

- [ ] **Step 1:** With a throwaway build (`npm run tv:install` of a branch adding a hidden QA action), from the TV widget run: `fetch(jellyfin + '/System/Info/Public')`; `fetch(seerr + '/api/v1/status')`; `fetch(seerr + '/api/v1/discover/trending', {headers: {'X-Api-Key': key}})`; `fetch(seerr + '/api/v1/auth/me', {credentials: 'include'})` after a Quick Connect sign-in. Record status or error for each.
- [ ] **Step 2:** `tizen.application.getAppsInfo` → find Moonfin's id; try `launchAppControl` with `{operation: 'http://tizen.org/appcontrol/operation/view', data: [{key: 'PAYLOAD', value: itemId}]}` and with a `uri` of `jellyfin://items/<id>`; record what Moonfin does.
- [ ] **Step 3:** Write `docs/media-spike.md` with the three decisions. If Seerr calls with a header fail on the TV, `SEERR_AUTH = proxy`: the owner adds a CORS rule for Seerr on their reverse proxy (outside this repo); the plan otherwise unchanged.

### Task 1: Frame-rate overlay and measured fixes

**Files:**
- Modify: `app/main.js` (QA overlay, dock edge tracking), `app/style.css` (overlay), `app/index.html` (no change: overlay element created from JS, see Ambient blur fix)
- Modify: `docs/tv-status.md` (measurement table)
- Test: `scripts/check-browser.mjs` (new section "Frame-rate overlay")

**Interfaces:**
- Produces: `QA.fps(on: boolean)`; overlay toggled by pressing the remote's **0** key five times on Settings (no visible setting).

- [ ] **Step 1: Failing browser check** "Frame-rate overlay": press `0` five times on Settings → `#fpsOverlay` visible with text matching `/^\d+ fps · lowest \d+ \(10 s\)$/` within 2.5 s; five more presses hide it; `QA.fps` exists.
- [ ] **Step 2:** Run `CHECK_SECTION=frame CLEANFRAME_PUBLIC_FONTS=1 npm run check:browser` → FAIL (no element).
- [ ] **Step 3:** Implement the overlay (rAF counter, 1 s windows, keeps last 10, created by JS, top-left, `pointer-events:none`, no effect on layout).
- [ ] **Step 4:** Replace `trackDockEdges` (rAF loop calling `getBoundingClientRect` on every tile for 220 ms) with a pure computation from `left = i * g.pitch - off` and the mark's known width (`DOCK_MODES`), run once per render. Keep `syncDockEdges`'s class output identical: add a browser check that scrolling a 12-app broad dock left and right gives the same `is-outside-icon` tiles as before (capture the old set first, on `main`).
- [ ] **Step 5:** Run checks → PASS. `npm run check:performance` key p95 not worse than on `main`.
- [ ] **Step 6:** On the TV (needs the owner's go-ahead for device access): record fps (median, lowest) for Home idle, dock sweep, Settings open/close, for backgrounds Dark, Photo, Ambient, Aerial video, into `docs/tv-status.md`. Any case under 50 fps gets one follow-up fix in this task (candidates, in order: drop `mask-image` fades on the shelf during movement; release the outgoing wallpaper `img` after its fade; prefetch-only the next rotation image), re-measured.
- [ ] **Step 7:** Hand over for commit: `perf(home): add a frame-rate overlay and compute dock edges without layout reads`.

### Task 2: Jellyfin and Seerr sign-in (`app/media.js`)

**Files:**
- Create: `app/media.js`, `scripts/test-media.mjs`
- Modify: `app/manifest.js`, `package.json` (`check:device` also runs `scripts/test-media.mjs`), `app/main.js` (Settings group "Media"), `app/style.css`

**Interfaces:**
- Consumes: Task 0 `SEERR_AUTH`.
- Produces (`window.CleanFrameMedia`):
  - `state() -> {jellyfin: 'off'|'signed-in'|'signed-out', seerr: same, jfUser: string}`
  - `setServer(kind: 'jellyfin'|'seerr', url: string, done(err))` — normalises (adds `http://`, strips trailing `/`), verifies `/System/Info/Public` or `/api/v1/status`.
  - `quickConnect(onCode(code: string), done(err))` — Jellyfin `/QuickConnect/Initiate` → poll `/QuickConnect/Connect?secret=` every 2 s up to 5 min → `/Users/AuthenticateWithQuickConnect`; stores `AccessToken`, `User.Id`. Then signs Seerr in with the same Quick Connect flow (`/api/v1/auth/jellyfin/quickconnect/initiate|check|authenticate`) when `SEERR_AUTH = cookie`, or asks for the Seerr API key text when `apikey`.
  - `jf(path: string, done(err, json))`, `seerr(path: string, done(err, json))` — authenticated GETs; on 401/403 set that service `signed-out` and stop.
  - `image(itemId: string, type: 'Backdrop'|'Primary', width: number) -> url`
  - `signOut(kind)`.
  - Storage key `cf.media.v1`: `{jf: {url, token, userId, deviceId}, seerr: {url, key?}}`. Jellyfin auth header: `MediaBrowser Client="CleanFrame", Device="Samsung TV", DeviceId="<deviceId>", Version="<manifest name>", Token="<token>"`.

- [ ] **Step 1: Failing unit tests** in `scripts/test-media.mjs` (vm + fake `fetch`, fake timers, as in `test-device.mjs`): `setServer` normalises `192.168.1.5:8096/` → `http://192.168.1.5:8096`; Quick Connect calls Initiate, reports code `"123456"`, polls until `Authenticated: true`, stores token; a 401 from `jf()` makes `state().jellyfin === 'signed-out'` and the next `jf()` call makes no request; unreachable server → `setServer` error, nothing stored.
- [ ] **Step 2:** `node --test scripts/test-media.mjs` → FAIL.
- [ ] **Step 3:** Implement `app/media.js` to the interface above.
- [ ] **Step 4:** Settings overview gains row `{id: 'media', label: 'Media', value: 'Off' | 'Jellyfin and Seerr' | 'Jellyfin'}`; its detail page: "Jellyfin server" (text field, TV keyboard), "Sign in" (shows the 6-digit Quick Connect code, large), "Seerr server", status lines, "Sign out". Browser check: full flow against a mocked server via Playwright `route`.
- [ ] **Step 5:** All checks PASS; screenshot the Media page; hand over: `feat(media): sign in to Jellyfin and Seerr with Quick Connect`.

### Task 3: Minimal media line above the dock

**Files:**
- Modify: `app/media.js` (`peek`), `app/main.js` (render), `app/style.css`
- Test: `scripts/test-media.mjs`, `scripts/check-browser.mjs` ("Media line")

**Interfaces:**
- Consumes: Task 2 `jf`, `seerr`, `image`; Task 0 `MOONFIN_ID`.
- Produces: `CleanFrameMedia.peek(appId: string, done(item|null))` where `item = {label: string, title: string, meta: string, open: {jellyfinId?: string, tmdbId?: number, mediaType?: 'movie'|'tv', available: boolean}}`; `CleanFrameMedia.cached(appId) -> item|null` (sync, for instant paint).

- [ ] **Step 1: Failing tests:** for Moonfin's tile, `peek` returns resume first (`/Users/{u}/Items/Resume?Limit=1&MediaTypes=Video`) as `{label: 'CONTINUE WATCHING', title: 'Severance', meta: 'S2 E4 · Hello, Ms. Cobel'}`, else Next Up (`/Shows/NextUp?Limit=1`, label `NEXT UP`), else latest (`/Users/{u}/Items/Latest?Limit=1`, label `NEW IN YOUR LIBRARY`); for a streaming app with a provider id, Seerr `/api/v1/discover/movies?watchProviders=<id>&watchRegion=<region>` and `/discover/tv` (same params), one title chosen by `hash(localDate + appId) % min(10, n)`, label `POPULAR ON NETFLIX`, meta `★ 8.3 · 2024 · Film` (`Series` for tv); for any other app, `/api/v1/discover/trending` with label `TRENDING`. Same date+app → same title; next date → recomputed. Cache `cf.media.peek.v1` keyed by `localDate`; a cached date later than today is ignored.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Provider ids come from Seerr `/api/v1/watchproviders/movies?watchRegion=<region>` matched to the app name (`Netflix`, `Prime Video`, `Disney Plus`, `Apple TV Plus`, `Crave`, `YouTube`), cached weekly; region = Seerr `streamingRegion` || `discoverRegion` || the TV locale's country (`tizen.systeminfo` `LOCALE`, e.g. `en_CA` → `CA`) || `'US'`.
- [ ] **Step 4:** Render (Dock and List): three lines in the caption area above the dock — label 24 px, uppercase, `letter-spacing:.14em`, `--ink` at .7; title 52 px semibold; meta 28 px at .7. One line each, ellipsis, max width 1000 px. Appears 300 ms after focus rests on an app tile (cached item painted at once), fades with the existing 160 ms opacity transition, hidden in Arrange, Settings and screensaver. Browser check: line text for mocked data, absent when Media is Off, absent after a 500 response, dock position identical with and without the line.
- [ ] **Step 5:** OK on the dock tile still opens the app (unchanged). Long-press OK is not added.
- [ ] **Step 6:** Checks PASS; screenshots Dock + List on Photo and Ambient; hand over: `feat(home): show what to watch above the focused app`.

### Task 4: Ambient source "Library" from Jellyfin backdrops

**Files:**
- Modify: `app/media.js` (`backdrops`), `app/main.js` (`AMBIENT_LIB_NAMES`, `ambientLibs`, `wall`), `app/style.css` (caption)
- Test: `scripts/test-media.mjs`, `scripts/check-browser.mjs` ("Ambient library")

**Interfaces:**
- Consumes: Task 2 `jf`, `image`.
- Produces: `CleanFrameMedia.backdrops(done(list))`, each entry in the existing Ambient entry shape: `{id: 'jf-<itemId>', name: title, src: image(id,'Backdrop',1920), glass: image(id,'Backdrop',48), accent: '#rrggbb', library: 'jellyfin', remote: true, tone: 'dark', ut: {tr: 'dark', br: 'dark'}, caption: {title, meta: 'year · Film|Series'}}`.

- [ ] **Step 1: Failing tests:** `/Users/{u}/Items?IncludeItemTypes=Movie,Series&Recursive=true&ImageTypes=Backdrop&SortBy=Random&Limit=60&Fields=ImageBlurHashes,ProductionYear` mapped to entries; `accent` = the BlurHash DC colour (decode chars 2–5 base83 → sRGB) re-lit to HLS lightness .45, saturation clamped .12–.55 (same rule as `scripts/ambient-glass.py`); fewer than 5 entries → empty list; refreshed at most every 6 h.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; `main.js` adds `jellyfin: 'Library'` to `AMBIENT_LIB_NAMES`, merges entries into `AMBIENT` only while signed in, and a library that disappears falls back to `all` without writing settings.
- [ ] **Step 4:** Caption bottom-left on Ambient when the shown entry has `caption`: title 30 px, meta 22 px at .7, same ink rules as the clock. Menu background Colour and Blur work unchanged (they read `accent` and `glass`).
- [ ] **Step 5:** Checks PASS; screenshots; hand over: `feat(ambient): add your Jellyfin library as an Ambient source`.

### Task 5: Ambient library "Art" (keyless, offline catalogue)

**Files:**
- Create: `scripts/fetch-art.py`
- Modify: `scripts/ambient-glass.py` (`glass_url` for the new hosts), `app/assets/ambient/catalog.js` (generated), `app/main.js` (`AMBIENT_LIB_NAMES.art`, contain rendering), `app/style.css`
- Test: `scripts/test-tools.py` (pure functions), `scripts/check-browser.mjs` ("Art")

**Interfaces:**
- Produces: catalogue entries `{id: 'art-<source>-<id>', library: 'art', src, glass, accent, fit: 'contain'|'cover', caption: {title, meta: 'Artist · 1819', place: 'LOUVRE, PARIS'}, ...existing fields}`.

- [ ] **Step 1: Failing tool tests:** `clean_title('Ife head-73.1996.1.4') == 'Ife head'`; `commons_url(path, 1920)` adds `?width=1920` and rejects `.svg` / names containing plan|map|diagram; `fit_for(w, h) == 'cover'` when `1.6 <= w/h <= 1.9`, else `'contain'`; `glass_url` returns `?width=48` for Commons and the smallest rendition for Met (`primaryImageSmall`) and Cleveland (`images.web.url`).
- [ ] **Step 2:** `npm run check:tools` → FAIL. **Step 3:** Implement `fetch-art.py`: ~150 works, public domain only — Met highlights (`isHighlight`, `isPublicDomain`), Cleveland open access (`cc0`, highlights), Wikidata/Commons paintings of the Louvre, Uffizi, Prado, National Gallery, Rijksmuseum (SPARQL); balanced by region as tv-dashboard does; runs `ambient-glass.py` after. Credit tv-dashboard (MIT) in `THIRD_PARTY_NOTICES.md`.
- [ ] **Step 4:** Rendering: `fit: 'contain'` shows the whole work centred over its own `glass` image stretched full-screen (the cheap blur), with a 0.35 dark wash; caption title in italics 30 px, meta 22 px, place 16 px spaced capitals.
- [ ] **Step 5:** Checks PASS; screenshots of four works incl. one portrait; hand over: `feat(ambient): add a public-domain art library`.

### Task 6: Request from the TV through Seerr

**Files:**
- Modify: `app/media.js` (`request`), `app/main.js` (confirm sheet), `app/style.css`
- Test: `scripts/test-media.mjs`, `scripts/check-browser.mjs` ("Request")

**Interfaces:**
- Consumes: Task 3 `item.open`.
- Produces: `CleanFrameMedia.request(item, done(err))` → `POST /api/v1/request {mediaType, mediaId: tmdbId, seasons: 'all' (tv only)}`.

- [ ] **Step 1: Failing tests:** request body for a movie and a series; 409 (already requested) reported as success with `already: true`; signed-out Seerr → error, no request.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. When the media line shows a Seerr title with `available: false`, pressing **Up** from the dock tile focuses a small "Request" pill at the end of the meta line; OK opens the existing confirm sheet pattern ("Request Dune: Part Two?" / Request / Cancel); success turns the pill into "Requested". Titles with `available: true` show no pill.
- [ ] **Step 4:** Checks PASS; hand over: `feat(media): request a title from the TV through Seerr`.

### Task 7: Dim mode and a drifting clock screensaver

**Files:**
- Modify: `app/main.js` (`LOOK_VALUES`, `clean`, screensaver), `app/style.css`
- Test: `scripts/check-browser.mjs` ("Dim", "Clock screensaver")

**Interfaces:**
- Produces: setting `dim: 'off'|'low'|'medium'|'high'|'auto'` (overlay opacity 0 / .25 / .45 / .6; auto = medium 22:00–07:00 local); `screensaver: 'aerial'|'clock'` (clock when Aerial is unavailable, or chosen).

- [ ] **Step 1: Failing checks:** Dim High sets an overlay with computed opacity .6 above Home and below Settings sheets; Auto at a mocked 23:00 = .45 and at 08:00 = 0; settings survive reload and old saved settings without `dim` load as `off`. Clock screensaver starts after the idle time on Dark background (no Aerial), and the clock's position changes every minute within a 160 px box.
- [ ] **Step 2:** FAIL. **Step 3:** Implement (overlay is one fixed element with opacity transition 600 ms; the clock moves with `transform`, never layout properties).
- [ ] **Step 4:** Checks PASS; hand over: `feat(home): add dim mode and a clock screensaver`.
