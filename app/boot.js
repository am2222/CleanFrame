/* CleanFrame self-updating loader.

   The installed widget is a thin shell. The actual UI (the files listed in
   manifest.js) is served two ways: bundled inside the widget, and from a public
   GitHub Pages copy at REMOTE. This loader prefers the remote copy once it has
   confirmed it is reachable, so pushing new files to Pages updates the TV app
   without re-installing the .wgt.

   Strategy ("fast launch, apply next open"):
   - Load from the chosen source right now, during page parse. First run (and any
     offline launch) uses the bundled copy, so cold start is fast and works
     offline. Only the small CSS/JS change remotely; fonts/images come from the
     same base and are then cached by the browser.
   - In the background, fetch REMOTE/version.json. If it differs, remember it and
     switch to the remote copy on the NEXT launch — never mid-session.
   - If the remote copy is active but the app does not start (TV went offline),
     fall back to the bundled copy via a single reload.

   Loading uses document.write on purpose: parser-inserted scripts run before
   DOMContentLoaded and in order, which both the real runtime and the browser-check
   harness depend on. boot.js runs in <head> and writes the stylesheets itself;
   index.html calls window.__cfWriteScripts() at the end of <body> for the scripts.

   ES5 only (Tizen Chromium 85). The native video privileges live in the installed
   shell, so webapis.avplay keeps working even when the logic is loaded remotely. */
(function () {
  'use strict';

  var REMOTE = 'https://am2222.github.io/CleanFrame/';
  var BUNDLED = window.CF_MANIFEST || { version: 'source', css: [], js: [] };

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function ssGet(k) { try { return window.sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) { try { window.sessionStorage.setItem(k, v); } catch (e) {} }

  var mode = lsGet('cf.mode', 'bundled');          // 'bundled' | 'remote'
  var ver = lsGet('cf.ver', BUNDLED.version);
  var useRemote = (mode === 'remote');

  // A cached remote manifest lets the file list itself change across updates.
  var cachedManifest = null;
  try { cachedManifest = JSON.parse(lsGet('cf.manifest', 'null')); } catch (e) {}
  var man = (useRemote && cachedManifest && cachedManifest.css && cachedManifest.js) ? cachedManifest : BUNDLED;

  var base = useRemote ? REMOTE : '';
  var bust = useRemote ? ('?v=' + encodeURIComponent(ver)) : '';

  function esc(url) { return String(url).replace(/"/g, '%22'); }

  // Stylesheets, written here in <head> so they are render-blocking (no flash).
  var css = man.css || [];
  for (var i = 0; i < css.length; i++) {
    document.write('<link rel="stylesheet" href="' + esc(base + css[i] + bust) + '">');
  }

  // App scripts. index.html calls this at the end of <body>, during parse, so the
  // scripts execute before DOMContentLoaded and in order.
  var wrote = false;
  window.__cfWriteScripts = function () {
    if (wrote) return;
    wrote = true;
    var js = man.js || [];
    for (var j = 0; j < js.length; j++) {
      document.write('<script src="' + esc(base + js[j] + bust) + '"><\/script>');
    }
  };

  // Offline fallback: if the remote copy is active but the app did not start
  // (main.js sets CF_APP_STARTED), drop to the bundled copy once and reload.
  if (useRemote) {
    window.addEventListener('load', function () {
      setTimeout(function () {
        if (!window.CF_APP_STARTED && !ssGet('cf.fellback')) {
          ssSet('cf.fellback', '1');
          lsSet('cf.mode', 'bundled');
          window.location.reload();
        }
      }, 1500);
    });
  }

  // Background update check — never on the critical path, and skipped in the local
  // preview/test server (where the remote host is neither present nor wanted).
  function localPreview() {
    var h = window.location.hostname || '';
    return h === 'localhost' || h === '0.0.0.0' || h.indexOf('127.') === 0;
  }
  var pending = false, onUpdateCb = null;
  function checkUpdate() {
    if (!window.fetch || localPreview()) return;
    window.fetch(REMOTE + 'version.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return (r && r.ok) ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.version) return;
        lsSet('cf.manifest', JSON.stringify({
          version: j.version,
          name: j.name || BUNDLED.name || '',
          css: j.css || BUNDLED.css,
          js: j.js || BUNDLED.js
        }));
        // A version different from the one this session loaded will apply on the next launch.
        var isNew = j.version !== ver;
        if (!useRemote || isNew) {
          lsSet('cf.ver', j.version);
          lsSet('cf.mode', 'remote');   // takes effect on the next launch
        }
        ssSet('cf.fellback', '');       // allow a fresh fallback next session
        if (isNew && !pending) {
          pending = true;
          if (onUpdateCb) { try { onUpdateCb(j.version); } catch (e) {} }
        }
      })
      .catch(function () {});
  }
  setTimeout(checkUpdate, 2500);

  // Small diagnostic / escape hatch (callable from the app or a console).
  window.CleanFrameUpdater = {
    source: function () { return useRemote ? 'remote' : 'bundled'; },
    version: function () { return ver; },
    name: function () { return (man && man.name) || ''; },
    checkNow: checkUpdate,
    updatePending: function () { return pending; },
    onUpdate: function (cb) { onUpdateCb = cb; },
    // Apply a pending update now: checkUpdate has already stored the new manifest and set
    // mode=remote, so a reload loads the downloaded copy immediately (no reinstall/reboot).
    apply: function () { lsSet('cf.mode', 'remote'); window.location.reload(); },
    forceBundled: function () { lsSet('cf.mode', 'bundled'); lsDel('cf.manifest'); window.location.reload(); }
  };
})();
