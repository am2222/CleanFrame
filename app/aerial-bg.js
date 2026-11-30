/* Aerial video background. Plays Apple's Aerial clips behind the Home UI.
   On the TV it uses Samsung AVPlay, which draws on a hardware video plane underneath
   the web page, so the page itself must be transparent. In a desktop browser it falls
   back to an HTML5 <video> element (HEVC .mov may not play in Chromium).
   Playback logic adapted from jeancarlos/aerial-tizen (MIT). ES5 only. */
(function () {
  'use strict';
  var CATALOG = window.CleanFrameAerialCatalog || [];
  var BUFFER_TIMEOUT_MS = 20000, SKIP_MS = 3000;
  var avplay = window.webapis && window.webapis.avplay;
  var wanted = false, playing = false, token = 0, index = -1, watchdog = null, retryTimer = null, videoEl = null;
  var INFO_MS = 10000, infoTimer = null;

  /* Clip caption: the location name and description, shown briefly when a clip
     reaches the screen, then faded out (mirrors the source project's overlay). */
  function showInfo(i) {
    var box = document.getElementById('aerialInfo'), item = CATALOG[i];
    if (!box || !item) return;
    var label = document.getElementById('aerialInfoLabel'), desc = document.getElementById('aerialInfoDesc');
    if (label) label.textContent = item.label || '';
    if (desc) desc.textContent = item.description || '';
    box.className = 'is-on';
    clearTimeout(infoTimer);
    infoTimer = setTimeout(function () { box.className = ''; }, INFO_MS);
  }
  function hideInfo() {
    clearTimeout(infoTimer); infoTimer = null;
    var box = document.getElementById('aerialInfo');
    if (box) box.className = '';
  }

  function urls(i) {
    var u = CATALOG[i].url, list = [u, u.replace('http://', 'https://')];
    return list.filter(function (x, n) { return list.indexOf(x) === n; });
  }
  function pick() {
    if (CATALOG.length < 2) return 0;
    var n;
    do { n = Math.floor(Math.random() * CATALOG.length); } while (n === index);
    return n;
  }
  function clearTimers() {
    clearTimeout(watchdog); clearTimeout(retryTimer); watchdog = retryTimer = null;
  }
  /* The poster image (a still wallpaper) stays opaque until the first video frame
     is on screen, then CSS fades it out. 'aerial-ready' is that first-frame signal. */
  function markReady(on) {
    var d = document.documentElement;
    d.className = d.className.replace(/\s*\baerial-ready\b/g, '') + (on ? ' aerial-ready' : '');
    if (on && index >= 0) showInfo(index);
  }
  function closeAv() {
    if (!avplay) return;
    try { avplay.stop(); } catch (e) {}
    try { avplay.close(); } catch (e) {}
  }

  function next(delay) {
    var t = token;
    clearTimers();
    retryTimer = setTimeout(function () { if (t === token && wanted) start(pick(), 0); }, delay || 0);
  }

  function start(i, attempt) {
    if (!CATALOG.length) return;
    index = i;
    var list = urls(i), t = ++token;
    if (attempt >= list.length) { next(SKIP_MS); return; }
    var url = list[attempt];
    function fail() { if (t === token) start(i, attempt + 1); }
    markReady(false);

    if (!avplay) { startHtml5(url, t, fail); return; }
    try {
      closeAv();
      avplay.open(url);
      avplay.setDisplayRect(0, 0, 1920, 1080);
      try { avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN'); } catch (e) {}
      try { avplay.setStreamingProperty('ADAPTIVE_INFO', 'FIXED_MAX_RESOLUTION=3840X2160'); } catch (e) {}
      avplay.setListener({
        onbufferingstart: function () { if (t === token) armWatchdog(t, fail); },
        onbufferingcomplete: function () { if (t === token) { clearTimeout(watchdog); markReady(true); } },
        onstreamcompleted: function () { if (t === token) next(0); },
        onerror: function () { fail(); },
        onresourceconflicted: function () { if (t === token) stop(); }
      });
      armWatchdog(t, fail);
      avplay.prepareAsync(function () {
        if (t !== token) return;
        try { avplay.play(); playing = true; } catch (e) { fail(); }
      }, fail);
    } catch (e) { fail(); }
  }

  function armWatchdog(t, fail) {
    clearTimeout(watchdog);
    watchdog = setTimeout(function () { if (t === token) fail(); }, BUFFER_TIMEOUT_MS);
  }

  function startHtml5(url, t, fail) {
    if (!videoEl) {
      videoEl = document.createElement('video');
      videoEl.id = 'aerialVideo';
      videoEl.muted = true; videoEl.autoplay = true; videoEl.playsInline = true;
      videoEl.setAttribute('aria-hidden', 'true');
      document.body.insertBefore(videoEl, document.body.firstChild);
    }
    videoEl.onended = function () { if (t === token) next(0); };
    videoEl.onerror = fail;
    videoEl.onplaying = function () { if (t === token) markReady(true); };
    videoEl.src = url;
    var p = videoEl.play();
    if (p && p.catch) p.catch(fail);
    playing = true;
  }

  function stop() {
    token++; clearTimers(); playing = false; markReady(false); hideInfo();
    closeAv();
    if (videoEl) { videoEl.pause(); videoEl.removeAttribute('src'); videoEl.load(); }
  }

  function apply() {
    var on = wanted && !document.hidden;
    document.documentElement.className = document.documentElement.className.replace(/\s*\bhas-aerial\b/g, '') + (wanted ? ' has-aerial' : '');
    if (on && !playing) start(index >= 0 ? index : pick(), 0);
    else if (!on && playing) stop();
  }

  /* Releases the decoder while another app (Netflix, YouTube…) is in front, so it
     can claim the hardware player, and resumes the same clip on return. */
  document.addEventListener('visibilitychange', apply);

  /* Outside the TV the AVPlay <object> renders a "plugin not supported" box. */
  if (!avplay) {
    var obj = document.getElementById('aerialPlayer');
    if (obj) obj.parentNode.removeChild(obj);
    document.documentElement.className += ' aerial-html5';
  }

  window.CleanFrameAerial = {
    available: CATALOG.length > 0,
    sync: function (on, fresh) { if (wanted !== !!on) { wanted = !!on; if (wanted && fresh) index = -1; apply(); } },
    current: function () { return index >= 0 ? CATALOG[index] : null; }
  };
})();
