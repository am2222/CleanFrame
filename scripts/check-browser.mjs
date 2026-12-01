// Production UI checks. Mock only the public Tizen boundary; never contact a TV.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openPreview, root } from './browser.mjs';

const KEY = 'cleanframe.home.v1';
const PRIMARY = ['stremio', 'netflix', 'disneyplus', 'youtube', 'appletv', 'primevideo', 'abciview', 'sbs', 'applemusic'];
const IDS = ['IkWsFHtOY9.Stremio', 'org.tizen.netflix-app', 'MCmYXNxgcu.DisneyPlus', '9Ur5IzDKqV.TizenYouTube', 'com.samsung.tv.aria-video', 'org.tizen.primevideo', 'mWK87Xghap.ABCiview', 'OyE7OuxlUi.SBSOnDemand', 'org.tizen.apple.apple-music'];
const NAMES = ['Stremio', 'Netflix', 'Disney+', 'YouTube', 'Apple TV', 'Prime Video', 'ABC iview', 'SBS On Demand', 'Apple Music'];
const EXTRA = 'AbCdEf1234.FamilyApp', SPOTIFY = 'rJeHak5zRg.Spotify';
const UNSAFE_NAME = 'Family <img src=x onerror="window.__catalogXss=1"> & TV';
const CATALOG = IDS.map((id, i) => ({ id, name: NAMES[i], show: true, iconPath: '' })).concat([
  { id: EXTRA, name: UNSAFE_NAME, show: true, iconPath: '' },
  { id: SPOTIFY, name: 'Spotify', show: true, iconPath: '' },
  { id: '5b8c3eb16b.BeamCTVDev', name: 'HBO Max', show: true, iconPath: '' },
  { id: 'nClrkHome1.FrameHome', name: 'CleanFrame', show: true },
  { id: 'AbCdEf1234.worker', name: 'Background worker', show: true },
  { id: 'com.samsung.tv.cobalt-yt', name: 'YouTube', show: true }
]);
const walls = JSON.parse(readFileSync(root + 'app/assets/wallpapers/SOURCES.json', 'utf8'));
const out = root + '.local/qa/';
mkdirSync(out, { recursive: true });
const sourceFiles = ['app/main.js', 'app/device.js', 'app/index.html', 'app/style.css', 'app/config.xml', 'app/assets/wallpapers/SOURCES.json', 'app/assets/wallpapers/catalog.js', 'app/assets/adaptive-ink.js', 'app/assets/icons/metrics.js'];
const hashes = () => Object.fromEntries(sourceFiles.map(f => [f, createHash('sha256').update(readFileSync(root + f)).digest('hex')]));
// Stands in for every outside photo (Ambient hotlinks, Aerial posters): tests never wait on, or fail by, a real site.
const OUTSIDE_JPG = readFileSync(root + 'app/assets/wallpapers/alpine-thumb.jpg');
const report = { scope: 'Production UI in Chromium; mock public Tizen API only; no TV contacted.', sourceBefore: hashes(), checks: [], failures: [], pageErrors: [], expectedNetworkFailures: [], outsideReached: [] };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const baseline = (patch = {}) => ({ dock: PRIMARY.slice(), wallpaper: walls[0].id, mode: 'fixed', lastApp: 'netflix', theme: 'shore', ...patch });
let preview, current, section = '';

function check(name, pass, detail) {
  const result = { section, name, passed: !!pass, ...(pass ? {} : { detail }) };
  report.checks.push(result);
  if (!pass) { report.failures.push(result); throw Error(name + (detail ? ': ' + JSON.stringify(detail).slice(0, 500) : '')); }
}
async function run(name, fn) {
  if (process.env.CHECK_SECTION && !name.toLowerCase().includes(process.env.CHECK_SECTION.toLowerCase())) return;
  section = name;
  try { await fn(); console.log(name + ': passed'); }
  catch (error) { if (!report.failures.some(f => f.section === name)) report.failures.push({ section: name, error: error.stack }); console.error(name + ': ' + error.message); }
  finally { await closePage(); }
}
async function closePage() { if (current) { current.__closing = true; await current.close(); current = null; } }

// Production still calls its unmodified device.js adapter.
function installHarness({ seed, legacy, mock, catalog, minuteMs, catalogFailure, noFontAPI, storageFailure, currentAppId, initiallyHidden, pauseHiddenFrames, rejectDecode, inputUnavailable }) {
  if (!sessionStorage.getItem('__cleanframe_seeded')) {
    if (seed !== undefined) localStorage.setItem('cleanframe.home.v1', typeof seed === 'string' ? seed : JSON.stringify(seed));
    if (legacy !== undefined) localStorage.setItem('cleanframe.shore.v1', typeof legacy === 'string' ? legacy : JSON.stringify(legacy));
    sessionStorage.setItem('__cleanframe_seeded', '1');
  }
  window.ShoreQA = { minuteMs };
  window.__failWrites = !!storageFailure;
  window.__storageAttempts = 0;
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (key === 'cleanframe.home.v1') window.__storageAttempts++;
    if (window.__failWrites && key === 'cleanframe.home.v1') throw new DOMException('QA storage failure', 'QuotaExceededError');
    return set.call(this, key, value);
  };
  const queuedFrames = new Map(), requestFrame = window.requestAnimationFrame.bind(window), cancelFrame = window.cancelAnimationFrame.bind(window);
  let nextFrame = 0;
  if (pauseHiddenFrames) {
    window.requestAnimationFrame = callback => {
      if (!document.hidden) return requestFrame(callback);
      const id = --nextFrame; queuedFrames.set(id, callback); return id;
    };
    window.cancelAnimationFrame = id => { if (queuedFrames.has(id)) queuedFrames.delete(id); else cancelFrame(id); };
  }
  window.__setHidden = value => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value ? 'hidden' : 'visible' });
    if (!value) { queuedFrames.forEach(callback => requestFrame(callback)); queuedFrames.clear(); }
    document.dispatchEvent(new Event('visibilitychange'));
  };
  if (initiallyHidden) window.__setHidden(true);
  if (rejectDecode) HTMLImageElement.prototype.decode = function () { return Promise.reject(new DOMException('Synthetic decode rejection')); };
  if (noFontAPI) Object.defineProperty(document, 'fonts', { configurable: true, value: undefined });
  if (!mock) return;
  window.__tv = { catalog, catalogFailure: !!catalogFailure, launchFailure: false, holdCatalog: false, pending: [], calls: [], catalogCalls: 0, keys: [] };
  window.tizen = {
    tvinputdevice: { registerKey(k) { window.__tv.keys.push('+' + k); }, unregisterKey(k) { window.__tv.keys.push('-' + k); } },
    ApplicationControlData: function (key, value) { this.key = key; this.value = value; },
    ApplicationControl: function (operation, uri, mime, category, data) { Object.assign(this, { operation, uri, mime, category, data }); },
    application: {
      getCurrentApplication() { return { appInfo: { id: currentAppId || 'nClrkHome1.FrameHome' } }; },
      getAppsInfo(ok, fail) {
        const tv = window.__tv;
        tv.catalogCalls++;
        const finish = () => tv.catalogFailure ? fail({ name: 'UnknownError', message: 'Catalogue unavailable for QA' }) : ok(tv.catalog.map(a => ({ ...a })));
        if (tv.holdCatalog) tv.pending.push({ ok, fail }); else setTimeout(finish, 0);
      },
      launch(id, ok, fail) {
        const tv = window.__tv; tv.calls.push({ method: 'launch', id });
        setTimeout(() => tv.launchFailure ? fail({ name: 'NotFoundError', message: 'App unavailable for QA' }) : ok(), 0);
      },
      launchAppControl(control, id, ok, fail) {
        const tv = window.__tv; tv.calls.push({ method: 'launchAppControl', id, control });
        setTimeout(() => tv.launchFailure ? fail({ name: 'UnknownError', message: 'Screen unavailable for QA' }) : ok(), 0);
      }
    }
  };
  if (!inputUnavailable) {
    __tv.inputRequests = []; __tv.sourceFailure = false; __tv.currentInput = 2;
    __tv.videoSources = { connected: [{ type: 'HDMI', number: 2 }], disconnected: [{ type: 'HDMI', number: 1 }, { type: 'HDMI', number: 3 }] };
    tizen.systeminfo = { getPropertyValue(name, ok, fail) {
      const finish = () => __tv.inputDiscoveryFailure ? fail({ name: 'SecurityError' }) : ok(__tv.videoSources);
      if (__tv.holdInputs) __tv.inputRequests.push(finish); else setTimeout(finish, 0);
    } };
    tizen.tvwindow = {
      getSource() { return { type: 'HDMI', number: __tv.currentInput }; },
      setSource(source, ok, fail) {
        __tv.calls.push({ method: 'setSource', number: source.number });
        setTimeout(() => { if (__tv.sourceFailure) fail({ name: 'SecurityError' }); else { __tv.currentInput = source.number; ok(source); } }, 0);
      }
    };
  }
}
async function page(options = {}, setup) {
  current = await preview.browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const owner = current;
  current.setDefaultTimeout(10000);
  // The Aerial background needs webapis.js on the TV, loaded from the Tizen build
  // placeholder $WEBAPIS. That placeholder can't resolve in the browser preview, so
  // it 404s; the harness mocks the Tizen APIs anyway, making this an expected miss.
  const expected = ['$WEBAPIS/webapis/webapis.js'];
  current.__expectedFailures = expected;
  current.on('pageerror', error => report.pageErrors.push({ section, error: error.message }));
  // Outside sites must never decide a run: a response served by a fake has no server address.
  const outside = url => /^https?:/.test(url) && !url.startsWith(preview.baseURL);
  current.on('response', async response => { if (outside(response.url()) && await response.serverAddr().catch(() => null)) report.outsideReached.push({ section, url: response.url() }); });
  current.on('response', response => { if (response.status() >= 400 && !expected.some(s => response.url().includes(s))) report.pageErrors.push({ section, status: response.status(), url: response.url() }); });
  current.on('requestfailed', request => {
    if (owner.__closing) return;
    const failure = { section, url: request.url(), error: request.failure()?.errorText };
    if (outside(request.url()) && !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(failure.error || '')) report.outsideReached.push(failure);
    if (expected.some(s => request.url().includes(s))) report.expectedNetworkFailures.push(failure);
    else if (failure.error !== 'net::ERR_ABORTED') report.pageErrors.push(failure);
  });
  // Every outside site is faked here; a section's own routes are added later, so they take precedence.
  // Images get a local photo; anything else (Aerial video, unmocked APIs) is refused and counted as expected.
  await current.route(url => outside(url.href), route => {
    const r = route.request();
    if (r.resourceType() === 'image' || /\.(jpe?g|png|webp)(\?|$)|Special:FilePath/i.test(r.url())) return route.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: OUTSIDE_JPG });
    expected.push(r.url());
    return route.abort('blockedbyclient');
  });
  await current.addInitScript(installHarness, { mock: true, catalog: CATALOG, minuteMs: 60000, seed: baseline(), ...options });
  if (setup) await setup(current);
  await current.goto(preview.baseURL + '/home/', { waitUntil: options.settleNetwork === false ? 'domcontentloaded' : 'load' });
  if (options.waitReady !== false) await ready();
  if (options.settleNetwork !== false) await current.waitForLoadState('networkidle');
  return current;
}
const state = () => current.evaluate(() => ShoreQA.state());
const stored = () => current.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
const call = (method, ...args) => current.evaluate(([m, a]) => ShoreQA[m](...a), [method, args]);
const ready = () => current.waitForFunction(() => window.ShoreQA && typeof ShoreQA.ready === 'function' && ShoreQA.ready(), null, { timeout: 15000 });
const nav = (...keys) => call('nav', keys);
async function act(action) { const result = await call('activate', action); if (result === null || result === false) throw Error('Action unavailable: ' + action); return result; }
async function scene(name) { await call('scene', name); await current.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); }
async function look(patch) { await call('look', patch); await ready(); }
async function group(name) {
  await scene('settings'); await act('settings.group.' + name);
  await current.waitForFunction(expected => ShoreQA.state().settingsGroup === expected, name);
}
const settingsSnapshot = () => current.evaluate(() => {
  const s = ShoreQA.state();
  const rendered = [...document.getElementById('stage').classList].filter(c => /^(bg|l|a|u|f|m|font)-/.test(c)).sort();
  return { stored: localStorage.getItem('cleanframe.home.v1'), committed: s.committed, shown: s.shown, rendered, writes: s.writes, storageAttempts: window.__storageAttempts };
});
const choice = (axis, value) => act('choice.' + axis + '.' + value);
const radios = () => current.evaluate(() => [...document.querySelectorAll('#stage [role="radio"]')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map(e => ({ action: e.getAttribute('data-action'), checked: e.getAttribute('aria-checked'), disabled: e.getAttribute('aria-disabled') === 'true', focused: e.classList.contains('is-focus'), text: e.textContent.trim() })));
async function focusedChoice() {
  const action = (await state()).focusAction;
  return (await radios()).find(r => r.action === action);
}
async function unselectedChoice() {
  for (const direction of ['right', 'right', 'down', 'left', 'left', 'down', 'right', 'right', 'down']) {
    await nav(direction);
    const radio = await focusedChoice();
    if (radio && radio.checked === 'false' && !radio.disabled) return radio;
  }
  throw Error('Remote could not reach an unselected choice');
}
async function walkEnabledChoices() {
  const visited = [];
  for (const direction of ['down', 'down', 'right', 'right', 'up', 'left', 'left', 'down', 'down', 'up', 'up']) {
    await nav(direction);
    const focus = await current.evaluate(() => {
      const action = ShoreQA.state().focusAction;
      const el = [...document.querySelectorAll('#stage [data-action]')].find(e => e.getAttribute('data-action') === action && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
      return { action, exists: !!el, disabled: el?.getAttribute('aria-disabled') === 'true', count: ShoreQA.where().focusCount };
    });
    visited.push(focus.action);
    if (!focus.exists || focus.disabled || focus.count !== 1) throw Error('Remote ' + direction + ' focused an unavailable choice: ' + JSON.stringify(focus));
  }
  return visited;
}
async function wallpaper() {
  await group('background'); await act('background.wallpaper');
  await current.waitForFunction(() => ShoreQA.state().view === 'wallpaper' && ShoreQA.state().settingsGroup === 'wallpaper');
}
const wallpaperSettled = id => current.waitForFunction(expected => !ShoreQA.state().pending && ShoreQA.state().shown.wall === expected, id);
const wallpaperRowVisible = id => current.waitForFunction(expected => {
  const list = document.querySelector('.wallpaper-list'), row = document.querySelector('[data-action="wallpaper.choose.' + expected + '"]');
  if (!list || !row || getComputedStyle(row).visibility === 'hidden') return false;
  const bounds = list.getBoundingClientRect(), r = row.getBoundingClientRect();
  return r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1;
}, id);
const wallpaperSaved = () => current.evaluate(() => {
  const s = ShoreQA.state(), bg = document.getElementById('sheetBg'), veil = document.querySelector('.sheet-veil');
  const bgStyle = getComputedStyle(bg), veilStyle = getComputedStyle(veil);
  return { stored: localStorage.getItem('cleanframe.home.v1'), committed: s.committed, writes: s.writes, attempts: window.__storageAttempts,
    backdrop: { src: bg.currentSrc || bg.src, opacity: bgStyle.opacity, filter: bgStyle.filter, veil: veilStyle.background, veilOpacity: veilStyle.opacity } };
});
const wallpaperApplied = () => current.locator('.wallpaper-choice[aria-checked="true"]').evaluateAll(elements => elements.map(e => e.getAttribute('data-action')));
const wallpaperBundle = () => current.evaluate(() => Object.fromEntries(['photo', 'matImg', 'phFieldImg', 'phFieldImgAlt', 'utFieldImg', 'utFieldImgAlt'].map(id => [id, document.getElementById(id).currentSrc || document.getElementById(id).src])));
const previewFrame = () => current.evaluate(() => {
  const e = document.getElementById('scene'), r = e.getBoundingClientRect(), css = getComputedStyle(e);
  return { x: r.x, y: r.y, width: r.width, height: r.height, radius: css.borderRadius, transform: css.transform };
});
const wallpaperListGeometry = () => current.evaluate(() => {
  const list = document.querySelector('.wallpaper-list'), bounds = list.getBoundingClientRect(), rows = [...list.querySelectorAll('.wallpaper-choice')];
  const fullyVisible = [], partlyVisible = [], clippedParts = [];
  rows.forEach(row => {
    const r = row.getBoundingClientRect(), action = row.getAttribute('data-action');
    const visible = getComputedStyle(row).visibility !== 'hidden';
    if (visible && r.bottom > bounds.top + 1 && r.top < bounds.bottom - 1) partlyVisible.push(action);
    if (visible && r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1) fullyVisible.push(action);
    const parts = [...row.querySelectorAll('.setting-name, .setting-tick svg')].map(e => e.getBoundingClientRect());
    if (parts.some(p => p.x < r.x - 1 || p.right > r.right + 1 || p.y < r.y - 1 || p.bottom > r.bottom + 1)) clippedParts.push(action);
    const name = row.querySelector('.setting-name'), tick = row.querySelector('.setting-tick svg');
    if (name && tick && name.getBoundingClientRect().right > tick.getBoundingClientRect().left + 1) clippedParts.push(action);
  });
  return { fullyVisible, partlyVisible, clippedParts, focus: ShoreQA.state().focusAction, bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, top: ShoreQA.state().wallpaperPicker.top };
});
async function editor() { await scene('settings'); await act('settings.editor'); await current.waitForFunction(() => document.querySelector('[data-action^="editor.move."]')); await current.waitForFunction(() => !ShoreQA.state().catalog.loading); }
async function remove(id) { await act('editor.move.' + id); await nav('back', 'right', 'ok'); }
async function library() { await scene('home'); await act('util.apps'); await current.waitForFunction(() => !ShoreQA.state().catalog.loading); }
async function noLiveFilters() {
  return current.evaluate(() => [...document.querySelectorAll('#stage, #stage *')].filter(e => e.getClientRects().length).map(e => {
    const s = getComputedStyle(e); return { tag: e.tagName, cls: e.className, filter: s.filter, backdrop: s.backdropFilter || s.webkitBackdropFilter || 'none' };
  }).filter(s => /blur|url\(/.test(s.filter) || s.backdrop !== 'none'));
}

try {
  preview = await openPreview();
  await run('Legacy preference migration', async () => {
    for (const theme of ['list', 'shore', 'grid']) {
      await page({ seed: baseline({ theme, dock: ['youtube', 'netflix'], wallpaper: walls[1].id, lastApp: 'youtube', mode: '15' }) });
      const s = await state();
      check(theme + ' preserves order, wallpaper and rotation', same(s.dock, ['youtube', 'netflix']) && s.wallpaper === walls[1].id && s.mode === '15' && s.lastApp === 'youtube', s);
      check(theme + ' maps to intended two-layout appearance', s.look.layout === (theme === 'list' ? 'list' : 'dock') && s.look.bg === (theme === 'list' ? 'dark' : 'photo'), s.look);
      await closePage();
    }
    await page({ seed: undefined, legacy: baseline({ theme: 'list', dock: ['netflix'], lastApp: 'netflix' }) });
    check('Old shore key is read', (await state()).dock.length === 1 && (await state()).look.layout === 'list');
    await look({ controls: 'text' });
    check('Next completed edit writes stable home key', (await stored()).dock[0] === 'netflix');
    await current.reload(); await ready();
    check('Migrated preferences survive reload', (await state()).look.controls === 'text' && (await state()).dock[0] === 'netflix');
  });
  await run('Invalid preferences and saved native pins', async () => {
    await page({ seed: '{broken', legacy: baseline({ dock: ['netflix'], lastApp: 'netflix' }) });
    check('Malformed primary recovers valid legacy key', same((await state()).dock, ['netflix']));
    await closePage();
    await page({ seed: { dock: [], wallpaper: 'missing', mode: 'constructor', theme: 'constructor' } });
    const s = await state();
    check('Invalid values recover usable bounded Home', s.dock.length >= 1 && s.dock.length <= 9 && walls.some(w => w.id === s.wallpaper) && ['fixed', 'open', '5', '15', '60'].includes(s.mode), s);
    await closePage();
    await page({ seed: baseline({ dock: [EXTRA, 'netflix'], lastApp: EXTRA }), catalogFailure: true });
    await library();
    check('Discovery failure preserves saved native pin', (await state()).dock.includes(EXTRA));
  });
  await run('Startup fallbacks remain usable', async () => {
    await page({ noFontAPI: true });
    check('Missing font-loading API has usable baseline Home', (await state()).look.font === 'manrope' && (await call('where')).focusCount === 1);
    await closePage();
    await page({ seed: baseline({ mode: 'open' }), storageFailure: true });
    check('Failed open-mode write retains prior photo', (await state()).wallpaper === walls[0].id && (await stored()).wallpaper === walls[0].id);
  });
  await run('Font recovery invalidates fallback measurements', async () => {
    const seed = baseline({ dock: ['sbs', 'netflix'], lastApp: 'sbs', look: { bg: 'photo', layout: 'list', apps: 'both', font: 'manrope', controls: 'both', focus: 'glass', material: 'soft' } });
    const geometry = () => current.evaluate(() => ({
      plate: document.querySelector('#phScene > .ph-plate.is-current').style.width,
      names: [...document.querySelectorAll('.ph-name')].map(e => ({ text: e.textContent, size: e.style.fontSize, top: e.style.top }))
    }));
    await page({ seed });
    const expected = await geometry();
    await closePage();
    let releaseFont, requests = 0;
    const fontGate = new Promise(resolve => { releaseFont = resolve; });
    await page({ seed, settleNetwork: false }, p => p.route('**/assets/manrope.woff2', async route => {
      requests++; await fontGate; await route.continue();
    }));
    check('Slow baseline font keeps Home usable', (await state()).fonts.baselineFallback && (await call('where')).focusCount === 1 && requests > 0);
    releaseFont();
    await current.waitForFunction(() => !ShoreQA.state().fonts.baselineFallback && ShoreQA.state().fonts.loaded.includes('manrope'));
    check('Recovered font restores normal label and focus geometry', same(await geometry(), expected), { expected, actual: await geometry() });
  });
  await run('Hidden boot installs a complete wallpaper without animation frames', async () => {
    await page({ initiallyHidden: true, pauseHiddenFrames: true, rejectDecode: true });
    const before = await stored();
    check('Hidden startup settles with every wallpaper image loaded', await current.evaluate(() => document.hidden && ['photo', 'matImg', 'phFieldImg', 'utFieldImg'].every(id => {
      const image = document.getElementById(id); return image.complete && image.naturalWidth > 0;
    })));
    await current.evaluate(() => window.__setHidden(false)); await ready();
    check('Showing the launcher keeps the same saved appearance', same(await stored(), before) && (await call('where')).focusCount === 1);
    await closePage();
    await page({ rejectDecode: true });
    check('A valid loaded image survives a visible decode rejection', (await state()).shown.wall === (await state()).wallpaper && !(await state()).pending);
  });
  await run('Hidden boot retries failed assets on becoming visible', async () => {
    let failImages = true;
    await page({ initiallyHidden: true, pauseHiddenFrames: true, waitReady: false, settleNetwork: false }, async p => {
      p.__expectedFailures.push('/assets/materials/');
      await p.route('**/assets/materials/*', route => failImages ? route.abort('failed') : route.continue());
    });
    await current.waitForFunction(() => window.ShoreQA && !ShoreQA.state().pending && !ShoreQA.ready());
    const before = await stored();
    failImages = false;
    await current.evaluate(() => window.__setHidden(false)); await ready();
    check('Visible retry restores a complete wallpaper without a preference write', same(await stored(), before) && await current.evaluate(() => document.getElementById('photo').naturalWidth > 0));
  });
  await run('Visibility return preserves an unapplied wallpaper preview', async () => {
    await page(); await wallpaper(); await nav('down'); await wallpaperSettled(walls[1].id);
    const before = await wallpaperBundle(), saved = await wallpaperSaved();
    await current.evaluate(() => { window.__setHidden(true); window.__setHidden(false); });
    check('Returning retains the preview and saved choice', same(await wallpaperBundle(), before) && same(await wallpaperSaved(), saved) && (await state()).wallpaperPicker.candidate === walls[1].id);
  });
  await run('Chromium 85 layout without inset shorthand', async () => {
    await page({}, p => p.route('**/style.css', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/([;{])inset:0(?=[;}])/g, '$1') });
    }));
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }]) {
      await current.setViewportSize(viewport);
      for (const layout of ['dock', 'list']) {
        await look({ layout, focus: 'glass' }); await scene('home');
        const labels = await current.locator(layout === 'dock' ? '.tile-content' : '.ph-name').evaluateAll(elements => elements.filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().width));
        check(layout + ' labels retain width at ' + viewport.width, labels.length > 0 && labels.every(width => width > 0), labels);
        await nav(layout === 'dock' ? 'up' : 'right');
        await current.waitForTimeout(240);
        check('Utility focus and rounded lens align at ' + viewport.width + ' in ' + layout, await current.evaluate(() => {
          const button = document.querySelector('.u.is-focus'), lens = document.querySelector('.ut-lens.is-current');
          return ShoreQA.where().focusCount === 1 && button && lens && Math.abs(button.getBoundingClientRect().top - lens.getBoundingClientRect().top) < 4;
        }));
        await current.screenshot({ path: out + 'compat-' + layout + '-' + viewport.width + '.png' });
        await group('background');
        check('Appearance keeps full stage bounds at ' + viewport.width + ' in ' + layout, await current.locator('.appearance').evaluate(e => {
          const r = e.getBoundingClientRect(), stage = document.getElementById('stage').getBoundingClientRect();
          return Math.abs(r.width - stage.width) < 1 && Math.abs(r.height - stage.height) < 1;
        }));
        await library();
        check('All apps content keeps its width at ' + viewport.width + ' in ' + layout, await current.locator('.gt .panel-content').evaluateAll(elements => elements.length > 0 && elements.every(e => e.getBoundingClientRect().width > 0)));
      }
    }
  });
  await run('Utility control geometry', async () => {
    await page();
    for (const width of [1920, 1280]) {
      await current.setViewportSize({ width, height: width * 9 / 16 });
      for (const layout of ['dock', 'list']) for (const controls of ['icons', 'both', 'text']) {
        await look({ bg: 'photo', layout, controls, focus: 'glass', font: 'manrope' }); await scene('home');
        if ((await call('where')).zone === 'util') await nav('back');
        await nav(layout === 'dock' ? 'up' : 'right');
        await nav(...Array(3).fill(layout === 'dock' ? 'left' : 'up'));
        await current.waitForTimeout(180);
        const spacing = await current.evaluate(({ layout, controls }) => {
          const scale = document.getElementById('stage').getBoundingClientRect().width / 1920;
          return [...document.querySelectorAll('#utils .u')].map(button => {
            const content = button.querySelector('.u-content');
            const children = [...content.children].filter(e => getComputedStyle(e).display !== 'none');
            const visibleWidth = children.reduce((sum, e) => sum + e.getBoundingClientRect().width / scale, 0);
            const gap = controls !== 'both' ? 0 : layout === 'dock' ? 10 : button.dataset.action === 'util.settings' ? 18.9 : 17.9;
            return { action: button.dataset.action, children: children.length, extraWidth: content.getBoundingClientRect().width / scale - visibleWidth, gap };
          });
        }, { layout, controls });
        check(layout + '/' + controls + ' uses spacing between visible children at ' + width,
          spacing.length === 3 && spacing.every(s => s.children === (controls === 'both' ? 2 : 1) && Math.abs(s.extraWidth - s.gap) < .5), spacing);
        const focused = [];
        for (let i = 0; i < 3; i++) {
          if (i) await nav(layout === 'dock' ? 'right' : 'down');
          focused.push(await current.evaluate(() => {
            const button = document.querySelector('#utils .u.is-focus'), lens = document.querySelector('.ut-lens.is-current');
            if (!button || !lens || ShoreQA.where().focusCount !== 1) return false;
            const bounds = lens.getBoundingClientRect();
            const content = [...button.querySelector('.u-content').children].filter(e => getComputedStyle(e).display !== 'none');
            const caption = document.querySelector('.util-focus-label.is-on');
            if (caption && ShoreQA.state().look.layout === 'list') content.push(caption);
            return content.every(e => { const r = e.getBoundingClientRect(); return r.left >= bounds.left - 1 && r.right <= bounds.right + 1 && r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1; });
          }));
        }
        check(layout + '/' + controls + ' keeps each focused control inside its lens at ' + width, focused.every(Boolean), focused);
      }
    }
  });
  await run('Panel spacing geometry', async () => {
    await page();
    for (const width of [1920, 1280]) {
      await current.setViewportSize({ width, height: width * 9 / 16 });
      await look({ layout: 'dock', focus: 'glass' }); await editor();
      const divider = await current.locator('.ed-order-break.is-on').evaluate(e => {
        const scale = document.getElementById('stage').getBoundingClientRect().width / 1920;
        const text = document.createRange(); text.selectNodeContents(e);
        const after = getComputedStyle(e, '::after');
        return (e.getBoundingClientRect().right - text.getBoundingClientRect().right) / scale - parseFloat(after.width);
      });
      check('Editor divider separates its text and line at ' + width, Math.abs(divider - 16) < .5, divider);
      await scene('home'); await nav('back');
      const actions = await current.locator('.msg-acts>button').evaluateAll(elements => {
        const scale = document.getElementById('stage').getBoundingClientRect().width / 1920;
        return elements.length === 2 ? (elements[1].getBoundingClientRect().left - elements[0].getBoundingClientRect().right) / scale : null;
      });
      check('Leave actions retain their separation at ' + width, actions !== null && Math.abs(actions - 12) < .5, actions);
      await scene('settings');
      const groups = await current.locator('.settings-group').evaluateAll(elements => {
        const scale = document.getElementById('stage').getBoundingClientRect().width / 1920;
        return elements.map(e => (e.querySelector('.ico').getBoundingClientRect().left - e.querySelector('.settings-group-copy').getBoundingClientRect().right) / scale);
      });
      check('Settings group arrows stay separate from their copy at ' + width, groups.length === 8 && groups.every(gap => gap >= 31.5), groups);
      await wallpaper();
      const caption = await current.locator('.wallpaper-preview-name').evaluate(e => {
        const scale = document.getElementById('stage').getBoundingClientRect().width / 1920;
        return (e.children[1].getBoundingClientRect().left - e.children[0].getBoundingClientRect().right) / scale;
      });
      check('Wallpaper name and count retain their separation at ' + width, Math.abs(caption - 24) < .5, caption);
    }
  });
  await run('HDMI input chooser and recovery', async () => {
    await page();
    for (const width of [1920, 1280]) for (const layout of ['dock', 'list']) {
      await current.setViewportSize({ width, height: width * 9 / 16 }); await look({ layout });
      await group('samsung'); await act('samsung.inputs');
      await current.waitForSelector('[data-action="input.1"]');
      const entries = await current.locator('.section-inputs .setting-choice').allTextContents();
      check('Inputs reflect actual ports and sleeping/active status ' + layout + '/' + width,
        entries.length === 3 && entries.some(x => /HDMI 1.*Disconnected/.test(x)) && entries.some(x => /HDMI 2.*Active/.test(x)) && !entries.some(x => /HDMI 4/.test(x)), entries);
      check('Inputs fit and retain one focus ' + layout + '/' + width, await current.locator('.section-inputs .setting-choice').evaluateAll(elements => {
        const stage = document.getElementById('stage').getBoundingClientRect();
        return ShoreQA.where().focusCount === 1 && elements.every(e => { const r=e.getBoundingClientRect(); return r.top>=stage.top && r.bottom<=stage.bottom && r.left>=stage.left && r.right<=stage.right; });
      }));
      await current.screenshot({ path: out + 'inputs-' + layout + '-' + width + '.png' });
      await nav('back');
      check('Inputs Back returns to Samsung entry ' + layout + '/' + width, (await state()).settingsGroup === 'samsung' && (await state()).focusAction === 'samsung.inputs');
    }
    await act('samsung.inputs'); await current.waitForSelector('[data-action="input.1"]');
    await act('input.1'); await current.waitForFunction(() => __tv.calls.some(c => c.id === 'org.tizen.tv-viewer'));
    check('Sleeping input selects its exact port before viewer handoff', await current.evaluate(() => __tv.calls[0].method === 'setSource' && __tv.calls[0].number === 1 && __tv.calls[1].id === 'org.tizen.tv-viewer'));
    await current.evaluate(() => window.dispatchEvent(new Event('focus')));
    await current.waitForFunction(() => [...document.querySelectorAll('.section-inputs .setting-choice')].some(e => /HDMI 1.*Active/.test(e.textContent)));
    check('Returning from viewer refreshes the Active port', await current.locator('[data-action="input.1"]').innerText().then(text => text.includes('Active')));
    await current.evaluate(() => { __tv.currentInput = 3; Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    await current.waitForFunction(() => document.querySelector('[data-action="input.3"]').textContent.includes('Active'));
    check('Visibility return refreshes an externally changed input', !(await current.locator('[data-action="input.1"]').innerText()).includes('Active'));
    await current.evaluate(() => { __tv.sourceFailure = true; __tv.calls = []; });
    await act('input.2'); await current.waitForFunction(() => ShoreQA.state().view === 'message');
    check('Failed input selection displays an error and keeps viewer closed', (await current.locator('#stage').innerText()).includes('could not') && await current.evaluate(() => __tv.calls.length === 1));
    await nav('back', 'back');
    await current.evaluate(() => { __tv.holdInputs = true; });
    await act('samsung.inputs'); await nav('back');
    await current.evaluate(() => __tv.inputRequests.splice(0).forEach(f => f()));
    check('Late discovery cannot reopen a closed chooser', (await state()).settingsGroup === 'samsung' && (await call('where')).focusCount === 1);
    await closePage(); await page({ inputUnavailable: true }); await group('samsung'); await act('samsung.inputs');
    check('Unavailable source API offers retry without invented ports', !(await current.locator('[data-action^="input."]').count()) && (await current.locator('#stage').innerText()).includes('Open CleanFrame on the TV'));
    await nav('back'); check('Unavailable inputs remain escapable', (await state()).settingsGroup === 'samsung');
    await closePage(); await page(); await current.evaluate(() => { __tv.videoSources = { connected: [], disconnected: [] }; });
    await group('samsung'); await act('samsung.inputs');
    await current.waitForSelector('[data-action="inputs.retry"]');
    check('Empty inventory is truthful', (await current.locator('#stage').innerText()).includes('No HDMI inputs were reported'));
  });
  await run('Real catalogue and native launch boundary', async () => {
    await page(); await library();
    const names = await current.locator('[data-action^="apps.open."] .label').allTextContents();
    check('Consumer catalogue excludes services, self and duplicate YouTube', names.length === 12 && names.filter(n => n === 'YouTube').length === 1 && !names.includes('CleanFrame') && !names.includes('Background worker'), names);
    check('Installed names stay text, including HTML punctuation', names.includes(UNSAFE_NAME) && !(await current.evaluate(() => window.__catalogXss)));
    check('Exploration fixtures do not appear', !names.includes('Plex') && !names.includes('Jellyfin'));
    await act('apps.open.' + SPOTIFY); await current.waitForFunction(() => __tv.calls.length > 0);
    check('Extra-brand app launches native ID', (await current.evaluate(() => __tv.calls.at(-1))).id === SPOTIFY);
    await current.evaluate(() => window.dispatchEvent(new Event('focus')));
    await scene('home'); await act('home.app.netflix'); await current.waitForFunction(() => __tv.calls.length === 2);
    check('Primary app keeps verified target', (await current.evaluate(() => __tv.calls.at(-1))).id === IDS[1]);
    await current.evaluate(() => window.dispatchEvent(new Event('focus')));
    // This fork repurposes the top-bar "Art" button as the Aerial screensaver
    // (the AU8000 has no Frame Art Mode), so it starts the screensaver instead of
    // launching a native app — no new native call. A stage click wakes it again.
    await act('util.art');
    await current.waitForFunction(() => document.documentElement.classList.contains('screensaver'));
    check('Screensaver button starts the Aerial screensaver without a native launch', (await current.evaluate(() => __tv.calls.length)) === 2);
    const still = await current.evaluate(() => { const p = document.getElementById('aerialPoster'), cs = getComputedStyle(p); return { shown: cs.display !== 'none', src: p.getAttribute('src') || '', bg: cs.backgroundColor }; });
    check('While the clip loads the screensaver is dark, not a photo', !/\.(jpe?g|png|webp)|^https?:/i.test(still.src) && (!still.shown || still.bg === 'rgb(0, 0, 0)'), still);
    await current.evaluate(() => document.getElementById('stage').click());
    await current.waitForFunction(() => !document.documentElement.classList.contains('screensaver'));
    await current.evaluate(() => window.dispatchEvent(new Event('focus'))); await group('samsung'); await act('samsung.home');
    await current.waitForFunction(() => __tv.calls.length === 3);
    check('Samsung escape keeps CSFS target', (await current.evaluate(() => __tv.calls.at(-1))).id === 'com.samsung.tv.csfs');
    await current.evaluate(() => window.dispatchEvent(new Event('focus'))); await group('samsung'); await act('samsung.settings');
    await current.waitForFunction(() => __tv.calls.length === 4);
    check('TV settings opens the quick panel', (await current.evaluate(() => __tv.calls.at(-1))).id === 'com.samsung.tv.quickpanel');
    await current.evaluate(() => { window.dispatchEvent(new Event('focus')); __tv.launchFailure = true; });
    await scene('home'); await act('home.app.netflix'); await current.waitForFunction(() => ShoreQA.where().view === 'message');
    check('Launch failure is shown', /could not|unavailable|try again/i.test(await current.locator('#stage').innerText()));
  });
  await run('Independent app identity self-filter', async () => {
    const appId = 'AbCdEf1234.MyHome';
    await page({ currentAppId: appId, catalog: CATALOG.filter(a => a.id !== 'nClrkHome1.FrameHome').concat({ id: appId, name: 'Family Home', show: true }) });
    await library();
    const independent = await state();
    const names = await current.locator('[data-action^="apps.open."] .label').allTextContents();
    check('Independent build excludes its actual application ID', independent.catalog.ids.includes(EXTRA) && !independent.catalog.ids.includes(appId) && !names.includes('Family Home'));
    await closePage();
    await page();
    await current.evaluate(() => { delete tizen.application.getCurrentApplication; });
    await library();
    const fallback = await state();
    check('Unavailable current-app API keeps reference identity fallback', fallback.catalog.ids.includes(EXTRA) && !fallback.catalog.ids.includes('nClrkHome1.FrameHome'));
  });
  await run('Catalogue failure and retry', async () => {
    await page({ catalogFailure: true }); await library();
    check('Catalogue failure leaves Home intact', same((await state()).dock, PRIMARY));
    await current.evaluate(() => { __tv.catalogFailure = false; }); await act('apps.retry');
    await current.waitForSelector('[data-action="apps.open.' + EXTRA + '"]');
    check('Retry displays real installed names', (await current.locator('[data-action^="apps.open."]').count()) === 12);
  });
  await run('Native icon and failed-image fallback', async () => {
    await page({ catalog: CATALOG.map(a => a.id === EXTRA ? { ...a, iconPath: '/home/assets/icons/netflix.svg' } : a) });
    await library();
    await current.waitForFunction(id => { const row = document.querySelector('[data-action="apps.open.' + id + '"]'); const img = row && row.querySelector('img'); return img && img.complete && img.naturalWidth > 0; }, EXTRA);
    check('Unbranded installed app uses its native icon', await current.evaluate(id => { const img = document.querySelector('[data-action="apps.open.' + id + '"] img'); return img && getComputedStyle(img).display !== 'none' && img.parentNode.classList.contains('has-native-icon'); }, EXTRA));
    current.__expectedFailures.push('/missing-native-icon.png');
    await current.evaluate(id => { __tv.catalog.find(a => a.id === id).iconPath = '/home/assets/icons/missing-native-icon.png'; }, EXTRA);
    await library();
    await current.waitForFunction(id => { const img = document.querySelector('[data-action="apps.open.' + id + '"] img'); return img && img.src.includes('/missing-native-icon.png') && img.complete; }, EXTRA);
    const fallback = await current.evaluate(id => {
      const row = document.querySelector('[data-action="apps.open.' + id + '"]'), mark = row.querySelector('.native-icon'), img = mark && mark.querySelector('img');
      return { html: row.innerHTML, src: img && img.src, imageDisplay: img && getComputedStyle(img).display, initialsVisibility: mark && getComputedStyle(mark.firstChild).visibility, complete: img && img.complete, width: img && img.naturalWidth, text: row.textContent };
    }, EXTRA);
    check('Failed native icon leaves readable initials and app name', fallback.imageDisplay === 'none' && fallback.initialsVisibility === 'visible' && fallback.text.includes('Family'), fallback);
  });
  await run('Catalogue response after closing and reopening', async () => {
    await page();
    await current.evaluate(() => { __tv.holdCatalog = true; });
    await act('util.apps'); await nav('back'); await act('util.apps');
    const count = await current.evaluate(() => __tv.pending.length);
    check('Concurrent catalogue entry is coalesced', count === 1, count);
    await current.evaluate(() => { __tv.holdCatalog = false; __tv.pending.shift().ok(__tv.catalog); });
    await current.waitForFunction(() => !ShoreQA.state().catalog.loading);
    check('Delayed catalogue safely fills reopened view', (await call('where')).view === 'apps' && (await state()).catalog.ids.includes(EXTRA) && (await call('where')).focusCount === 1);
  });
  await run('Immediate edits, undo, move cancellation and limits', async () => {
    await page(); await editor();
    const start = (await state()).dock;
    await remove('netflix');
    check('Remove persists membership and keeps installation', !(await stored()).dock.includes('netflix') && (await current.evaluate(() => __tv.catalog.some(a => a.id === 'org.tizen.netflix-app'))));
    check('Focus follows removal into addable apps', (await state()).focusAction === 'editor.add.netflix', (await state()).focusAction);
    await nav('ok'); check('Second OK restores same position', same((await stored()).dock, start));
    await remove('netflix'); await act('editor.undo'); check('Undo persists previous membership', same((await stored()).dock, start));
    await act('editor.move.netflix'); await nav('down'); check('Unfinished move does not write', same((await stored()).dock, start));
    await nav('back'); check('Back cancels unfinished move', same((await state()).dock, start));
    await act('editor.move.netflix'); await nav('down', 'ok');
    const moved = start.slice(); [moved[1], moved[2]] = [moved[2], moved[1]];
    check('Placed move persists immediately', same((await stored()).dock, moved));
    await act('editor.add.' + EXTRA); check('Nine-app cap prevents addition', (await state()).dock.length === 9 && !(await state()).dock.includes(EXTRA));
    await remove('stremio'); await act('editor.add.' + EXTRA);
    check('Native app can be pinned with stable ID', (await stored()).dock.includes(EXTRA) && (await state()).dock.length === 9);
    check('Native pin retains readable metadata for failed discovery', (await stored()).appRecords.some(a => a.id === EXTRA && a.name === UNSAFE_NAME));
    await current.reload(); await ready(); check('Native pin survives reload', (await state()).dock.includes(EXTRA));
    await editor(); const ids = (await state()).dock;
    for (const id of ids.slice(1)) await remove(id);
    await remove(ids[0]); check('Last Home app cannot be removed', same((await state()).dock, [ids[0]]) && same((await stored()).dock, [ids[0]]));
    check('Editor has no Save action', !(await current.locator('#stage').innerText()).match(/\bSave\b/));
  });
  await run('Actual storage failures are atomic', async () => {
    await page(); await editor(); const before = await stored();
    await current.evaluate(() => { window.__failWrites = true; }); await remove('netflix');
    check('Failed removal changes neither committed state nor storage', same((await state()).dock, before.dock) && same(await stored(), before));
    check('Failed write gives visible feedback', /not saved|couldn.t save|tries again/i.test(await current.locator('#stage').innerText()));
    await current.evaluate(() => { window.__failWrites = false; }); await nav('ok');
    check('Retry commits through same action', !(await stored()).dock.includes('netflix'));
    await scene('home'); const old = await state(), oldStored = await stored();
    await current.evaluate(() => { window.__failWrites = true; }); await call('look', { bg: old.look.bg === 'light' ? 'dark' : 'light' });
    await current.waitForFunction(() => !ShoreQA.state().pending);
    check('Failed appearance write keeps display and preferences', (await state()).look.bg === old.look.bg && same(await stored(), oldStored));
  });
  await run('Appearance axes, fonts, scaling and matching materials', async () => {
    await page();
    for (const bg of ['dark', 'light', 'photo']) for (const layout of ['list', 'dock']) for (const focus of ['type', 'glass']) {
      await look({ bg, layout, focus }); const s = await state();
      check('Independent axes ' + [bg, layout, focus].join('/'), s.look.bg === bg && s.look.layout === layout && s.look.focus === focus && s.shown.bg === bg, s.look);
    }
    for (const axis of ['apps', 'controls']) for (const value of ['icons', 'both', 'text']) { await look({ [axis]: value }); check(axis + ' ' + value + ' persists', (await state()).look[axis] === value); }
    await look({ bg: 'photo', layout: 'dock', focus: 'glass', apps: 'both', controls: 'icons' });
    for (const material of ['soft', 'frost', 'tint']) { await look({ material }); check(material + ' matches displayed bundle', (await state()).shown.material === material && (await state()).look.material === material); }
    const fonts = (await state()).fonts.available; check('Font catalogue includes default', fonts.includes('manrope'));
    for (const font of fonts) {
      await look({ font }); check('Font ' + font + ' settles', (await state()).look.font === font && (await state()).shown.font === font);
      if (font === 'newsreader') {
        for (const layout of ['list', 'dock']) for (const controls of ['icons', 'both', 'text']) {
          await look({ layout, controls });
          const wrong = await current.evaluate(() => [...document.querySelectorAll('.home .clock, .home .u, .home .u-label, .home .ph-name, .home .tile .label, .home .app-focus-name, .home .util-focus-label, .home .wall-keep')].filter(e => !/Newsreader/.test(getComputedStyle(e).fontFamily)).map(e => ({ cls: e.className, font: getComputedStyle(e).fontFamily })));
          check('Newsreader covers Home text ' + layout + '/' + controls, wrong.length === 0, wrong);
        }
      }
    }
    await look({ font: 'manrope' });
    for (const wall of walls) { await look({ wall: wall.id }); check('Wallpaper ' + wall.id + ' has matching bundle', (await state()).shown.wall === wall.id && (await state()).wallpaper === wall.id); }
    for (const layout of ['list', 'dock']) for (const width of [1920, 1280]) {
      await current.setViewportSize({ width, height: width * 9 / 16 }); await look({ layout });
      await current.waitForFunction(w => Math.abs(document.getElementById('stage').getBoundingClientRect().width - w) < 1, width);
      const g = await current.evaluate(() => { const b = document.getElementById('stage').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, focus: ShoreQA.where().focusCount }; });
      check(layout + ' fits ' + width + ' with one focus', Math.abs(g.x) < 1 && Math.abs(g.y) < 1 && Math.abs(g.width - width) < 1 && Math.abs(g.height - width * 9 / 16) < 1 && g.focus === 1, g);
      await current.screenshot({ path: out + 'production-' + layout + '-' + width + '.jpg', quality: 90 });
    }
    check('No live blur/backdrop filters', (await noLiveFilters()).length === 0, await noLiveFilters());
    check('No prototype lab controls in production', await current.evaluate(() => !document.querySelector('[data-lab], #lab, #side') && !document.querySelector('script[src*="prototype"]')));
    const before = (await state()).look; await current.reload(); await ready(); check('Appearance survives reload', same((await state()).look, before));
  });
  await run('Frame-rate overlay', async () => {
    await page();
    const taken = () => current.evaluate(() => { const k = __tv.keys.filter(x => /0$/.test(x)); return k.length > 0 && k[k.length - 1] === '+0'; });
    check('Home leaves the 0 key to the TV', !(await taken()), await current.evaluate(() => __tv.keys));
    await scene('settings');
    check('Settings takes the 0 key for the overlay', await taken(), await current.evaluate(() => __tv.keys));
    check('QA exposes the frame-rate switch', await current.evaluate(() => typeof ShoreQA.fps === 'function'));
    for (let i = 0; i < 5; i++) await current.keyboard.press('Digit0');
    const overlay = current.locator('#fpsOverlay');
    await current.waitForFunction(() => /^\d+ fps · lowest \d+ \(10 s\)$/.test((document.getElementById('fpsOverlay') || {}).textContent || ''), null, { timeout: 2500 });
    check('Five presses of 0 on Settings show the frame rate', await overlay.isVisible());
    check('The overlay never takes pointer or layout space', await current.evaluate(() => { const s = getComputedStyle(document.getElementById('fpsOverlay')); return s.pointerEvents === 'none' && (s.position === 'fixed' || s.position === 'absolute'); }));
    for (let i = 0; i < 5; i++) await current.keyboard.press('Digit0');
    check('Five more presses hide it', !(await overlay.isVisible()));
    await nav('back'); for (let i = 0; i < 5; i++) await current.keyboard.press('Digit0');
    check('Presses of 0 away from Settings do nothing', !(await overlay.isVisible()));
    check('Leaving Settings gives the 0 key back', !(await taken()), await current.evaluate(() => __tv.keys));
    await group('screen');
    check('Screen offers a Frame rate switch for remotes without number keys', (await call('actions')).includes('choice.fps.on'), await call('actions'));
    await act('choice.fps.on');
    await current.waitForFunction(() => /fps/.test((document.getElementById('fpsOverlay') || {}).textContent || ''), null, { timeout: 2500 });
    check('Frame rate On shows the overlay', await overlay.isVisible());
    await act('choice.fps.off');
    check('Frame rate Off hides it', !(await overlay.isVisible()));
  });
  await run('Media sign-in', async () => {
    let polls = 0;
    const json = body => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });
    await page({}, async p => {
      await p.route(/^http:\/\/(jf|seerr|down)\.test/, route => {
        const u = new URL(route.request().url()), m = route.request().method();
        if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
        if (u.hostname === 'down.test') return route.fulfill({ status: 503, body: '' });
        const routes = {
          '/System/Info/Public': { ServerName: 'home' },
          '/QuickConnect/Initiate': { Secret: 's1', Code: '123456' },
          '/Users/AuthenticateWithQuickConnect': { AccessToken: 't1', User: { Id: 'u1', Name: 'Sam' } },
          '/api/v1/status': { version: '3.5.2' },
          '/api/v1/auth/me': { id: 1 }
        };
        if (u.pathname === '/QuickConnect/Connect') return route.fulfill(json({ Authenticated: ++polls >= 2 }));
        return route.fulfill(json(routes[u.pathname] || {}));
      });
    });
    current.__expectedFailures.push('down.test');
    await scene('settings');
    const overview = async () => current.locator('[data-action="settings.group.media"]').innerText();
    check('Settings lists Media, off at first', /Media\s+Off/.test(await overview()), await overview());
    await act('settings.group.media');
    const typeInto = async (action, text) => {
      await act(action);
      const input = current.locator('#textEntry input');
      await input.waitFor({ state: 'visible' });
      await input.fill(text); await input.press('Enter');
      await current.locator('#textEntry').waitFor({ state: 'hidden' });
    };
    await typeInto('media.jfServer', 'down.test:8096');
    await current.waitForFunction(() => /Couldn.t reach that server/.test(document.getElementById('stage').innerText));
    check('An unreachable address is reported and not saved', (await current.evaluate(() => CleanFrameMedia.state().jellyfin)) === 'off');
    await typeInto('media.jfServer', 'jf.test:8096');
    await current.waitForFunction(() => CleanFrameMedia.state().jellyfin === 'signed-out');
    check('The Jellyfin address is shown normalised', /http:\/\/jf\.test:8096/.test(await current.locator('#stage').innerText()));
    await act('media.jfSignIn');
    await current.waitForFunction(() => /123456/.test(document.getElementById('stage').innerText));
    check('Sign in shows the Quick Connect code', true);
    await current.waitForFunction(() => /Signed in as Sam/.test(document.getElementById('stage').innerText), null, { timeout: 8000 });
    await typeInto('media.seerrServer', 'seerr.test:5055');
    await current.waitForFunction(() => CleanFrameMedia.state().seerr === 'signed-out');
    await typeInto('media.seerrKey', 'key-1');
    await current.waitForFunction(() => CleanFrameMedia.state().seerr === 'signed-in');
    await nav('back');
    check('Overview shows both services', /Media\s+Jellyfin and Seerr/.test(await overview()), await overview());
    await current.reload(); await ready(); await scene('settings');
    check('Sign-in survives a restart', /Jellyfin and Seerr/.test(await overview()));
  });
  await run('Media line', async () => {
    const json = body => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });
    const signedIn = JSON.stringify({ jf: {}, seerr: { url: 'http://seerr.test:5055', key: 'k' } });
    const film = i => ({ id: 10 + i, mediaType: 'movie', title: 'A Very Long Film Title Number ' + i + ' That Keeps Going Well Past The Edge Of The Line', releaseDate: '2024-05-01', voteAverage: 7.94 });
    const setup = signed => async p => {
      if (signed) await p.addInitScript(v => { localStorage.setItem('cf.media.v1', v); localStorage.removeItem('cf.media.peek.v2'); }, signedIn);
      await p.route(/^http:\/\/seerr\.test/, route => {
        const u = new URL(route.request().url());
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
        if (u.pathname === '/api/v1/discover/trending') return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: '' });
        const r = { '/api/v1/settings/public': { discoverRegion: 'CA' }, '/api/v1/watchproviders/movies': [{ id: 8, name: 'Netflix' }],
          '/api/v1/discover/movies': { results: [0, 1, 2].map(film) }, '/api/v1/discover/tv': { results: [] } }[u.pathname];
        return route.fulfill(json(r || {}));
      });
    };
    const dockBox = () => current.evaluate(() => { const b = document.querySelector('.dock').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; });
    await page({}, setup(false)); await scene('home');
    const plain = await dockBox();
    await current.waitForTimeout(600);
    check('No line while Media is off', !(await current.locator('#mediaLine.is-on').count()));
    await closePage();
    await page({}, setup(true)); await scene('home');
    current.__expectedFailures.push('/api/v1/discover/trending');
    await current.waitForFunction(() => document.querySelector('#mediaLine.is-on'), null, { timeout: 4000 });
    const text = await current.evaluate(() => [...document.querySelectorAll('#mediaLine > *')].map(e => e.textContent));
    check('The focused streaming app shows one of its popular titles', text[0] === 'Popular on Netflix' && /^A Very Long Film Title Number \d/.test(text[1]) && text[2] === '★ 7.9 · 2024 · Film', text);
    { const lines = await current.evaluate(() => [...document.querySelectorAll('#mediaLine > *')].map(e => [Math.round(e.getBoundingClientRect().height), parseFloat(getComputedStyle(e).lineHeight), getComputedStyle(e).whiteSpace])); check('Each line stays on one line', lines.every(([h, lh, ws]) => h <= lh + 1 && ws === 'nowrap'), lines); }
    check('The line never moves the dock', same(await dockBox(), plain), { plain, now: await dockBox() });
    const stremio = (await call('actions')).find(a => a === 'home.app.stremio');
    if (stremio) { await nav('left'); while ((await state()).focusAction !== 'home.app.stremio' && (await state()).focusAction?.startsWith('home.app.')) await nav('left'); }
    await current.waitForTimeout(700);
    check('A failed request shows no line', !(await current.locator('#mediaLine.is-on').count()), await current.evaluate(() => document.getElementById('mediaLine').textContent));
    await scene('settings');
    check('The line is hidden behind Settings', !(await current.locator('#mediaLine').isVisible()) || !(await current.locator('#mediaLine.is-on').count()));
  });
  await run('Media line rotates and opens in Moonfin', async () => {
    const json = body => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });
    const films = [{ id: 1, mediaType: 'movie', title: 'First Film', releaseDate: '2024-01-01' }, { id: 2, mediaType: 'movie', title: 'Owned Film', releaseDate: '2023-01-01', mediaInfo: { status: 5, jellyfinMediaId: 'jf1' } },
      { id: 3, mediaType: 'movie', title: 'Third Film', releaseDate: '2022-01-01' }];
    // Moonfin sits at the end of the dock, as an app added from All Apps does.
    await page({ seed: baseline({ dock: PRIMARY.concat('moonfin'), appRecords: [{ id: 'moonfin', appId: 'MoonfinApp.moonfin', name: 'Moonfin' }] }) }, async p => {
      await p.addInitScript(() => {
        localStorage.setItem('cf.media.v1', JSON.stringify({ jf: {}, seerr: { url: 'http://seerr.test:5055', key: 'k' } })); localStorage.removeItem('cf.media.peek.v2');
      });
      await p.route(/^http:\/\/seerr\.test/, route => {
        const u = new URL(route.request().url());
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
        return route.fulfill(json({ '/api/v1/settings/public': { discoverRegion: 'CA' }, '/api/v1/watchproviders/movies': [{ id: 8, name: 'Netflix' }],
          '/api/v1/discover/movies': { results: films }, '/api/v1/discover/tv': { results: [] }, '/api/v1/discover/trending': { results: films } }[u.pathname] || {}));
      });
    });
    await scene('home');
    const title = () => current.evaluate(() => document.querySelector('#mediaLine.is-on .ml-title')?.textContent || '');
    await current.waitForFunction(() => document.querySelector('#mediaLine.is-on'), null, { timeout: 4000 });
    const app = (await state()).focusAction, first = await title();
    check('Unfocused, the arrows stay faint', await current.evaluate(() => [...document.querySelectorAll('#mediaLine .ml-dots .ml-arrow')].every(x => +getComputedStyle(x).opacity < 1)));
    check('QA can step the line', await current.evaluate(() => typeof ShoreQA.mediaNext === 'function'));
    await current.evaluate(() => ShoreQA.mediaNext());
    const second = await title();
    check('The line moves on to another title', second && second !== first, [first, second]);
    const before = await title();
    await current.waitForFunction(t => document.querySelector('#mediaLine.is-on .ml-title')?.textContent !== t, before, { timeout: 4500 });
    check('On its own the line slides on within 3 s', await title() !== before);
    await nav('right'); await nav('left');
    await current.waitForFunction(() => document.querySelector('#mediaLine.is-on'));
    const second2 = await title();
    await nav('right'); await nav('left');
    await current.waitForFunction(() => document.querySelector('#mediaLine.is-on'));
    check('Coming back to the app shows the next title', (await state()).focusAction === app && (await title()) !== second2, [second2, await title()]);
    for (let i = 0; i < 3 && (await title()) !== 'Owned Film'; i++) await current.evaluate(() => ShoreQA.mediaNext());
    check('A title you own offers Open in Moonfin', await current.locator('#mediaLine .ml-req').textContent() === 'Open in Moonfin');
    await nav('up');
    check('Up from the app reaches Open', (await state()).focusAction === 'home.open', await call('where'));
    await current.evaluate(() => ShoreQA.mediaNext());
    check('The line holds still while its button has focus', await title() === 'Owned Film');
    await nav('right');
    check('Right on the line steps to the next title', await title() !== 'Owned Film');
    await nav('left');
    check('Left steps back', await title() === 'Owned Film');
    await current.waitForTimeout(300);   // the arrows fade up over 160 ms
    const arrows = await current.evaluate(() => {
      const a = [...document.querySelectorAll('#mediaLine .ml-dots .ml-arrow')]; return a.length === 2 && a.every(x => getComputedStyle(x).opacity === '1') || JSON.stringify([a.length, a.map(x => getComputedStyle(x).opacity), document.getElementById('mediaLine').className]);
    });
    check('Arrows either side of the dots say left and right step through titles', arrows === true, arrows);
    check('Dots show how many titles there are and which is shown', await current.evaluate(() => { const d = [...document.querySelectorAll('#mediaLine .ml-dots i')]; return d.length === 3 && d.filter(x => x.className === 'is-on').length === 1; }));
    await nav('ok');
    await current.waitForFunction(() => __tv.calls.some(c => c.method === 'launchAppControl'));
    const sent = await current.evaluate(() => { const c = __tv.calls.find(x => x.method === 'launchAppControl'); const d = c.control.data.find(x => x.key === 'PAYLOAD'); return { id: c.id, op: c.control.operation, payload: JSON.parse(JSON.parse(d.value[0]).values) }; });
    check('OK opens that title in Moonfin', sent.id === 'MoonfinApp.moonfin' && sent.payload.id === 'jf1' && sent.payload.type === 'movie', sent);
  });
  await run('Ambient library from Jellyfin', async () => {
    const jpg = readFileSync(root + 'app/assets/wallpapers/alpine-thumb.jpg');
    const entry = i => ({ id: 'jf-m' + i, name: 'Film ' + i, src: 'http://jf.test:8096/Items/m' + i + '/Images/Backdrop?maxWidth=1920', glass: 'http://jf.test:8096/Items/m' + i + '/Images/Backdrop?maxWidth=48',
      accent: '#817365', library: 'jellyfin', remote: true, tone: 'dark', ut: { tr: 'dark', br: 'dark' }, caption: { title: 'Film ' + i, meta: '2020 · Film' } });
    const seed = signed => async p => {
      await p.addInitScript(([signed, cache]) => {
        localStorage.setItem('cf.media.v1', JSON.stringify(signed ? { jf: { url: 'http://jf.test:8096', token: 't', userId: 'u1', deviceId: 'd' }, seerr: {} } : { jf: {}, seerr: {} }));
        localStorage.setItem('cf.media.backdrops.v1', JSON.stringify({ at: Date.now(), list: cache }));
      }, [signed, [0, 1, 2, 3, 4].map(entry)]);
      await p.route(/^http:\/\/jf\.test/, route => route.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: jpg }));
    };
    await page({}, seed(true));
    await group('background'); await act('choice.bg.ambient');
    await current.waitForFunction(() => !ShoreQA.state().pending);
    await act('background.library');
    check('Your library is offered next to the bundled libraries', (await call('actions')).includes('choice.lib.jellyfin'), await call('actions'));
    check('It is called Your library', /Your library/.test(await current.locator('#stage').innerText()));
    await act('choice.lib.jellyfin');
    await current.waitForFunction(() => !ShoreQA.state().pending && /^jf-/.test(ShoreQA.state().shown.wall), null, { timeout: 8000 });
    check('Choosing Library shows one of your backdrops', /^jf-m\d$/.test((await state()).shown.wall));
    await nav('back'); await nav('back'); await scene('home');
    const cap = current.locator('#ambientCaption');
    await cap.waitFor({ state: 'visible' });
    check('The backdrop is captioned with its title', /^Film \d · 2020 · Film$/.test(await cap.textContent()), await cap.textContent());
    const box = await cap.evaluate(e => { const b = e.getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect(); return { right: (s.right - b.right) * 1920 / s.width, bottom: (s.bottom - b.bottom) * 1920 / s.width }; });
    check('The caption sits bottom-right, clear of the dock', Math.abs(box.right - 140) < 2 && box.bottom >= 30 && box.bottom <= 60, box);
    await scene('settings'); await act('settings.group.media'); await act('media.jfSignOut');
    await current.waitForFunction(() => !ShoreQA.state().pending && !/^jf-/.test(ShoreQA.state().shown.wall), null, { timeout: 8000 });
    check('Signing out moves off your backdrops at once', !/^jf-/.test((await state()).shown.wall), (await state()).shown);
    check('Signing out sets the library back to All', (await stored()).ambientLib === 'all', (await stored()).ambientLib);
    await group('background'); await act('background.library');
    check('Signing out stops offering Your library', !(await call('actions')).includes('choice.lib.jellyfin'), await call('actions'));
    await closePage();
    await page({}, seed(false));
    check('Signed out, Library is not offered', !(await current.evaluate(() => ShoreQA.state())).shown.wall.startsWith('jf-'));
    await closePage();
    await page({ seed: { version: 2, look: { bg: 'ambient' }, ambientLib: 'jellyfin', dock: [] } }, async p => {
      await p.addInitScript(() => {
        localStorage.setItem('cf.media.v1', JSON.stringify({ jf: { url: 'http://jf.test:8096', token: 't', userId: 'u1', deviceId: 'd' }, seerr: {} }));
        localStorage.removeItem('cf.media.backdrops.v1');
      });
      await p.route(/^http:\/\/jf\.test/, route => route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' }));
    });
    current.__expectedFailures.push('jf.test');
    check('Signed in, a library choice survives a start before its photos arrive', (await stored()).ambientLib === 'jellyfin', (await stored()).ambientLib);
  });
  await run('Returning while the library waits', async () => {
    await page({ initiallyHidden: true }, p => p.addInitScript(() => {
      localStorage.setItem('cf.media.v1', JSON.stringify({ jf: { url: 'http://jf.test:8096', token: 't', userId: 'u1', deviceId: 'd' }, seerr: {} }));
      window.__updateChecks = 0;
      Object.defineProperty(window, 'CleanFrameUpdater', { configurable: true, get: () => ({ checkNow() { window.__updateChecks++; } }), set() {} });
    }));
    await current.route(/^http:\/\/jf\.test/, route => route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' }));
    current.__expectedFailures.push('jf.test');
    await current.waitForTimeout(4500);   // the library refresh comes due while hidden, so it waits
    await current.evaluate(() => window.__setHidden(false));
    check('Coming back still does the usual return work', await current.evaluate(() => window.__updateChecks) === 1, await current.evaluate(() => window.__updateChecks));
  });
  await run('Ambient art', async () => {
    const jpg = readFileSync(root + 'app/assets/wallpapers/alpine-thumb.jpg');
    await page({}, async p => p.route(/commons\.wikimedia\.org/, route => route.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: jpg })));
    current.__expectedFailures.push('wikimedia.org');
    await group('background'); await act('choice.bg.ambient');
    await current.waitForFunction(() => !ShoreQA.state().pending);
    await act('background.library');
    check('Art is offered as a library', (await call('actions')).includes('choice.lib.art'));
    await act('choice.lib.art');
    await current.waitForFunction(() => !ShoreQA.state().pending && /^art-/.test(ShoreQA.state().shown.wall), null, { timeout: 8000 });
    const shown = await current.evaluate(() => (window.CleanFrameAmbientArt || []).find(w => w.id === ShoreQA.state().shown.wall));
    check('An art work is shown', !!shown, (await state()).shown);
    await scene('home');
    const look = await current.evaluate(() => ({ fit: getComputedStyle(document.getElementById('photo')).objectFit, bg: getComputedStyle(document.getElementById('bg')).backgroundImage, cap: document.getElementById('ambientCaption').textContent }));
    check('A work that is not 16:9 is shown whole over its own blur', shown.fit === 'contain' ? look.fit === 'contain' && look.bg.includes('width=48') : look.fit === 'cover', { fit: shown.fit, look });
    check('The caption names the work, the painter and the museum', look.cap === [shown.caption.title, shown.caption.meta, shown.caption.place].filter(Boolean).join(' · '), look.cap);
  });
  await run('Request from the media line', async () => {
    const posts = [];
    const json = body => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });
    await page({}, async p => {
      await p.addInitScript(() => { localStorage.setItem('cf.media.v1', JSON.stringify({ jf: {}, seerr: { url: 'http://seerr.test:5055', key: 'k' } })); localStorage.removeItem('cf.media.peek.v2'); });
      await p.route(/^http:\/\/seerr\.test/, route => {
        const r = route.request(), u = new URL(r.url());
        if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
        if (u.pathname === '/api/v1/request') { posts.push(JSON.parse(r.postData())); return route.fulfill({ ...json({ id: 1 }), status: 201 }); }
        const disney = u.searchParams.get('watchProviders') === '337';
        return route.fulfill(json({ '/api/v1/settings/public': { discoverRegion: 'CA' }, '/api/v1/watchproviders/movies': [{ id: 8, name: 'Netflix' }, { id: 337, name: 'Disney Plus' }],
          '/api/v1/discover/movies': { results: [{ id: disney ? 771 : 693134, mediaType: 'movie', title: disney ? 'Home Alone' : 'Dune: Part Two', releaseDate: '2024-02-27', voteAverage: 8.1, mediaInfo: disney ? { status: 5 } : null }] },
          '/api/v1/discover/tv': { results: [] } }[u.pathname] || {}));
      });
    });
    await scene('home');
    await current.waitForFunction(() => /Dune/.test(document.getElementById('mediaLine').textContent) && document.querySelector('#mediaLine.is-on'), null, { timeout: 4000 });
    await nav('up');
    check('Up from the app reaches Request first', (await state()).focusAction === 'home.request' && (await call('where')).focusCount === 1, await call('where'));
    await nav('ok');
    check('OK asks before requesting', (await state()).view === 'message' && /Dune: Part Two/.test(await current.locator('#stage').innerText()));
    await nav('ok');
    check('Cancel is the first choice and requests nothing', posts.length === 0 && (await state()).view === 'home');
    await nav('ok'); await nav('right'); await nav('ok');
    await current.waitForFunction(() => /Requested/.test(document.getElementById('mediaLine').textContent));
    check('Request sends the title to Seerr', posts.length === 1 && posts[0].mediaId === 693134 && posts[0].mediaType === 'movie', posts);
    await nav('down'); await nav('up');
    check('A requested title is not offered again', (await state()).focusAction !== 'home.request', await call('where'));
    await nav('down'); await nav('right');
    await current.waitForFunction(() => /Home Alone/.test(document.getElementById('mediaLine').textContent));
    await nav('up');
    check('A title you already have offers no Request', (await state()).focusAction !== 'home.request', await call('where'));
  });
  await run('Dim and clock screensaver', async () => {
    const dim = () => current.evaluate(() => { const e = document.getElementById('dimLayer'); return e ? Math.round(parseFloat(getComputedStyle(e).opacity) * 100) / 100 : 0; });
    await page();
    check('Saved settings from before Dim start with no dimming', (await state()).committed.dim === 'off' && await dim() === 0, (await state()).committed.dim);
    await group('screen');
    const actions = await call('actions');
    check('Dim offers Off, Low, Medium, High and Automatic', ['off', 'low', 'medium', 'high', 'auto'].every(v => actions.includes('choice.dim.' + v)), actions);
    await act('choice.dim.high'); await scene('home'); await current.waitForTimeout(700);
    check('High dims Home', await dim() === 0.6, await dim());
    await scene('settings'); await current.waitForTimeout(700);
    check('Settings sheets are never dimmed', await dim() === 0, await dim());
    await current.reload(); await ready(); await scene('home'); await current.waitForTimeout(700);
    check('Dim survives a restart', await dim() === 0.6);
    await closePage();
    for (const [hour, want] of [[23, 0.45], [8, 0]]) {
      await page({ seed: baseline({ dim: 'auto' }) }, p => p.clock.setFixedTime(new Date(2026, 11, 1, hour, 0)));
      await current.waitForTimeout(700);
      check('Automatic at ' + hour + ':00 dims to ' + want, await dim() === want, await dim());
      await closePage();
    }
    await page();
    await group('screen'); await act('choice.saver.clock'); await scene('home');
    await act('util.art');
    await current.waitForFunction(() => document.documentElement.classList.contains('screensaver'));
    const saver = current.locator('#clockSaver');
    check('The clock screensaver shows the time', await saver.isVisible() && /^\d{1,2}:\d{2}$/.test((await saver.locator('.cs-time').textContent()).trim()));
    const at = () => current.evaluate(() => getComputedStyle(document.querySelector('#clockSaver .cs-clock')).transform);
    const before = await at();
    await current.evaluate(() => ShoreQA.saverStep()); await current.waitForTimeout(1400);
    const after = await at(), m = after.match(/matrix\(1, 0, 0, 1, (-?[\d.]+), (-?[\d.]+)\)/);
    check('Each minute the clock moves within a 160 px box, with a transform', after !== before && !!m && Math.abs(+m[1]) <= 80 && Math.abs(+m[2]) <= 80, { before, after });
    await current.keyboard.press('ArrowDown');
    await current.waitForFunction(() => !document.documentElement.classList.contains('screensaver'));
    check('Any key ends the clock screensaver', !(await saver.isVisible()));
  });
  await run('Clock screensaver rests everything behind it', async () => {
    await page({ seed: baseline({ mode: '5', saver: 'clock' }) });
    check('Rotation runs on Home', (await state()).rotation.active === true, (await state()).rotation);
    await current.evaluate(() => { window.__sync = []; const a = window.CleanFrameAerial, s = a.sync; a.sync = function (on) { window.__sync.push(!!on); return s.apply(a, arguments); }; });
    await act('util.art');
    await current.waitForFunction(() => document.documentElement.classList.contains('screensaver'));
    check('Rotation pauses under the clock screensaver', (await state()).rotation.active === false, (await state()).rotation);
    check('Aerial is never started for the clock', !(await current.evaluate(() => window.__sync.some(Boolean))), await current.evaluate(() => window.__sync));
    await current.keyboard.press('Digit0');
    await current.waitForFunction(() => !document.documentElement.classList.contains('screensaver'));
    check('Any key, even 0, wakes it', true);
    await closePage();
    // The Aerial background fetches its own clip while the page opens; the preview can't reach it.
    await page({ seed: baseline({ bg: 'video', saver: 'clock' }) }, async p => { p.__expectedFailures.push('sylvan.apple.com'); });
    await current.evaluate(() => { window.__sync = []; const a = window.CleanFrameAerial, s = a.sync; a.sync = function (on) { window.__sync.push(!!on); return s.apply(a, arguments); }; });
    await act('util.art');
    await current.waitForFunction(() => document.documentElement.classList.contains('screensaver'));
    check('An Aerial background stops under the clock screensaver', (await current.evaluate(() => window.__sync.at(-1))) === false, await current.evaluate(() => window.__sync));
  });
  await run('Expired sign-in', async () => {
    await page({}, p => p.addInitScript(() => { localStorage.setItem('cf.media.v1', JSON.stringify({ jf: { url: 'http://jf.test:8096', token: 't', userId: 'u', deviceId: 'd', expired: true }, seerr: {} })); }));
    await scene('settings');
    check('Settings says Media is signed out', /Media\s+Signed out/.test(await current.locator('[data-action="settings.group.media"]').innerText()), await current.locator('[data-action="settings.group.media"]').innerText());
    await act('settings.group.media');
    check('The Media page offers signing in again', (await call('actions')).includes('media.jfSignIn') && /Sign in again/.test(await current.locator('#stage').innerText()));
  });
  await run('Settings scroll instead of squeezing', async () => {
    await page(); await scene('settings');
    const box = sel => current.evaluate(sel => { const e = document.querySelector(sel), s = document.getElementById('stage').getBoundingClientRect(), k = 1920 / s.width, b = e.getBoundingClientRect();
      return { top: (b.top - s.top) * k, bottom: (b.bottom - s.top) * k, height: b.height * k, bar: e.offsetWidth - e.clientWidth, scroll: e.scrollTop }; }, sel);
    check('Groups keep their full height', (await box('.settings-group')).height >= 111, await box('.settings-group'));
    for (let i = 0; i < 10; i++) await nav('down');
    const list = await box('.settings-overview'), last = await box('.settings-group.is-focus');
    check('Down reaches the last group, scrolled into view above the hint', last.top >= list.top - 1 && last.bottom <= list.bottom + 1 && list.bottom <= 968 && list.scroll > 0, { list, last });
    check('No scrollbar shows', list.bar === 0, list);
    for (let i = 0; i < 10; i++) await nav('up');
    check('Up scrolls back to the top', (await box('.settings-overview')).scroll === 0);
    await closePage();
    await page();
    await group('background'); await act('choice.bg.ambient');
    await current.waitForFunction(() => !ShoreQA.state().pending);
    for (let i = 0; i < 12; i++) await nav('down');
    const rows = await box('.appearance-rows'), focus = await box('.appearance-rows .is-focus');
    check('The last Background row scrolls into view', focus.bottom <= rows.bottom + 1 && rows.bottom <= 1080 && focus.top >= rows.top - 1, { rows, focus, action: (await state()).focusAction });
    check('Its scrollbar is hidden too', rows.bar === 0, rows);
  });
  await run('Settings overview and visible choices', async () => {
    await page(); await scene('settings');
    const expected = ['settings.group.background', 'settings.group.layout', 'settings.group.typography', 'settings.group.focus', 'settings.editor', 'settings.group.screen', 'settings.group.media', 'settings.group.samsung'];
    check('Overview has all eight settings groups', same((await call('actions')).filter(a => expected.includes(a)).sort(), expected.slice().sort()));
    const specs = {
      background: { bg: ['dark', 'light', 'photo', 'ambient', 'video'] },
      layout: { layout: ['list', 'dock'], apps: ['icons', 'both', 'text'], controls: ['icons', 'both', 'text'] },
      typography: { font: (await state()).fonts.available },
      focus: { focus: ['type', 'glass'], material: ['soft', 'frost', 'tint'] }
    };
    for (const [name, axes] of Object.entries(specs)) {
      await group(name);
      const options = await radios(), committed = (await state()).committed;
      for (const [axis, values] of Object.entries(axes)) {
        const rows = options.filter(r => r.action?.startsWith('choice.' + axis + '.'));
        check(name + ' shows every ' + axis + ' choice together', same(rows.map(r => r.action).sort(), values.map(v => 'choice.' + axis + '.' + v).sort()), rows);
        check(axis + ' checked state identifies only the applied choice', same(rows.filter(r => r.checked === 'true').map(r => r.action), ['choice.' + axis + '.' + committed[axis]]), rows);
      }
      check(name + ' detail has no persistent category rail', !(await call('actions')).some(a => a.startsWith('settings.group.')));
      await nav('back');
      check(name + ' Back restores overview category focus', (await state()).view === 'settings' && (await state()).focusAction === 'settings.group.' + name, await call('where'));
    }
    await group('background');
    const backgroundActions = await call('actions');
    check('Photo tools are reachable from Background', backgroundActions.includes('background.wallpaper') && backgroundActions.includes('background.rotation'), backgroundActions);
    await act('background.rotation');
    const rotationRows = await radios();
    check('All five rotation modes are visible together', same(rotationRows.map(r => r.action).sort(), ['fixed', 'open', '5', '15', '60'].map(v => 'rotation.' + v).sort()), rotationRows);
    await nav('back');
    check('Rotation Back restores its Background row', (await state()).settingsGroup === 'background' && (await state()).focusAction === 'background.rotation', await call('where'));
    await group('samsung');
    const samsungActions = await call('actions');
    check('Samsung group shows both native actions', samsungActions.includes('samsung.home') && samsungActions.includes('samsung.settings'));
  });
  await run('Settings focus never changes the applied Home', async () => {
    await page();
    for (const name of ['background', 'layout', 'typography', 'focus', 'samsung']) {
      await group(name); const before = await settingsSnapshot();
      const visited = new Set();
      for (const direction of ['right', 'right', 'down', 'left', 'left', 'down', 'right', 'right', 'down', 'left', 'up', 'up', 'up', 'right']) {
        await nav(direction); visited.add((await state()).focusAction);
        const after = await settingsSnapshot();
        if (!same(after, before)) throw Error(name + ' navigation changed committed state, Home preview or storage: ' + JSON.stringify({ before, after }));
        if ((await call('where')).focusCount !== 1) throw Error(name + ' navigation did not keep one focus');
      }
      check(name + ' arrows browse choices without preview or storage writes', visited.size > 1, [...visited]);
      const firstRadio = (await radios())[0];
      if (firstRadio) {
        await current.locator('[data-action="' + firstRadio.action + '"]').hover();
        check(name + ' pointer hover does not apply a choice', same(await settingsSnapshot(), before));
      }
      await nav('back');
      check(name + ' Back cancels the unconfirmed choice', same(await settingsSnapshot(), before) && (await state()).focusAction === 'settings.group.' + name);
    }
    check('Browsing Samsung does not launch a native app', (await current.evaluate(() => __tv.calls.length)) === 0);
    await group('background'); await act('background.rotation'); const before = await settingsSnapshot();
    await nav('down', 'down', 'up', 'right', 'left');
    check('Rotation arrows do not save a mode', same(await settingsSnapshot(), before));
    await nav('back'); check('Unconfirmed Rotation choice is cancelled', same(await settingsSnapshot(), before) && (await state()).settingsGroup === 'background');
  });
  await run('Settings on-screen Back preserves choice focus', async () => {
    await page(); await group('layout'); const before = await settingsSnapshot();
    const candidate = await unselectedChoice();
    await act('settings.back');
    check('On-screen Back returns to the matching overview category', (await state()).view === 'settings' && (await state()).focusAction === 'settings.group.layout');
    check('On-screen Back keeps unconfirmed choice unapplied', same(await settingsSnapshot(), before));
    await act('settings.group.layout');
    check('Reopening restores the last real choice after on-screen Back', (await state()).focusAction === candidate.action, { expected: candidate.action, actual: (await state()).focusAction });
    await nav('back'); await act('settings.group.layout');
    check('Physical Back also preserves the last real choice', (await state()).focusAction === candidate.action);
  });
  await run('Settings OK applies explicit choices atomically', async () => {
    await page();
    const specs = [
      ['background', 'bg', ['dark', 'light', 'photo']],
      ['layout', 'layout', ['list', 'dock']],
      ['layout', 'apps', ['icons', 'text', 'both']],
      ['layout', 'controls', ['text', 'both', 'icons']],
      ['typography', 'font', (await state()).fonts.available],
      ['focus', 'focus', ['type', 'glass']],
      ['focus', 'material', ['frost', 'tint', 'soft']]
    ];
    for (const [name, axis, values] of specs) {
      await group(name);
      const selected = await settingsSnapshot(); await choice(axis, selected.committed[axis]); await ready();
      check(axis + ' OK on applied choice does not write again', same(await settingsSnapshot(), selected));
      for (const value of values) {
        const before = await settingsSnapshot(); await choice(axis, value); await ready();
        const after = await settingsSnapshot(), rows = await radios();
        const expectedWrites = before.writes + (before.committed[axis] === value ? 0 : 1);
        const untouched = { ...after.committed, [axis]: before.committed[axis] };
        const prefix = { bg: 'bg', layout: 'l', apps: 'a', controls: 'u', focus: 'f', material: 'm', font: 'font' }[axis];
        const shown = !Object.hasOwn(after.shown, axis) || after.shown[axis] === value;
        check(axis + ' OK applies ' + value + ' once', after.committed[axis] === value && shown && after.rendered.includes(prefix + '-' + value) && same(untouched, before.committed) && expectedWrites === after.writes && after.storageAttempts - before.storageAttempts === expectedWrites - before.writes && rows.some(r => r.action === 'choice.' + axis + '.' + value && r.checked === 'true'), { before, after, rows });
      }
      const applied = await settingsSnapshot(); await nav('back');
      check(axis + ' applied choice survives Back', same(await settingsSnapshot(), applied) && (await state()).focusAction === 'settings.group.' + name);
    }
    await group('background'); await act('background.rotation');
    const selected = await settingsSnapshot(); await act('rotation.' + selected.committed.mode);
    check('Rotation OK on applied mode does not write again', same(await settingsSnapshot(), selected));
    for (const value of ['open', '5', '15', '60', 'fixed']) {
      const before = await settingsSnapshot(); await act('rotation.' + value);
      check('Rotation OK applies ' + value + ' once', (await state()).mode === value && (await stored()).mode === value && (await state()).writes === before.writes + 1 && (await radios()).some(r => r.action === 'rotation.' + value && r.checked === 'true'));
    }
    await group('layout'); const before = await settingsSnapshot(), candidate = await unselectedChoice();
    const [, axis, value] = candidate.action.split('.');
    await current.keyboard.down('Enter'); await current.keyboard.down('Enter'); await ready();
    check('Held physical OK applies the focused choice once', (await state()).committed[axis] === value && (await state()).writes === before.writes + 1);
    await current.keyboard.up('Enter');
    await current.keyboard.down('Escape'); await current.keyboard.down('Escape');
    check('Held physical Back closes one settings layer', (await state()).view === 'settings' && (await state()).focusAction === 'settings.group.layout');
    await current.keyboard.up('Escape');
  });
  await run('Settings inactive Material retains its choice', async () => {
    await page(); await look({ material: 'tint' });
    for (const patch of [{ bg: 'dark' }, { bg: 'light' }, { bg: 'photo', layout: 'list', focus: 'type' }]) {
      await look(patch); await group('focus'); const before = await settingsSnapshot();
      const materials = (await radios()).filter(r => r.action.startsWith('choice.material.'));
      check('Material stays visible but inactive for ' + JSON.stringify(patch), materials.length === 3 && materials.every(r => r.disabled) && materials.some(r => r.action === 'choice.material.tint' && r.checked === 'true'), materials);
      const focusBefore = (await state()).focusAction;
      await current.locator('[data-action="choice.material.frost"]').click({ force: true });
      check('Inactive Material ignores pointer focus and application', same(await settingsSnapshot(), before) && (await state()).focusAction === focusBefore);
      await walkEnabledChoices();
      check('Remote navigation skips inactive Material', same(await settingsSnapshot(), before));
      const reason = await current.locator('.setting-reason:visible').allTextContents();
      check('Inactive Material has a visible explanation', reason.some(text => /material/i.test(text) && text.length > 20), reason);
    }
    await look({ bg: 'photo', layout: 'dock', focus: 'glass' }); await group('focus');
    const materials = (await radios()).filter(r => r.action.startsWith('choice.material.'));
    check('Applicable Material restores the remembered selection', materials.every(r => !r.disabled) && materials.some(r => r.action === 'choice.material.tint' && r.checked === 'true'));
  });
  await run('Settings background rows match the background type', async () => {
    await page();
    for (const bg of ['dark', 'light']) {
      await look({ bg }); await group('background');
      check(bg + ' hides the wallpaper and rotation rows',
        await current.locator('[data-action="background.wallpaper"]').count() === 0
        && await current.locator('[data-action="background.rotation"]').count() === 0);
    }
    await look({ bg: 'video' }); await group('background');
    check('Video shows an enabled poster row', await current.locator('[data-action="background.wallpaper"]').getAttribute('aria-disabled') === 'false');
    check('Video hides the rotation row', await current.locator('[data-action="background.rotation"]').count() === 0);
    await look({ bg: 'photo' }); await group('background');
    check('Photo shows enabled wallpaper and rotation rows',
      await current.locator('[data-action="background.wallpaper"]').getAttribute('aria-disabled') === 'false'
      && await current.locator('[data-action="background.rotation"]').getAttribute('aria-disabled') === 'false');
  });
  await run('Settings normalises remembered inactive focus', async () => {
    await page(); await group('focus'); await choice('material', 'tint'); await ready();
    await nav('back'); await act('settings.group.background'); await choice('bg', 'dark'); await ready();
    await nav('back'); await act('settings.group.focus');
    const focus = await focusedChoice();
    check('Inactive remembered Material returns to an enabled focus choice', focus && !focus.disabled && focus.action.startsWith('choice.focus.'), focus);
    check('Changing Background preserves remembered Material', (await state()).look.material === 'tint');
    await look({ bg: 'photo' }); await group('background'); await act('background.rotation'); await act('rotation.fixed');
    await look({ bg: 'dark' }); const before = await settingsSnapshot();
    check('All-inactive Rotation restores its enabled Back action', (await state()).focusAction === 'settings.back');
    const visited = await walkEnabledChoices();
    check('All-inactive Rotation traps focus on its enabled Back action', visited.every(a => a === 'settings.back') && same(await settingsSnapshot(), before), visited);
    await current.locator('[data-action="rotation.5"]').click({ force: true });
    check('Inactive Rotation ignores pointer clicks', (await state()).focusAction === 'settings.back' && same(await settingsSnapshot(), before));
    await nav('back');
    const returned = await focusedChoice();
    check('Rotation Back skips its now-inactive Background row', (await state()).settingsGroup === 'background' && returned && !returned.disabled && returned.action.startsWith('choice.bg.'), returned);
  });
  await run('Settings Back cancels pending assets and late callbacks', async () => {
    await page(); await group('focus'); const before = await settingsSnapshot();
    const held = [], pattern = '**/*-field-frost.jpg';
    let releaseImages;
    const blocked = new Promise(resolve => { releaseImages = resolve; });
    await current.route(pattern, async route => { held.push(route.request().url()); await blocked; await route.continue(); });
    try {
      await choice('material', 'frost'); await current.waitForFunction(() => !!ShoreQA.state().pending);
      check('Pending choice keeps the committed Home and storage', same(await settingsSnapshot(), before));
      await nav('back'); await ready();
      check('Back cancels pending choice and restores category focus', same(await settingsSnapshot(), before) && (await state()).view === 'settings' && (await state()).focusAction === 'settings.group.focus');
      releaseImages();
      await current.waitForLoadState('networkidle');
      check('Late image completion cannot commit a cancelled choice', held.length > 0 && same(await settingsSnapshot(), before) && !(await state()).pending);
    } finally { releaseImages(); await current.unroute(pattern); }
  });
  await run('Settings Back cancels a delayed font choice', async () => {
    await page(); await group('typography'); const before = await settingsSnapshot();
    const held = [], pattern = '**/fonts/newsreader/*';
    let releaseFont;
    const blocked = new Promise(resolve => { releaseFont = resolve; });
    await current.route(pattern, async route => { held.push(route.request().url()); await blocked; await route.continue(); });
    try {
      await choice('font', 'newsreader'); await current.waitForFunction(() => !!ShoreQA.state().pending);
      check('Loading a font keeps applied typography and its checked choice', same(await settingsSnapshot(), before) && (await radios()).some(r => r.action === 'choice.font.manrope' && r.checked === 'true'));
      await nav('back'); await ready();
      check('Back cancels the font choice and restores Typography focus', same(await settingsSnapshot(), before) && (await state()).focusAction === 'settings.group.typography');
      releaseFont(); await current.waitForLoadState('networkidle');
      check('Late font completion cannot apply the cancelled choice', held.length > 0 && same(await settingsSnapshot(), before) && !(await state()).pending);
      await group('typography'); await choice('font', 'newsreader'); await ready();
      check('Cancelled font remains available for a fresh explicit apply', (await state()).look.font === 'newsreader' && (await state()).shown.font === 'newsreader' && (await state()).writes === before.writes + 1);
    } finally { releaseFont(); await current.unroute(pattern); }
  });
  await run('Settings choice failure and explicit retry', async () => {
    await page(); await group('focus'); const original = await settingsSnapshot();
    current.__expectedFailures.push('-field-frost.jpg');
    await current.route('**/*-field-frost.jpg', route => route.abort('failed'));
    await choice('material', 'frost'); await current.waitForFunction(() => !ShoreQA.state().pending);
    check('Failed image keeps the applied radio and Home', same(await settingsSnapshot(), original) && (await radios()).some(r => r.action === 'choice.material.soft' && r.checked === 'true'));
    check('Failed explicit choice exposes Retry', (await call('actions')).includes('settings.retry'));
    await current.unroute('**/*-field-frost.jpg'); await act('settings.retry'); await ready();
    check('Retry applies the same failed choice', (await state()).look.material === 'frost' && (await state()).shown.material === 'frost' && (await state()).writes === original.writes + 1);
    await group('background'); const before = await settingsSnapshot();
    await current.evaluate(() => { __failWrites = true; }); await choice('bg', 'light');
    await current.waitForFunction(() => !ShoreQA.state().pending);
    const failed = await settingsSnapshot();
    check('Failed choice write keeps the committed radio and preview', same(failed.committed, before.committed) && same(failed.shown, before.shown) && failed.stored === before.stored && failed.writes === before.writes && (await radios()).some(r => r.action === 'choice.bg.photo' && r.checked === 'true'));
    await current.evaluate(() => { __failWrites = false; }); await act('settings.retry'); await ready();
    check('Storage Retry applies once through the explicit choice', (await state()).look.bg === 'light' && (await state()).shown.bg === 'light' && (await state()).writes === before.writes + 1);
  });
  await run('Settings choices fit both target viewports', async () => {
    await page();
    for (const width of [1920, 1280]) {
      await current.setViewportSize({ width, height: width * 9 / 16 });
      await current.waitForFunction(w => Math.abs(document.getElementById('stage').getBoundingClientRect().width - w) < 1, width);
      for (const name of ['background', 'layout', 'typography', 'focus', 'samsung', 'rotation']) {
        await group(name === 'rotation' ? 'background' : name);
        if (name === 'rotation') await act('background.rotation');
        const geometry = await current.evaluate(() => {
          const stage = document.getElementById('stage').getBoundingClientRect();
          const actions = ShoreQA.actions();
          return [...document.querySelectorAll('#stage [data-action]')].filter(e => actions.includes(e.getAttribute('data-action')) && e.getClientRects().length).map(e => {
            const r = e.getBoundingClientRect();
            const parts = [...e.querySelectorAll('.setting-name, .setting-tick svg')].map(part => part.getBoundingClientRect());
            const partsFit = parts.every(p => p.x >= r.x - 1 && p.y >= r.y - 1 && p.right <= r.right + 1 && p.bottom <= r.bottom + 1);
            const name = e.querySelector('.setting-name'), tick = e.querySelector('.setting-tick svg');
            const noOverlap = !name || !tick || name.getBoundingClientRect().right <= tick.getBoundingClientRect().left + 1;
            return { action: e.getAttribute('data-action'), inside: r.x >= stage.x - 1 && r.y >= stage.y - 1 && r.right <= stage.right + 1 && r.bottom <= stage.bottom + 1, fits: e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1 && partsFit && noOverlap, width: r.width, height: r.height };
          });
        });
        check(name + ' choices fit ' + width + ' without clipping', geometry.length > 0 && geometry.every(g => g.inside && g.fits) && (await call('where')).focusCount === 1, geometry);
        await current.screenshot({ path: out + 'settings-' + name + '-' + width + '.jpg', quality: 90 });
      }
    }
    check('Settings retains pre-rendered materials without live blur', (await noLiveFilters()).length === 0, await noLiveFilters());
  });
  await run('Wallpaper failure, preview cancellation and lazy loading', async () => {
    await page();
    const resources = await current.evaluate(() => performance.getEntriesByType('resource').map(r => r.name));
    check('No wallpaper thumbnails loaded at startup', !resources.some(u => /-thumb\./.test(u)), resources.filter(u => /thumb/.test(u)));
    await wallpaper();
    const original = (await stored()).wallpaper;
    await nav('down'); await wallpaperSettled(walls[1].id);
    check('Preview leaves saved photo unchanged', (await stored()).wallpaper === original);
    await nav('back'); await ready(); check('Back restores committed photo', (await state()).shown.wall === original);
    check('Wallpaper Back returns to its Background row', (await state()).settingsGroup === 'background' && (await state()).focusAction === 'background.wallpaper');
    await scene('home'); const target = walls.find(w => w.id !== original && w.id !== walls[1].id).id;
    current.__expectedFailures.push('/' + target + '-');
    await current.route('**/*' + target + '-*.jpg', route => route.abort('failed'));
    const before = await stored(); await call('look', { wall: target });
    await current.waitForFunction(() => !ShoreQA.state().pending, null, { timeout: 15000 });
    check('Failed load keeps saved and displayed photo', same(await stored(), before) && (await state()).shown.wall === original);
    await current.unroute('**/*' + target + '-*.jpg'); await look({ wall: target });
    check('Material can recover after failure', (await state()).shown.wall === target);
  });
  await run('Wallpaper child keeps the Settings frame at both sizes', async () => {
    await page();
    for (const width of [1920, 1280]) for (const layout of ['list', 'dock']) {
      await scene('home'); await look({ layout });
      await current.setViewportSize({ width, height: width * 9 / 16 });
      await current.waitForFunction(w => Math.abs(document.getElementById('stage').getBoundingClientRect().width - w) < 1, width);
      await group('background'); const frame = await previewFrame(), before = await wallpaperSaved();
      await act('background.wallpaper');
      await current.waitForFunction(() => ShoreQA.state().view === 'wallpaper');
      const names = await current.locator('.wallpaper-choice .setting-name').allTextContents();
      check(layout + ' Wallpaper shows all fifteen named choices at ' + width, same(names, walls.map(w => w.name)), names);
      check('Wallpaper entry keeps the existing Home frame ' + layout + '/' + width, same(await previewFrame(), frame));
      const first = await wallpaperListGeometry();
      check('Wallpaper list shows about six rows with contained labels ' + layout + '/' + width, first.fullyVisible.length >= 5 && first.fullyVisible.length <= 6 && first.partlyVisible.length <= 7 && first.clippedParts.length === 0 && first.fullyVisible.includes(first.focus) && (await call('where')).focusCount === 1, first);
      await nav('down', 'down'); await wallpaperSettled(walls[2].id);
      check('Browsing preserves saved photo and Settings backdrop ' + layout + '/' + width, same(await wallpaperSaved(), before));
      check('Browsing stays in the same right Home frame ' + layout + '/' + width, same(await previewFrame(), frame));
      check('Applied tick stays separate from preview focus ' + layout + '/' + width, same(await wallpaperApplied(), ['wallpaper.choose.' + before.committed.wall]) && (await state()).focusAction === 'wallpaper.choose.' + walls[2].id && (await state()).shown.wall === walls[2].id && (await call('where')).focusCount === 1);
      await current.screenshot({ path: out + 'wallpaper-' + layout + '-' + width + '.jpg', quality: 90 });
      await nav('back'); await ready();
      check('Wallpaper Back restores its Background row ' + layout + '/' + width, (await state()).settingsGroup === 'background' && (await state()).focusAction === 'background.wallpaper' && (await state()).shown.wall === before.committed.wall && same(await previewFrame(), frame));
    }
  });
  await run('Wallpaper applies in place and Back keeps the latest applied photo', async () => {
    await page(); await wallpaper(); const before = await wallpaperSaved();
    check('Applied wallpaper omits the redundant Apply hint', !/apply.*photo/i.test(await current.locator('#appearanceDesc').innerText()));
    await nav('down'); await wallpaperSettled(walls[1].id);
    check('A browsed photo is not saved by focus', same(await wallpaperSaved(), before));
    check('Unsaved preview explains the OK action', /apply.*photo/i.test(await current.locator('#appearanceDesc').innerText()));
    await nav('ok'); await ready();
    const applied = await wallpaperSaved();
    check('OK applies once while staying inside Wallpaper', (await state()).view === 'wallpaper' && applied.committed.wall === walls[1].id && applied.writes === before.writes + 1 && applied.attempts === before.attempts + 1 && same(await wallpaperApplied(), ['wallpaper.choose.' + walls[1].id]));
    check('Successful apply clears its redundant Apply hint', !/apply.*photo/i.test(await current.locator('#appearanceDesc').innerText()));
    check('Applied photo updates the committed Settings backdrop', applied.backdrop.src.includes('/' + walls[1].id + '-panel.jpg'));
    await nav('ok'); await current.keyboard.down('Enter'); await current.keyboard.down('Enter'); await current.keyboard.up('Enter');
    check('Repeated OK on the applied photo is a no-op', same(await wallpaperSaved(), applied));
    await nav('down'); await wallpaperSettled(walls[2].id); await nav('back'); await ready();
    check('Back after apply restores the latest applied photo', (await state()).shown.wall === walls[1].id && same(await wallpaperSaved(), applied) && (await state()).focusAction === 'background.wallpaper');
    await act('background.wallpaper');
    check('Reopening starts at the applied photo', (await state()).focusAction === 'wallpaper.choose.' + walls[1].id && (await state()).wallpaperPicker.candidate === walls[1].id);
    await current.locator('[data-action="wallpaper.choose.' + walls[3].id + '"]').hover();
    check('Pointer hover does not apply or preview another photo', same(await wallpaperSaved(), applied) && (await state()).shown.wall === walls[1].id);
    await current.locator('[data-action="wallpaper.choose.' + walls[3].id + '"]').click(); await ready();
    check('A pointer row click applies that photo once', (await state()).committed.wall === walls[3].id && (await state()).writes === applied.writes + 1 && (await state()).view === 'wallpaper');
    await act('wallpaper.back'); await ready();
    check('On-screen Wallpaper Back restores Background focus', (await state()).settingsGroup === 'background' && (await state()).focusAction === 'background.wallpaper' && (await state()).shown.wall === walls[3].id);
  });
  await run('Wallpaper navigation is bounded and scrolls the catalogue', async () => {
    await page(); await wallpaper(); const before = await wallpaperSaved();
    await nav('up');
    check('Up from the first wallpaper reaches Back without wrapping', (await state()).focusAction === 'wallpaper.back' && (await state()).shown.wall === walls[0].id);
    check('Back still shows its return hint', /background|return/i.test(await current.locator('#appearanceDesc').innerText()));
    await nav('down');
    check('Down from Back restores the current candidate', (await state()).focusAction === 'wallpaper.choose.' + walls[0].id);
    await nav(...Array(walls.length - 1).fill('down')); await wallpaperSettled(walls.at(-1).id); await wallpaperRowVisible(walls.at(-1).id);
    const end = await wallpaperListGeometry();
    check('Last wallpaper scrolls fully into view', end.fullyVisible.includes('wallpaper.choose.' + walls.at(-1).id) && end.top > 0 && end.clippedParts.length === 0, end);
    await nav('down', 'down');
    check('Down at the catalogue end does not wrap', (await state()).focusAction === 'wallpaper.choose.' + walls.at(-1).id && same(await wallpaperSaved(), before));
    await nav('left'); check('Left from a scrolled row reaches Back', (await state()).focusAction === 'wallpaper.back');
    await nav('right'); check('Right from Back restores the scrolled candidate', (await state()).focusAction === 'wallpaper.choose.' + walls.at(-1).id);
    const top = (await state()).wallpaperPicker.top;
    await nav(...Array(walls.length - 1 - top).fill('up')); await wallpaperSettled(walls[top].id);
    await nav('up'); await wallpaperSettled(walls[top - 1].id);
    check('Up from a scrolled top row continues the catalogue', (await state()).focusAction === 'wallpaper.choose.' + walls[top - 1].id && (await state()).view === 'wallpaper');
    await nav(...Array(top - 1).fill('up')); await wallpaperSettled(walls[0].id); await wallpaperRowVisible(walls[0].id);
    const start = await wallpaperListGeometry();
    check('Returning to the first wallpaper resets scrolling', start.top === 0 && start.fullyVisible.includes('wallpaper.choose.' + walls[0].id), start);
    await nav('up', 'up');
    check('Repeated Up stops at Back with no preference writes', (await state()).focusAction === 'wallpaper.back' && same(await wallpaperSaved(), before));
  });
  await run('Wallpaper rapid browsing debounces work and OK is never lost', async () => {
    await page(); await wallpaper(); const before = await wallpaperSaved();
    const immediate = await current.evaluate(() => {
      const at = performance.now(); ShoreQA.nav('down', 'down', 'down');
      return { at, action: ShoreQA.state().focusAction, shown: ShoreQA.state().shown.wall };
    });
    check('Rapid browsing updates row focus before loading the preview', immediate.action === 'wallpaper.choose.' + walls[3].id && immediate.shown === walls[0].id, immediate);
    await wallpaperSettled(walls[3].id);
    const resources = await current.evaluate(() => performance.getEntriesByType('resource').map(r => ({ name: r.name, start: r.startTime })));
    const latest = resources.find(r => r.name.endsWith('/wallpapers/' + walls[3].id + '.jpg'));
    check('Preview work waits for focus to settle', latest && latest.start - immediate.at >= 100, { delay: latest && latest.start - immediate.at });
    check('Fast skipped rows do not load their full wallpaper bundles', !resources.some(r => [walls[1].id, walls[2].id].some(id => r.name.endsWith('/wallpapers/' + id + '.jpg') || r.name.includes('/materials/' + id + '-'))));
    check('Debounced preview never saves from focus', same(await wallpaperSaved(), before));
    await nav('down', 'ok');
    await current.waitForFunction(id => ShoreQA.state().committed.wall === id && !ShoreQA.state().pending, walls[4].id);
    check('OK during focus debounce applies the current candidate once', (await state()).writes === before.writes + 1 && (await state()).shown.wall === walls[4].id && (await state()).view === 'wallpaper');
  });
  await run('Wallpaper newer previews cancel older queued applies', async () => {
    await page(); await wallpaper(); const before = await wallpaperSaved();
    const first = walls[1].id, latest = walls[2].id, pattern = '**/wallpapers/' + first + '.jpg', held = [];
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    await current.route(pattern, async route => { held.push(route.request().url()); await blocked; await route.continue(); });
    try {
      await nav('down'); await current.waitForFunction(id => ShoreQA.state().pending && ShoreQA.state().pending.target.wall === id, first);
      await nav('ok'); check('OK while loading records one explicit apply request', !!(await state()).wallpaperPicker.applyPending && same(await wallpaperSaved(), before));
      await nav('down'); await wallpaperSettled(latest);
      check('Browsing away cancels the queued apply', !(await state()).wallpaperPicker.applyPending && same(await wallpaperSaved(), before));
      check('Latest preview installs a matching photo and material bundle', Object.values(await wallpaperBundle()).every(src => src.includes('/' + latest)), await wallpaperBundle());
      release(); await current.waitForLoadState('networkidle');
      check('Older completion cannot overwrite or apply the latest preview', held.length > 0 && (await state()).shown.wall === latest && Object.values(await wallpaperBundle()).every(src => src.includes('/' + latest)) && same(await wallpaperSaved(), before));
      await nav('back'); await ready();
      check('Back restores the complete committed bundle after rapid browsing', Object.values(await wallpaperBundle()).every(src => src.includes('/' + before.committed.wall)));
    } finally { release(); await current.unroute(pattern); }
  });
  await run('Wallpaper Back cancels loading and queued applies', async () => {
    await page(); await wallpaper();
    await current.locator('[data-action="wallpaper.choose.' + walls[1].id + '"]').click(); await ready();
    const applied = await wallpaperSaved();
    for (const [index, back] of [[2, 'remote'], [3, 'pointer']]) {
      if ((await state()).view !== 'wallpaper') await act('background.wallpaper');
      const target = walls[index].id, pattern = '**/wallpapers/' + target + '.jpg', held = [];
      let release;
      const blocked = new Promise(resolve => { release = resolve; });
      await current.route(pattern, async route => { held.push(route.request().url()); await blocked; await route.continue(); });
      try {
        await act('wallpaper.choose.' + target);
        await current.waitForFunction(() => !!ShoreQA.state().pending && !!ShoreQA.state().wallpaperPicker.applyPending);
        if (back === 'remote') await nav('back'); else await current.locator('[data-action="wallpaper.back"]').click();
        await ready();
        check(back + ' Back cancels pending apply and returns to Wallpaper row', (await state()).focusAction === 'background.wallpaper' && (await state()).shown.wall === applied.committed.wall && same(await wallpaperSaved(), applied));
        release(); await current.waitForLoadState('networkidle');
        check(back + ' Back ignores late completion and keeps latest applied photo', held.length > 0 && (await state()).shown.wall === applied.committed.wall && same(await wallpaperSaved(), applied));
      } finally { release(); await current.unroute(pattern); }
    }
  });
  await run('Wallpaper preview failure restores committed photo and retries preview only', async () => {
    await page(); await wallpaper(); const before = await wallpaperSaved();
    await nav('down'); await wallpaperSettled(walls[1].id);
    const target = walls[2].id, pattern = '**/wallpapers/' + target + '.jpg';
    current.__expectedFailures.push('/wallpapers/' + target + '.jpg');
    await current.route(pattern, route => route.abort('failed'));
    await nav('down'); await current.waitForFunction(() => ShoreQA.actions().includes('wallpaper.retry'));
    check('Failed browse restores the committed frame rather than another unsaved preview', (await state()).shown.wall === before.committed.wall && same(await wallpaperSaved(), before) && same(await wallpaperApplied(), ['wallpaper.choose.' + before.committed.wall]));
    check('Failed candidate remains identified for retry', (await state()).wallpaperPicker.candidate === target && /couldn.t|failed|try again/i.test(await current.locator('#appearance').innerText()));
    await current.unroute(pattern); await act('wallpaper.retry'); await wallpaperSettled(target);
    check('Retrying a failed browse does not authorise a save', same(await wallpaperSaved(), before) && !(await state()).wallpaperPicker.applyPending);
    check('Successful preview Retry returns focus to its candidate', (await state()).focusAction === 'wallpaper.choose.' + target);
    await nav('ok'); await ready();
    check('Explicit OK can apply the recovered preview', (await state()).committed.wall === target && (await state()).writes === before.writes + 1);
  });
  await run('Wallpaper explicit apply and storage failures preserve applied state', async () => {
    await page(); await wallpaper(); const before = await wallpaperSaved();
    const target = walls[2].id, pattern = '**/wallpapers/' + target + '.jpg';
    current.__expectedFailures.push('/wallpapers/' + target + '.jpg');
    await current.route(pattern, route => route.abort('failed'));
    await act('wallpaper.choose.' + target); await current.waitForFunction(() => ShoreQA.actions().includes('wallpaper.retry'));
    check('Failed explicit apply changes no committed photo, tick or storage', same(await wallpaperSaved(), before) && same(await wallpaperApplied(), ['wallpaper.choose.' + before.committed.wall]));
    await current.unroute(pattern); await act('wallpaper.retry'); await ready();
    check('Retry preserves explicit apply intent and stays in the picker', (await state()).committed.wall === target && (await state()).writes === before.writes + 1 && (await state()).view === 'wallpaper');
    const applied = await wallpaperSaved(), requests = [];
    current.on('request', request => { if (request.url().endsWith('/wallpapers/' + walls[3].id + '.jpg') || request.url().includes('/materials/' + walls[3].id + '-')) requests.push(request.url()); });
    await nav('down'); await wallpaperSettled(walls[3].id);
    const loadedRequests = requests.length;
    await current.evaluate(() => { __failWrites = true; }); await nav('ok');
    await current.waitForFunction(() => ShoreQA.actions().includes('wallpaper.retry'));
    const failed = await wallpaperSaved();
    check('Failed wallpaper save preserves applied photo, tick and backdrop', failed.stored === applied.stored && same(failed.committed, applied.committed) && same(failed.backdrop, applied.backdrop) && failed.writes === applied.writes && same(await wallpaperApplied(), ['wallpaper.choose.' + target]));
    check('Storage failure restores the committed frame and names the failed candidate', (await state()).shown.wall === target && Object.values(await wallpaperBundle()).every(src => src.includes('/' + target)) && (await state()).wallpaperPicker.candidate === walls[3].id && (await current.locator('#appearance').innerText()).includes(walls[3].name));
    await current.evaluate(() => { __failWrites = false; }); await act('wallpaper.retry'); await ready();
    check('Storage Retry applies the candidate exactly once', (await state()).committed.wall === walls[3].id && (await state()).writes === applied.writes + 1 && (await state()).view === 'wallpaper');
    check('Storage Retry reuses the already-loaded wallpaper bundle', loadedRequests > 0 && requests.length === loadedRequests, requests);
  });
  await run('Wallpaper thumbnails fail without breaking the list or full photo', async () => {
    await page(); const target = walls[5], pattern = '**/wallpapers/' + target.id + '-thumb.jpg';
    current.__expectedFailures.push('/wallpapers/' + target.id + '-thumb.jpg');
    await current.route(pattern, route => route.abort('failed'));
    await wallpaper();
    await current.waitForFunction(id => {
      const slot = document.querySelector('[data-action="wallpaper.choose.' + id + '"] .wallpaper-thumb');
      return slot && slot.classList.contains('is-missing');
    }, target.id);
    await nav(...Array(5).fill('down')); await wallpaperSettled(target.id);
    const fallback = await current.evaluate(id => {
      const row = document.querySelector('[data-action="wallpaper.choose.' + id + '"]'), slot = row.querySelector('.wallpaper-thumb'), img = slot.querySelector('img');
      const r = row.getBoundingClientRect(), b = slot.getBoundingClientRect();
      return { name: row.textContent, slotVisible: getComputedStyle(slot).display !== 'none' && b.width > 0 && b.height > 0,
        ratio: b.width / b.height, inside: b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom,
        imageHidden: !img || getComputedStyle(img).display === 'none' || getComputedStyle(img).visibility === 'hidden' };
    }, target.id);
    check('Broken thumbnail keeps its named 16:9 slot without a broken image glyph', fallback.name.includes(target.name) && fallback.slotVisible && fallback.inside && Math.abs(fallback.ratio - 16 / 9) < 0.05 && fallback.imageHidden, fallback);
    await nav('ok'); await ready();
    check('A missing thumbnail does not prevent applying its full photo', (await state()).committed.wall === target.id && Object.values(await wallpaperBundle()).every(src => src.includes('/' + target.id)));
  });
  await run('Physical-key repeats and Back hierarchy', async () => {
    await page(); await editor(); await remove('netflix');
    await current.keyboard.down('Enter'); await current.keyboard.down('Enter');
    check('Held OK restores once without removing again', (await state()).dock.includes('netflix') && (await state()).dock.length === 9);
    await current.keyboard.up('Enter');
    await current.keyboard.down('Escape'); await current.keyboard.down('Escape');
    check('Held Back closes one layer only', (await call('where')).view === 'settings' && (await state()).focusAction === 'settings.editor');
    await current.keyboard.up('Escape'); await current.keyboard.press('Escape');
    check('Released Back reaches Home', (await call('where')).view === 'home');
  });
  await run('Rotation pauses and warm return', async () => {
    await page({ minuteMs: 120 });
    await group('background'); await act('background.rotation'); await act('rotation.5'); await scene('home');
    const first = (await state()).wallpaper;
    await current.waitForFunction(id => ShoreQA.state().wallpaper !== id, first, { timeout: 4000 });
    check('Timed rotation advances on photo Home', (await state()).mode === '5');
    await scene('settings'); const paused = (await state()).wallpaper; await current.waitForTimeout(850);
    check('Rotation pauses in settings', (await state()).wallpaper === paused);
    await scene('home'); await current.evaluate(() => __setHidden(true)); const hidden = (await state()).wallpaper; await current.waitForTimeout(850);
    check('Rotation pauses when hidden', (await state()).wallpaper === hidden);
    await current.evaluate(() => __setHidden(false));
    await current.waitForFunction(id => ShoreQA.state().wallpaper !== id, hidden, { timeout: 4000 });
    await look({ bg: 'dark' }); const flat = (await state()).wallpaper; await current.waitForTimeout(850);
    check('Flat background retains photo without rotation', (await state()).wallpaper === flat);
    await look({ bg: 'photo', layout: 'list' }); const photoList = (await state()).wallpaper;
    await current.waitForFunction(id => ShoreQA.state().wallpaper !== id, photoList, { timeout: 4000 });
    check('Photo List rotates too', (await state()).look.layout === 'list');
    await current.evaluate(() => { __setHidden(true); document.getElementById('stage').blur(); __setHidden(false); window.dispatchEvent(new Event('focus')); });
    const focus = (await state()).focusAction; await current.keyboard.press('ArrowDown');
    check('Warm return restores remote focus', (await state()).focusAction !== focus && (await call('where')).focusCount === 1);
    const clock = await current.locator('#caption .clock').textContent();
    check('Live 12-hour clock has no AM/PM', /^\s*\d{1,2}:\d{2}\s*$/.test(clock), clock);
  });
  await run('Open rotation and browser fallback', async () => {
    await page({ seed: baseline({ mode: 'open' }) }); check('Open mode advances at cold start', (await state()).wallpaper === walls[1].id);
    const first = (await state()).wallpaper;
    await current.evaluate(() => { __setHidden(true); __setHidden(false); window.dispatchEvent(new Event('focus')); });
    check('Warm return does not repeat open rotation', (await state()).wallpaper === first);
    await current.reload(); await ready(); check('Next cold start advances again', (await state()).wallpaper === walls[2].id);
    await closePage();
    await page({ mock: false }); await act('home.app.netflix'); await current.waitForFunction(() => ShoreQA.where().view === 'message');
    check('Browser launch honestly requires TV', /TV/.test(await current.locator('#stage').innerText()));
    await nav('back'); await library();
    check('Browser All Apps has no installed fixtures', /TV/.test(await current.locator('#stage').innerText()) && !(await current.locator('[data-action^="apps.open."]').count()));
  });
  section = 'Run integrity';
  report.sourceAfter = hashes();
  check('No unexpected browser/resource failures', report.pageErrors.length === 0, report.pageErrors);
  check('No test reached a site outside the preview', report.outsideReached.length === 0, report.outsideReached.slice(0, 10));
  check('Sources stayed stable during run', same(report.sourceBefore, report.sourceAfter));
} catch (error) { report.failures.push({ section, error: error.stack }); }
finally {
  await closePage();
  if (preview) await preview.close();
  report.finishedAt = new Date().toISOString();
  writeFileSync(out + 'checks.json', JSON.stringify(report, null, 2) + '\n');
}
console.log(report.checks.filter(c => c.passed).length + ' checks passed; ' + report.failures.length + ' failure(s). Report: .local/qa/checks.json');
// Print what failed: CI keeps the log even when nobody downloads the report.
for (const f of report.failures) console.error('FAILED ' + (f.section ? f.section + ' > ' : '') + (f.name || '') + (f.detail ? ': ' + JSON.stringify(f.detail).slice(0, 2000) : f.error ? ': ' + String(f.error).split('\n')[0] : ''));
if (report.failures.length) process.exitCode = 1;
