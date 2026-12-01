/* CleanFrame media: the owner's own Jellyfin and Seerr servers.
   All their traffic, sign-in state and storage live here; main.js only asks for
   data. Nothing here plays media (Moonfin does). Every failure is quiet: the
   caller gets an error and shows nothing. Plain ES5 for the TV. */
(function () {
  'use strict';
  var KEY = 'cf.media.v1', QC_POLL_MS = 2000, QC_LIMIT_MS = 5 * 60000, TIMEOUT_MS = 10000;
  // A 401/403 marks the service expired, kept across restarts until the owner signs in again.
  // A network failure (no answer at all) pauses the whole service for a minute.
  var cfg = load(), downAt = { jellyfin: 0, seerr: 0 }, qc = null, RETRY_MS = 60000;

  function load() {
    try { return JSON.parse(window.localStorage.getItem(KEY)) || { jf: {}, seerr: {} }; } catch (e) { return { jf: {}, seerr: {} }; }
  }
  function save() {
    try { window.localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* storage full or blocked */ }
  }
  function slot(kind) { return kind === 'seerr' ? cfg.seerr : cfg.jf; }
  function normalise(url) {
    url = String(url || '').replace(/^\s+|\s+$/g, '').replace(/\/+$/, '');
    if (url && !/^https?:\/\//i.test(url)) url = 'http://' + url;
    return url;
  }
  function deviceId() {
    if (!cfg.jf.deviceId) { cfg.jf.deviceId = 'cf-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36); save(); }
    return cfg.jf.deviceId;
  }
  function jfAuth(token) {
    var m = window.CF_MANIFEST || {};
    return 'MediaBrowser Client="CleanFrame", Device="Samsung TV", DeviceId="' + deviceId() + '", Version="' + (m.name || '0') + '"' + (token ? ', Token="' + token + '"' : '');
  }

  // One request; done(err, json, status). A timeout or a network error is an error with no status.
  function request(url, opts, done) {
    var finished = false, timer = setTimeout(function () { finish(new Error('timeout')); }, TIMEOUT_MS);
    function finish(err, json, status) { if (finished) return; finished = true; clearTimeout(timer); done(err, json, status); }
    window.fetch(url, opts).then(function (r) {
      if (!r.ok) { finish(new Error('HTTP ' + r.status), null, r.status); return; }
      return r.json().then(function (j) { finish(null, j, r.status); }, function () { finish(null, null, r.status); });
    }, function (e) { finish(e || new Error('network')); });
  }

  function fresh(at, ms) { var age = Date.now() - at; return age >= 0 && age < ms; }   // a clock moved back is not fresh
  function isDown(kind) { return !!downAt[kind] && fresh(downAt[kind], RETRY_MS); }
  function state() {
    function of(s) { return !s.url ? 'off' : (s.token || s.key) && !s.expired ? 'signed-in' : 'signed-out'; }
    return { jellyfin: of(cfg.jf), seerr: of(cfg.seerr), jfUser: cfg.jf.token ? cfg.jf.user || '' : '',
      jfExpired: !!(cfg.jf.token && cfg.jf.expired), seerrExpired: !!(cfg.seerr.key && cfg.seerr.expired) };
  }
  function forget(kind) {
    try {
      window.localStorage.removeItem('cf.media.peek.v1');
      window.localStorage.removeItem('cf.media.peek.v2');
      window.localStorage.removeItem(kind === 'seerr' ? 'cf.media.prov.v1' : 'cf.media.backdrops.v1');
    } catch (e) { /* storage blocked */ }
  }

  function setServer(kind, url, done) {
    url = normalise(url);
    if (!url) { done(new Error('empty')); return; }
    request(url + (kind === 'seerr' ? '/api/v1/status' : '/System/Info/Public'), {}, function (err) {
      if (err) { done(err); return; }
      var s = slot(kind);
      if (s.url !== url) { delete s.token; delete s.key; delete s.userId; delete s.user; delete s.expired; forget(kind); }
      s.url = url; downAt[kind] = 0;
      save(); done(null);
    });
  }

  function setSeerrKey(key, done) {
    key = String(key || '').replace(/^\s+|\s+$/g, '');
    if (!cfg.seerr.url || !key) { done(new Error('no server')); return; }
    request(cfg.seerr.url + '/api/v1/auth/me', { headers: { 'X-Api-Key': key } }, function (err) {
      if (err) { done(err); return; }
      cfg.seerr.key = key; delete cfg.seerr.expired; downAt.seerr = 0; save(); done(null);
    });
  }

  function cancel() { if (qc) { clearTimeout(qc.timer); qc = null; } }

  // Jellyfin Quick Connect: show a code, poll until the owner approves it in Jellyfin.
  function quickConnect(onCode, done) {
    var base = cfg.jf.url, started = Date.now(), run;
    cancel();
    if (!base) { done(new Error('no server')); return; }
    run = qc = { timer: 0 };
    function post(path, body, cb) {
      request(base + path, { method: 'POST', headers: { Authorization: jfAuth(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, cb);
    }
    function fail(err) { if (qc === run) qc = null; done(err); }
    post('/QuickConnect/Initiate', null, function (err, j) {
      if (qc !== run) return;
      if (err || !j || !j.Secret) { fail(err || new Error('Quick Connect unavailable')); return; }
      onCode(String(j.Code));
      function poll() {
        if (qc !== run) return;
        if (Date.now() - started >= QC_LIMIT_MS) { fail(new Error('Quick Connect timed out')); return; }
        request(base + '/QuickConnect/Connect?Secret=' + encodeURIComponent(j.Secret), { headers: { Authorization: jfAuth() } }, function (e2, c) {
          if (qc !== run) return;
          if (!e2 && c && c.Authenticated) {
            post('/Users/AuthenticateWithQuickConnect', { Secret: j.Secret }, function (e3, a) {
              if (qc !== run) return;
              if (e3 || !a || !a.AccessToken) { fail(e3 || new Error('sign-in failed')); return; }
              cfg.jf.token = a.AccessToken; cfg.jf.userId = a.User && a.User.Id; cfg.jf.user = a.User && a.User.Name;
              delete cfg.jf.expired; downAt.jellyfin = 0; save(); qc = null; done(null);
            });
            return;
          }
          run.timer = setTimeout(poll, QC_POLL_MS);
        });
      }
      run.timer = setTimeout(poll, QC_POLL_MS);
    });
  }

  // Authenticated GET (or opts.method) to a signed-in service. A 401/403 signs it out until the owner signs in again.
  function call(kind, path, done, opts) {
    var s = slot(kind), headers = {};
    if (state()[kind] !== 'signed-in') { done(new Error(kind + ' signed out')); return; }
    if (isDown(kind)) { done(new Error(kind + ' unreachable')); return; }
    if (kind === 'seerr') headers['X-Api-Key'] = s.key; else headers.Authorization = jfAuth(s.token);
    if (opts && opts.body) headers['Content-Type'] = 'application/json';
    request(s.url + path, { method: (opts && opts.method) || 'GET', headers: headers, body: opts && opts.body ? JSON.stringify(opts.body) : undefined }, function (err, json, status) {
      if (status === 401 || status === 403) { s.expired = true; save(); }
      else if (err && !status) downAt[kind] = Date.now();
      done(err, json, status);
    });
  }

  function image(id, type, width) {
    return cfg.jf.url + '/Items/' + id + '/Images/' + type + '?maxWidth=' + width + '&quality=85';
  }

  function signOut(kind) {
    var s = slot(kind);
    if (kind === 'jellyfin') cancel();
    delete s.token; delete s.key; delete s.userId; delete s.user; delete s.expired;
    forget(kind); save();
  }

  /* ---------- The line above the dock ----------
     A short list per app per day, which Home rotates through: Moonfin/Jellyfin get
     the owner's own titles; a streaming app gets its popular titles from Seerr;
     anything else gets what's trending. Cached by local date, so the first look of
     the day asks and every other look is instant. A failure shows nothing for a minute. */
  var PEEK_KEY = 'cf.media.peek.v2', PEEK_MAX = 10, PROV_KEY = 'cf.media.prov.v1', PROV_MS = 7 * 86400000, failedAt = {}, pending = {};
  function today() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function hash(s) { var h = 0, i; for (i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100003; return h; }
  function norm(s) { return String(s || '').toLowerCase().replace(/\+/g, 'plus').replace(/[^a-z0-9]/g, ''); }
  function readJson(key) { try { return JSON.parse(window.localStorage.getItem(key)); } catch (e) { return null; } }
  function writeJson(key, v) { try { window.localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* storage full */ } }
  function cached(id) {
    var c = readJson(PEEK_KEY);
    var list = c && c.date === today() && c.items && c.items[id];
    return list && list.length && state()[list[0].src] === 'signed-in' ? list : null;   // never show a line from a signed-out service
  }
  function remember(id, list) {
    var c = readJson(PEEK_KEY);
    if (!c || c.date !== today()) c = { date: today(), items: {} };
    c.items[id] = list; writeJson(PEEK_KEY, c);
  }
  function fromJellyfin(it, label) {
    var episode = it.Type === 'Episode';
    return { src: 'jellyfin', label: label, title: episode ? it.SeriesName : it.Name,
      meta: episode ? (it.ParentIndexNumber !== undefined && it.ParentIndexNumber !== null ? 'S' + it.ParentIndexNumber + ' ' : '') + 'E' + it.IndexNumber + ' · ' + it.Name : [it.ProductionYear, it.Type === 'Series' ? 'Series' : 'Film'].filter(Boolean).join(' · '),
      open: { jellyfinId: it.Id, serverId: it.ServerId, type: episode ? 'episode' : it.Type === 'Series' ? 'series' : 'movie', available: true } };
  }
  function fromSeerr(r, label) {
    var tv = r.mediaType === 'tv', date = (tv ? r.firstAirDate : r.releaseDate) || '', v = Number(r.voteAverage) || 0;
    var mi = r.mediaInfo || {}, open = { tmdbId: r.id, mediaType: tv ? 'tv' : 'movie', type: tv ? 'series' : 'movie', available: mi.status === 5 };
    if (open.available && mi.jellyfinMediaId) open.jellyfinId = mi.jellyfinMediaId;   // already yours: opens in Moonfin
    return { src: 'seerr', label: label, title: tv ? r.name : r.title,
      meta: [v > 0 ? '★ ' + (Math.round(v * 10) / 10).toFixed(1) : '', date.slice(0, 4), tv ? 'Series' : 'Film'].filter(Boolean).join(' · '),
      open: open };
  }
  // The day's list starts at a different title for each app and each day.
  function turn(list, id) {
    var n = list.length, k = n ? hash(today() + id) % n : 0;
    return list.slice(k).concat(list.slice(0, k));
  }
  function personal(done) {
    var u = cfg.jf.userId, out = [], seen = {};
    var steps = [['/Users/' + u + '/Items/Resume?Limit=4&MediaTypes=Video', 'Continue watching'], ['/Shows/NextUp?Limit=4&UserId=' + u, 'Next up'],
      ['/Users/' + u + '/Items/Latest?Limit=4&IncludeItemTypes=Movie,Series', 'New in your library']];
    function step(i) {
      if (i >= steps.length) { done(out.length ? out : null); return; }
      call('jellyfin', steps[i][0], function (err, j) {
        var items = !err && j ? (Array.isArray(j) ? j : j.Items || []) : [];
        if (err && (isDown('jellyfin') || state().jellyfin !== 'signed-in')) { done(out.length && state().jellyfin === 'signed-in' ? out : null); return; }
        items.forEach(function (it) {
          var key = it.Type === 'Episode' ? 'series:' + (it.SeriesId || it.SeriesName) : it.Id;   // one episode per show
          if (seen[key] || out.length >= PEEK_MAX) return;
          seen[key] = true; out.push(fromJellyfin(it, steps[i][1]));
        });
        step(i + 1);
      });
    }
    step(0);
  }
  function tvRegion() {
    var lang = window.navigator && window.navigator.language || '';
    return (lang.split(/[-_]/)[1] || '').toUpperCase();
  }
  function providers(done) {
    var c = readJson(PROV_KEY);
    if (c && c.list && fresh(c.at, PROV_MS)) { done(null, c.region, c.list); return; }
    call('seerr', '/api/v1/settings/public', function (e1, s) {
      if (e1 && (isDown('seerr') || state().seerr !== 'signed-in')) { done(e1); return; }
      var region = (s && (s.streamingRegion || s.discoverRegion)) || tvRegion() || 'US';
      call('seerr', '/api/v1/watchproviders/movies?watchRegion=' + region, function (e2, list) {
        if (e2 || !list || !list.length) { done(e2 || new Error('no providers')); return; }
        list = list.map(function (p) { return { id: p.id, name: p.name }; });
        writeJson(PROV_KEY, { at: Date.now(), region: region, list: list });
        done(null, region, list);
      });
    });
  }
  function provider(list, name) {
    var n = norm(name), exact = list.filter(function (p) { return norm(p.name) === n; })[0];
    if (exact || !n) return exact || null;
    return list.filter(function (p) { var m = norm(p.name); return m.indexOf(n) >= 0 || n.indexOf(m) >= 0; })
      .sort(function (a, b) { return a.name.length - b.name.length; })[0] || null;
  }
  function results(j) { return (j && j.results || []).filter(function (r) { return r.mediaType === 'movie' || r.mediaType === 'tv'; }); }
  function popular(p, region, id, name, done) {
    var q = '?watchProviders=' + p.id + '&watchRegion=' + region + '&page=1', got = 0, mv = [], tv = [], failed = 0;
    function back() {
      var list = [], i;
      if (++got < 2) return;
      if (failed === 2) { done(null); return; }
      for (i = 0; i < 5; i++) { if (mv[i]) list.push(mv[i]); if (tv[i]) list.push(tv[i]); }
      done(list.length ? turn(list, id).map(function (r) { return fromSeerr(r, 'Popular on ' + name); }) : null);
    }
    call('seerr', '/api/v1/discover/movies' + q, function (e, j) { if (e) failed++; mv = results(j).map(function (r) { r.mediaType = 'movie'; return r; }); back(); });
    call('seerr', '/api/v1/discover/tv' + q, function (e, j) { if (e) failed++; tv = results(j).map(function (r) { r.mediaType = 'tv'; return r; }); back(); });
  }
  function trending(id, done) {
    call('seerr', '/api/v1/discover/trending?page=1', function (e, j) {
      var list = e ? [] : results(j).slice(0, PEEK_MAX);
      done(list.length ? turn(list, id).map(function (r) { return fromSeerr(r, 'Trending'); }) : null);
    });
  }
  function peek(id, name, done) {
    var st = state(), hit = cached(id);
    if (hit) { done(hit); return; }
    if (failedAt[id] && fresh(failedAt[id], RETRY_MS)) { done(null); return; }
    if (pending[id]) { done(null); return; }   // one question per app at a time
    function finish(list) {
      delete pending[id];
      if (!list) failedAt[id] = Date.now(); else { delete failedAt[id]; remember(id, list); }
      done(list || null);
    }
    pending[id] = true;
    if (/moonfin|jellyfin/i.test(name)) { if (st.jellyfin === 'signed-in' && !isDown('jellyfin')) personal(finish); else { delete pending[id]; done(null); } return; }
    if (st.seerr !== 'signed-in' || isDown('seerr')) { delete pending[id]; done(null); return; }
    providers(function (err, region, list) {
      var p = err ? null : provider(list, name);
      if (p) popular(p, region, id, name, finish); else trending(id, finish);
    });
  }

  /* ---------- The Ambient "Library" source ----------
     Backdrops of the owner's films and shows, in the Ambient entry shape. The
     accent colour comes from Jellyfin's BlurHash (its DC term is the average
     colour), re-lit like scripts/ambient-glass.py, so the TV analyses no pixels. */
  var BD_KEY = 'cf.media.backdrops.v1', BD_MS = 6 * 3600000, BD_MIN = 5;
  var B83 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
  function hlsToRgb(h, l, s) {
    function v(m1, m2, hue) {
      hue = ((hue % 1) + 1) % 1;
      if (hue < 1 / 6) return m1 + (m2 - m1) * hue * 6;
      if (hue < .5) return m2;
      if (hue < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - hue) * 6;
      return m1;
    }
    var m2 = l <= .5 ? l * (1 + s) : l + s - l * s, m1 = 2 * l - m2;
    return s === 0 ? [l, l, l] : [v(m1, m2, h + 1 / 3), v(m1, m2, h), v(m1, m2, h - 1 / 3)];
  }
  function accentOf(blurhash) {
    var n = 0, i, r, g, b, max, min, l, s, h, d;
    if (!blurhash || blurhash.length < 6) return '#5a6470';
    for (i = 2; i < 6; i++) n = n * 83 + B83.indexOf(blurhash.charAt(i));
    r = (n >> 16) / 255; g = ((n >> 8) & 255) / 255; b = (n & 255) / 255;
    max = Math.max(r, g, b); min = Math.min(r, g, b); l = (max + min) / 2; d = max - min;
    s = d === 0 ? 0 : l <= .5 ? d / (max + min) : d / (2 - max - min);
    h = d === 0 ? 0 : max === r ? ((g - b) / d) / 6 : max === g ? (2 + (b - r) / d) / 6 : (4 + (r - g) / d) / 6;
    return '#' + hlsToRgb(((h % 1) + 1) % 1, .45, Math.max(.12, Math.min(.55, s * 1.25))).map(function (c) {
      var x = Math.round(c * 255).toString(16); return x.length < 2 ? '0' + x : x;
    }).join('');
  }
  function backdropEntry(it) {
    var tag = it.BackdropImageTags && it.BackdropImageTags[0], hashes = it.ImageBlurHashes && it.ImageBlurHashes.Backdrop || {};
    return { id: 'jf-' + it.Id, name: it.Name, src: image(it.Id, 'Backdrop', 1920), glass: image(it.Id, 'Backdrop', 48),
      accent: accentOf(hashes[tag]), library: 'jellyfin', remote: true, tone: 'dark', ut: { tr: 'dark', br: 'dark' },
      caption: { title: it.Name, meta: [it.ProductionYear, it.Type === 'Series' ? 'Series' : 'Film'].filter(Boolean).join(' · ') } };
  }
  function backdropsCached() {
    var c = state().jellyfin === 'signed-in' ? readJson(BD_KEY) : null;
    return c && c.list || [];
  }
  function backdrops(done) {
    var c = readJson(BD_KEY);
    if (state().jellyfin !== 'signed-in') { done([]); return; }
    if (c && c.list && fresh(c.at, BD_MS)) { done(c.list); return; }
    call('jellyfin', '/Users/' + cfg.jf.userId + '/Items?IncludeItemTypes=Movie,Series&Recursive=true&ImageTypes=Backdrop&SortBy=Random&Limit=60&Fields=ImageBlurHashes,ProductionYear', function (err, j) {
      var list;
      if (err) { done(c && c.list || []); return; }
      list = (j && j.Items || []).filter(function (it) { return it.BackdropImageTags && it.BackdropImageTags.length; }).map(backdropEntry);
      if (list.length < BD_MIN) list = [];
      writeJson(BD_KEY, { at: Date.now(), list: list });
      done(list);
    });
  }

  /* Ask Seerr for a title the owner doesn't have yet. A 409 means someone already
     asked, which is as good as asking. The day's cached line remembers it. */
  function requestTitle(item, done) {
    var o = item && item.open || {}, body = { mediaType: o.mediaType, mediaId: o.tmdbId };
    if (state().seerr !== 'signed-in' || !o.tmdbId) { done(new Error('Seerr is not signed in')); return; }
    if (o.mediaType === 'tv') body.seasons = 'all';
    call('seerr', '/api/v1/request', function (err, json, status) {
      var c;
      if (err && status !== 409) { done(err); return; }
      c = readJson(PEEK_KEY);
      if (c && c.items) {
        Object.keys(c.items).forEach(function (k) {
          (c.items[k] || []).forEach(function (it) { if (it.open && it.open.tmdbId === o.tmdbId) it.open.requested = true; });
        });
        writeJson(PEEK_KEY, c);
      }
      o.requested = true;
      done(null, { already: status === 409 });
    }, { method: 'POST', body: body });
  }

  window.CleanFrameMedia = {
    request: requestTitle,
    backdrops: backdrops,
    backdropsCached: backdropsCached,
    peek: peek,
    cached: cached,
    state: state,
    setServer: setServer,
    setSeerrKey: setSeerrKey,
    quickConnect: quickConnect,
    cancel: cancel,
    jf: function (path, done, opts) { call('jellyfin', path, done, opts); },
    seerr: function (path, done, opts) { call('seerr', path, done, opts); },
    userId: function () { return cfg.jf.userId || ''; },
    server: function (kind) { return slot(kind).url || ''; },
    image: image,
    signOut: signOut
  };
})();
