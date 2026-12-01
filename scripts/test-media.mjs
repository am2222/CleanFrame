// Test app/media.js (Jellyfin and Seerr client) with a synthetic fetch, storage and clock. No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../app/media.js', import.meta.url), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function harness(routes = {}, stored = {}) {
  let now = Date.UTC(2026, 10, 30, 20, 0, 0), next = 0;
  const timers = new Map(), calls = [], store = { ...stored };
  function respond(status, body) {
    return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
  }
  const fetch = (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body });
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const route = Object.keys(routes).find(key => (opts.method || 'GET') + ' ' + path === key || (opts.method || 'GET') + ' ' + path.split('?')[0] === key);
    if (!route) return Promise.reject(new TypeError('Failed to fetch'));
    const r = routes[route];
    const out = typeof r === 'function' ? r({ url, opts, calls }) : r;
    return respond(out[0], out[1]);
  };
  const window = {
    fetch,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    CF_MANIFEST: { name: '0.12.0' }
  };
  const DateShim = class extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
  vm.runInNewContext(source, {
    window, Date: DateShim, Math, JSON, Promise, encodeURIComponent, String, Object, Array,
    setTimeout: (cb, ms) => { const id = ++next; timers.set(id, { cb, at: now + ms }); return id; },
    clearTimeout: id => timers.delete(id)
  });
  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      now = due[1].at; timers.delete(due[0]); due[1].cb(); await flush(); await flush();
    }
    now = end; await flush();
  }
  return { media: window.CleanFrameMedia, calls, store, advance };
}
const call = (fn, ...args) => new Promise(resolve => fn(...args, (err, value) => resolve({ err, value })));

test('setServer normalises a typed address and stores it once the server answers', async () => {
  const h = harness({ 'GET /System/Info/Public': [200, { ServerName: 'home', Version: '12.4.0' }] });
  const { err } = await call(h.media.setServer, 'jellyfin', ' 192.168.1.5:8096/ ');
  assert.equal(err, null);
  assert.equal(h.calls[0].url, 'http://192.168.1.5:8096/System/Info/Public');
  assert.equal(JSON.parse(h.store['cf.media.v1']).jf.url, 'http://192.168.1.5:8096');
  assert.equal(h.media.state().jellyfin, 'signed-out');
});

test('an unreachable server is an error and nothing is stored', async () => {
  const h = harness({});
  const { err } = await call(h.media.setServer, 'jellyfin', 'http://10.0.0.9:8096');
  assert.ok(err);
  assert.equal(h.store['cf.media.v1'], undefined);
  assert.equal(h.media.state().jellyfin, 'off');
});

test('Quick Connect shows the code, polls every 2 s and stores the token', async () => {
  let polls = 0;
  const h = harness({
    'GET /System/Info/Public': [200, {}],
    'POST /QuickConnect/Initiate': [200, { Secret: 'abc', Code: '123456' }],
    'GET /QuickConnect/Connect': () => [200, { Authenticated: ++polls >= 2 }],
    'POST /Users/AuthenticateWithQuickConnect': [200, { AccessToken: 'tok', User: { Id: 'u1', Name: 'Sam' } }]
  });
  await call(h.media.setServer, 'jellyfin', 'http://jf:8096');
  const codes = [];
  let done = null;
  h.media.quickConnect(code => codes.push(code), err => { done = { err }; });
  await h.advance(0);
  assert.deepEqual(codes, ['123456']);
  assert.match(h.calls.find(c => c.url.endsWith('/QuickConnect/Initiate')).headers.Authorization, /^MediaBrowser Client="CleanFrame", Device="Samsung TV", DeviceId="[^"]+", Version="0.12.0"$/);
  await h.advance(2000);
  assert.equal(done, null, 'still waiting after the first poll');
  await h.advance(2000);
  assert.deepEqual(done, { err: null });
  assert.equal(JSON.parse(h.calls.at(-1).body).Secret, 'abc');
  const saved = JSON.parse(h.store['cf.media.v1']).jf;
  assert.equal(saved.token, 'tok');
  assert.equal(saved.userId, 'u1');
  assert.deepEqual({ ...h.media.state() }, { jellyfin: 'signed-in', seerr: 'off', jfUser: 'Sam', jfExpired: false, seerrExpired: false });
});

test('Quick Connect gives up after 5 minutes', async () => {
  const h = harness({
    'GET /System/Info/Public': [200, {}],
    'POST /QuickConnect/Initiate': [200, { Secret: 'abc', Code: '123456' }],
    'GET /QuickConnect/Connect': [200, { Authenticated: false }]
  });
  await call(h.media.setServer, 'jellyfin', 'http://jf:8096');
  let done = null;
  h.media.quickConnect(() => {}, err => { done = { err }; });
  await h.advance(5 * 60000 + 2000);
  assert.ok(done && done.err);
  assert.equal(h.media.state().jellyfin, 'signed-out');
});

const signedIn = { 'cf.media.v1': JSON.stringify({ jf: { url: 'http://jf:8096', token: 'tok', userId: 'u1', user: 'Sam', deviceId: 'd1' }, seerr: { url: 'http://seerr:5055', key: 'k1' } }) };

test('a 401 signs Jellyfin out and later calls make no request', async () => {
  const h = harness({ 'GET /Users/u1/Items/Resume': [401, {}] }, signedIn);
  const first = await call(h.media.jf, '/Users/u1/Items/Resume');
  assert.ok(first.err);
  assert.equal(h.media.state().jellyfin, 'signed-out');
  const before = h.calls.length;
  const second = await call(h.media.jf, '/Users/u1/Items/Resume');
  assert.ok(second.err);
  assert.equal(h.calls.length, before);
});

test('jf sends the token; seerr sends the API key', async () => {
  const h = harness({ 'GET /Shows/NextUp': [200, { Items: [] }], 'GET /api/v1/discover/trending': [200, { results: [] }] }, signedIn);
  await call(h.media.jf, '/Shows/NextUp?Limit=1');
  await call(h.media.seerr, '/api/v1/discover/trending');
  assert.match(h.calls[0].headers.Authorization, /Token="tok"$/);
  assert.equal(h.calls[1].headers['X-Api-Key'], 'k1');
  assert.equal(h.calls[1].url, 'http://seerr:5055/api/v1/discover/trending');
});

test('setSeerrKey verifies the key before storing it', async () => {
  const h = harness({
    'GET /api/v1/status': [200, { version: '3.5.2' }],
    'GET /api/v1/auth/me': ({ opts }) => opts.headers['X-Api-Key'] === 'good' ? [200, { id: 1 }] : [403, {}]
  });
  await call(h.media.setServer, 'seerr', 'seerr.local:5055');
  assert.ok((await call(h.media.setSeerrKey, 'bad')).err);
  assert.equal(h.media.state().seerr, 'signed-out');
  assert.equal((await call(h.media.setSeerrKey, 'good')).err, null);
  assert.equal(h.media.state().seerr, 'signed-in');
});

test('image builds a resized Jellyfin image address', () => {
  const h = harness({}, signedIn);
  assert.equal(h.media.image('i9', 'Backdrop', 1920), 'http://jf:8096/Items/i9/Images/Backdrop?maxWidth=1920&quality=85');
});

test('signOut forgets the token but keeps the server', async () => {
  const h = harness({}, signedIn);
  h.media.signOut('jellyfin');
  const saved = JSON.parse(h.store['cf.media.v1']).jf;
  assert.equal(saved.url, 'http://jf:8096');
  assert.equal(saved.token, undefined);
  assert.equal(h.media.state().jellyfin, 'signed-out');
});

// ---------- peek: the line above the dock ----------
const both = { 'cf.media.v1': JSON.stringify({ jf: { url: 'http://jf:8096', token: 'tok', userId: 'u1', user: 'Sam', deviceId: 'd1' }, seerr: { url: 'http://seerr:5055', key: 'k1' } }) };
const empty = [200, { Items: [] }];
const seerrBase = {
  'GET /api/v1/settings/public': [200, { streamingRegion: '', discoverRegion: 'CA' }],
  'GET /api/v1/watchproviders/movies': [200, [{ id: 2, name: 'Apple TV Store' }, { id: 350, name: 'Apple TV' }, { id: 119, name: 'Amazon Prime Video' }, { id: 337, name: 'Disney Plus' }, { id: 8, name: 'Netflix' }, { id: 175, name: 'Netflix Kids' }]]
};
const movies = n => [200, { results: Array.from({ length: n }, (_, i) => ({ id: 100 + i, mediaType: 'movie', title: 'Film ' + i, releaseDate: '2024-06-26', voteAverage: 6.417 })) }];
const shows = n => [200, { results: Array.from({ length: n }, (_, i) => ({ id: 200 + i, mediaType: 'tv', name: 'Show ' + i, firstAirDate: '2023-01-02', voteAverage: 8.25, mediaInfo: { status: 5 } })) }];
const peekAll = (h, id, name) => new Promise(resolve => h.media.peek(id, name, resolve));
const peek = async (h, id, name) => { const list = await peekAll(h, id, name); return list ? list[0] : null; };
const cachedOne = (h, id) => { const list = h.media.cached(id); return list ? list[0] : null; };

test('Moonfin shows what you were watching first', async () => {
  const h = harness({ 'GET /Users/u1/Items/Resume': [200, { Items: [{ Id: 'e4', ServerId: 's1', Type: 'Episode', SeriesName: 'Severance', Name: 'Hello, Ms. Cobel', ParentIndexNumber: 2, IndexNumber: 4 }] }] }, both);
  const item = await peek(h, 'moonfin', 'Moonfin');
  assert.deepEqual({ ...item, open: { ...item.open } }, { src: 'jellyfin', label: 'Continue watching', title: 'Severance', meta: 'S2 E4 · Hello, Ms. Cobel', open: { jellyfinId: 'e4', serverId: 's1', type: 'episode', available: true } });
  assert.match(h.calls[0].url, /\/Users\/u1\/Items\/Resume\?Limit=4&MediaTypes=Video/);
});

test('Moonfin rotates through what you were watching, what is next and what is new', async () => {
  const ep = (id, series) => ({ Id: id, Type: 'Episode', SeriesName: series, Name: 'Ep', ParentIndexNumber: 1, IndexNumber: 1 });
  const h = harness({
    'GET /Users/u1/Items/Resume': [200, { Items: [ep('e1', 'Severance'), { Id: 'm9', Type: 'Movie', Name: 'Heat', ProductionYear: 1995 }] }],
    'GET /Shows/NextUp': [200, { Items: [ep('e1', 'Severance'), ep('e2', 'Andor')] }],
    'GET /Users/u1/Items/Latest': [200, [{ Id: 's3', Type: 'Series', Name: 'Shogun', ProductionYear: 2024 }, { Id: 'm1', Type: 'Movie', Name: 'Dune: Part Two', ProductionYear: 2024 }]]
  }, both);
  const list = await peekAll(h, 'moonfin', 'Moonfin');
  assert.deepEqual(Array.from(list, i => i.label + ': ' + i.title), ['Continue watching: Severance', 'Continue watching: Heat', 'Next up: Andor', 'New in your library: Shogun', 'New in your library: Dune: Part Two']);
  assert.deepEqual(Array.from(list, i => i.open.type), ['episode', 'movie', 'episode', 'series', 'movie']);
});

test('Moonfin falls back to Next up, then to the newest in the library', async () => {
  const h = harness({ 'GET /Users/u1/Items/Resume': empty, 'GET /Shows/NextUp': [200, { Items: [{ Id: 'e5', Type: 'Episode', SeriesName: 'Andor', Name: 'One Way Out', ParentIndexNumber: 1, IndexNumber: 10 }] }] }, both);
  assert.equal((await peek(h, 'moonfin', 'Moonfin')).label, 'Next up');
  const h2 = harness({ 'GET /Users/u1/Items/Resume': empty, 'GET /Shows/NextUp': empty, 'GET /Users/u1/Items/Latest': [200, [{ Id: 'm1', Type: 'Movie', Name: 'Dune: Part Two', ProductionYear: 2024 }]] }, both);
  const item = await peek(h2, 'moonfin', 'Moonfin');
  assert.equal(item.label, 'New in your library');
  assert.equal(item.title, 'Dune: Part Two');
  assert.equal(item.meta, '2024 · Film');
});

test('a streaming app shows one of its popular titles from Seerr', async () => {
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/movies': movies(8), 'GET /api/v1/discover/tv': shows(8) }, both);
  const item = await peek(h, 'netflix', 'Netflix');
  assert.equal(item.label, 'Popular on Netflix');
  assert.match(h.calls.find(c => c.url.includes('/discover/movies')).url, /watchProviders=8&watchRegion=CA/);
  assert.match(item.meta, /^★ (6\.4 · 2024 · Film|8\.3 · 2023 · Series)$/);
  assert.equal(item.open.available, item.open.mediaType === 'tv');
  assert.ok(item.open.tmdbId >= 100);
  const list = await peekAll(h, 'netflix', 'Netflix');
  assert.equal(list.length, 10, 'five films and five series to rotate through');
  assert.equal(new Set(list.map(i => i.title)).size, 10);
});

test('a popular title already in your library opens in Moonfin', async () => {
  const owned = [200, { results: [{ id: 5, mediaType: 'movie', title: 'The Hunchback', releaseDate: '2025-01-01', mediaInfo: { status: 5, jellyfinMediaId: 'abc123' } }] }];
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/movies': owned, 'GET /api/v1/discover/tv': [200, { results: [] }] }, both);
  const item = await peek(h, 'netflix', 'Netflix');
  assert.equal(item.open.available, true);
  assert.equal(item.open.jellyfinId, 'abc123');
  assert.equal(item.open.type, 'movie');
});

test('provider names match the dock names', async () => {
  for (const [name, id] of [['Prime Video', 119], ['Disney+', 337], ['Apple TV', 350]]) {
    const h = harness({ ...seerrBase, 'GET /api/v1/discover/movies': movies(3), 'GET /api/v1/discover/tv': shows(3) }, both);
    await peek(h, name, name);
    assert.match(h.calls.find(c => c.url.includes('/discover/movies')).url, new RegExp('watchProviders=' + id + '&'), name);
  }
});

test('other apps show what is trending', async () => {
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/trending': movies(5) }, both);
  const item = await peek(h, 'stremio', 'Stremio');
  assert.equal(item.label, 'Trending');
  assert.equal((await peekAll(h, 'stremio', 'Stremio')).length, 5);
});

test('the list is stable for a day, cached, and changes with the date', async () => {
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/movies': movies(10), 'GET /api/v1/discover/tv': shows(10) }, both);
  const first = await peek(h, 'netflix', 'Netflix');
  const calls = h.calls.length;
  assert.equal((await peek(h, 'netflix', 'Netflix')).title, first.title);
  assert.equal(h.calls.length, calls, 'second look the same day makes no request');
  assert.equal(cachedOne(h, 'netflix').title, first.title);
  await h.advance(86400000);
  assert.equal(h.media.cached('netflix'), null, 'yesterday is not shown as today');
  await peek(h, 'netflix', 'Netflix');
  assert.ok(h.calls.length > calls, 'a new day asks again');
});

test('a cache dated in the future is ignored', async () => {
  const stored = { ...both, 'cf.media.peek.v2': JSON.stringify({ date: '2099-1-1', items: { netflix: [{ src: 'seerr', label: 'x', title: 'Old', meta: '' }] } }) };
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/trending': movies(1) }, stored);
  assert.equal(h.media.cached('netflix'), null);
});

test('a failure shows nothing and waits a minute before asking again', async () => {
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/trending': [500, {}] }, both);
  assert.equal(await peek(h, 'stremio', 'Stremio'), null);
  const calls = h.calls.length;
  assert.equal(await peek(h, 'stremio', 'Stremio'), null);
  assert.equal(h.calls.length, calls);
  await h.advance(61000);
  await peek(h, 'stremio', 'Stremio');
  assert.ok(h.calls.length > calls);
});

test('without sign-in there is no line and no request', async () => {
  const h = harness({});
  assert.equal(await peek(h, 'netflix', 'Netflix'), null);
  assert.equal(h.calls.length, 0);
});

// ---------- backdrops: the Ambient "Library" source ----------
const jfOnly = { 'cf.media.v1': JSON.stringify({ jf: { url: 'http://jf:8096', token: 'tok', userId: 'u1', user: 'Sam', deviceId: 'd1' }, seerr: {} }) };
const film = (i, extra = {}) => ({ Id: 'm' + i, Name: 'Film ' + i, Type: 'Movie', ProductionYear: 2020 + i, BackdropImageTags: ['t' + i], ImageBlurHashes: { Backdrop: { ['t' + i]: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' } }, ...extra });
const backdrops = h => new Promise(resolve => h.media.backdrops(resolve));

test('library backdrops become Ambient entries with a BlurHash accent', async () => {
  const h = harness({ 'GET /Users/u1/Items': [200, { Items: [0, 1, 2, 3, 4].map(i => film(i)).concat([{ ...film(5, { Type: 'Series', Name: 'Show 5' }) }]) }] }, jfOnly);
  const list = await backdrops(h);
  assert.match(h.calls[0].url, /\/Users\/u1\/Items\?IncludeItemTypes=Movie,Series&Recursive=true&ImageTypes=Backdrop&SortBy=Random&Limit=60&Fields=ImageBlurHashes,ProductionYear$/);
  assert.equal(list.length, 6);
  assert.deepEqual({ ...list[0], ut: { ...list[0].ut }, caption: { ...list[0].caption } }, {
    id: 'jf-m0', name: 'Film 0', src: 'http://jf:8096/Items/m0/Images/Backdrop?maxWidth=1920&quality=85', glass: 'http://jf:8096/Items/m0/Images/Backdrop?maxWidth=48&quality=85',
    accent: '#817365', library: 'jellyfin', remote: true, tone: 'dark', ut: { tr: 'dark', br: 'dark' }, caption: { title: 'Film 0', meta: '2020 · Film' } });
  assert.equal(list[5].caption.meta, '2025 · Series');
});

test('a library with fewer than five backdrops offers none', async () => {
  const h = harness({ 'GET /Users/u1/Items': [200, { Items: [0, 1, 2, 3].map(i => film(i)) }] }, jfOnly);
  assert.deepEqual([...await backdrops(h)], []);
});

test('backdrops are kept for six hours and survive a restart', async () => {
  const routes = { 'GET /Users/u1/Items': [200, { Items: [0, 1, 2, 3, 4].map(i => film(i)) }] };
  const h = harness(routes, jfOnly);
  await backdrops(h);
  const n = h.calls.length;
  await backdrops(h);
  assert.equal(h.calls.length, n);
  assert.equal(h.media.backdropsCached().length, 5);
  await h.advance(6 * 3600000 + 1000);
  await backdrops(h);
  assert.equal(h.calls.length, n + 1);
  const h2 = harness({}, { ...jfOnly, 'cf.media.backdrops.v1': h.store['cf.media.backdrops.v1'] });
  assert.equal(h2.media.backdropsCached().length, 5);
});

test('signed out, there are no backdrops even from the cache', async () => {
  const h = harness({}, { 'cf.media.backdrops.v1': JSON.stringify({ at: Date.UTC(2026, 10, 30), list: [film(0)] }) });
  assert.deepEqual([...h.media.backdropsCached()], []);
  assert.deepEqual([...await backdrops(h)], []);
  assert.equal(h.calls.length, 0);
});

// ---------- request through Seerr ----------
const req = (h, item) => new Promise(resolve => h.media.request(item, (err, info) => resolve({ err, info })));

test('a film is requested by its TMDB id', async () => {
  const h = harness({ 'POST /api/v1/request': [201, { id: 7 }] }, both);
  const { err, info } = await req(h, { title: 'Dune', open: { tmdbId: 693134, mediaType: 'movie', available: false } });
  assert.equal(err, null);
  assert.deepEqual(JSON.parse(h.calls[0].body), { mediaType: 'movie', mediaId: 693134 });
  assert.equal(h.calls[0].headers['X-Api-Key'], 'k1');
  assert.equal(info.already, false);
});

test('a series asks for all seasons', async () => {
  const h = harness({ 'POST /api/v1/request': [201, { id: 8 }] }, both);
  await req(h, { title: 'Andor', open: { tmdbId: 83867, mediaType: 'tv', available: false } });
  assert.deepEqual(JSON.parse(h.calls[0].body), { mediaType: 'tv', mediaId: 83867, seasons: 'all' });
});

test('a title already requested counts as requested', async () => {
  const h = harness({ 'POST /api/v1/request': [409, {}] }, both);
  const { err, info } = await req(h, { title: 'Dune', open: { tmdbId: 1, mediaType: 'movie' } });
  assert.equal(err, null);
  assert.equal(info.already, true);
});

test('a requested title stays marked in every cached list', async () => {
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/movies': movies(3), 'GET /api/v1/discover/tv': shows(0), 'GET /api/v1/discover/trending': movies(3), 'POST /api/v1/request': [201, { id: 9 }] }, both);
  const item = await peek(h, 'netflix', 'Netflix');
  await peek(h, 'stremio', 'Stremio');
  await req(h, item);
  for (const app of ['netflix', 'stremio']) assert.equal(h.media.cached(app).find(i => i.open.tmdbId === item.open.tmdbId).open.requested, true, app);
});

test('without Seerr nothing is requested', async () => {
  const h = harness({}, jfOnly);
  const { err } = await req(h, { title: 'Dune', open: { tmdbId: 1, mediaType: 'movie' } });
  assert.ok(err);
  assert.equal(h.calls.length, 0);
});

// ---------- review fixes ----------
test('signing out hides the day\'s line and forgets that server\'s caches', async () => {
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/movies': movies(3), 'GET /api/v1/discover/tv': shows(3) }, both);
  await peek(h, 'netflix', 'Netflix');
  assert.ok(h.media.cached('netflix'));
  h.media.signOut('seerr');
  assert.equal(h.media.cached('netflix'), null);
  assert.equal(h.store['cf.media.prov.v1'], undefined);
});

test('a revoked Seerr key hides its cached line at once', async () => {
  const h = harness({ ...seerrBase, 'GET /api/v1/discover/movies': movies(3), 'GET /api/v1/discover/tv': shows(3), 'GET /api/v1/discover/trending': [401, {}] }, both);
  await peek(h, 'netflix', 'Netflix');
  await peek(h, 'stremio', 'Stremio');
  assert.equal(h.media.state().seerr, 'signed-out');
  assert.equal(h.media.cached('netflix'), null);
});

test('an unreachable server pauses that service for a minute across all apps', async () => {
  const h = harness({}, both);
  assert.equal(await peek(h, 'netflix', 'Netflix'), null);
  const calls = h.calls.length;
  assert.ok(calls <= 1, 'stops at the first network failure');
  assert.equal(await peek(h, 'disneyplus', 'Disney+'), null);
  assert.equal(await peek(h, 'moonfin', 'Moonfin'), null);
  assert.equal(h.calls.filter(c => c.url.includes('seerr')).length, calls, 'no more Seerr requests within the minute');
  await h.advance(61000);
  await peek(h, 'disneyplus', 'Disney+');
  assert.ok(h.calls.length > calls + 1);
});

test('a 401 is remembered across restarts and shown as expired', async () => {
  const h = harness({ 'GET /Users/u1/Items/Resume': [401, {}] }, jfOnly);
  await peek(h, 'moonfin', 'Moonfin');
  assert.equal(h.media.state().jellyfin, 'signed-out');
  assert.equal(h.media.state().jfExpired, true);
  const h2 = harness({}, { 'cf.media.v1': h.store['cf.media.v1'] });
  assert.equal(h2.media.state().jellyfin, 'signed-out');
  assert.equal(h2.media.state().jfExpired, true);
});

test('an episode without a season number shows only its episode', async () => {
  const h = harness({ 'GET /Users/u1/Items/Resume': [200, { Items: [{ Id: 'e', Type: 'Episode', SeriesName: 'Show', Name: 'Pilot', IndexNumber: 1 }] }] }, jfOnly);
  assert.equal((await peek(h, 'moonfin', 'Moonfin')).meta, 'E1 · Pilot');
});
