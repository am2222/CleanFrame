#!/usr/bin/env python3
"""Build app/assets/ambient/catalog.js — the bundled "Ambient photos" pool.

The pool is split into libraries the app can filter by:

- scenery: Google-hosted photos catalogued by dconnolly/chromecast-backgrounds
  (the images Chromecast itself showed, each credited to its photographer).
- space:   public-domain imagery from NASA's images API, filtered to wide,
  high-resolution shots so they work as full-screen TV backgrounds.

CleanFrame hotlinks every URL at display time (it never re-hosts), the same way
it streams Apple's aerial clips. Many of the decade-old chromecast URLs are dead,
so each is HEAD-checked; NASA assets are checked and measured. A runtime onerror
handler skips anything that dies after this snapshot. Re-run to refresh the pool.
Needs network; not run in CI.
"""
import json
import re
import struct
import subprocess
import sys
import urllib.parse
import urllib.request
import concurrent.futures as cf
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'app' / 'assets' / 'ambient' / 'catalog.js'
UA = {'User-Agent': 'Mozilla/5.0'}

SCENERY_SRC = 'https://raw.githubusercontent.com/dconnolly/chromecast-backgrounds/master/backgrounds.json'
SCENERY_CAP = 130

NASA_API = 'https://images-api.nasa.gov'
SPACE_QUERIES = ['aurora from space', 'webb telescope', 'hubble nebula', 'galaxy',
                 'earth from space', 'milky way', 'nebula', 'saturn']
SPACE_CAP = 30
SPACE_MIN_W = 1600
SPACE_MIN_AR, SPACE_MAX_AR = 1.5, 2.2


def fetch(url, timeout=25):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout).read()


def jpeg_size(data):
    """Return (w, h) of a JPEG from its SOF marker, or None."""
    i, n = 2, len(data)
    while i < n - 9:
        if data[i] != 0xFF:
            i += 1
            continue
        m = data[i + 1]
        if 0xC0 <= m <= 0xC3:
            h = struct.unpack('>H', data[i + 5:i + 7])[0]
            w = struct.unpack('>H', data[i + 7:i + 9])[0]
            return w, h
        if m in (0xD8, 0xD9) or 0xD0 <= m <= 0xD7:
            i += 2
        else:
            ln = struct.unpack('>H', data[i + 2:i + 4])[0]
            i += 2 + ln
    return None


def slug(text):
    s = re.sub(r'\.[A-Za-z0-9]+$', '', urllib.parse.unquote(text.rsplit('/', 1)[-1]))
    s = re.sub(r'[^A-Za-z0-9]+', '-', s).strip('-').lower()
    return s[:48] or 'photo'


def entry(lib, sid, name, src, author):
    return {
        'id': 'amb-' + sid,
        'name': name,
        'src': src,
        'author': author or None,
        'library': lib,
        'tone': 'dark',
        'ut': {'tr': 'dark', 'br': 'dark'},
        'frostVeil': 0.12,
        'remote': True,
    }


def alive(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, method='HEAD', headers=UA), timeout=10) as r:
            return r.status == 200 and 'image' in (r.headers.get('Content-Type') or '')
    except Exception:
        return False


def build_scenery():
    data = json.loads(fetch(SCENERY_SRC))
    with cf.ThreadPoolExecutor(max_workers=24) as ex:
        live = [e for e, ok in zip(data, ex.map(lambda e: alive(e['url']), data)) if ok]
    print('scenery: %d / %d alive' % (len(live), len(data)), file=sys.stderr)
    return live[:SCENERY_CAP]


def nasa_best_jpg(nasa_id):
    """Pick the largest usable JPEG for an asset (prefer ~large over ~orig for weight)."""
    try:
        a = json.loads(fetch('%s/asset/%s' % (NASA_API, urllib.parse.quote(nasa_id))))
    except Exception:
        return None
    hrefs = [x['href'] for x in a['collection']['items'] if x['href'].lower().endswith('.jpg')]
    for suffix in ('~large.jpg', '~orig.jpg'):
        for h in hrefs:
            if h.lower().endswith(suffix):
                return h
    return (hrefs[0] if hrefs else None)


def measure_space(item):
    try:
        nasa_id = item['data'][0]['nasa_id']
        title = (item['data'][0].get('title') or 'NASA').strip()
        url = nasa_best_jpg(nasa_id)
        if not url:
            return None
        url = url.replace('http://', 'https://')
        img = fetch(url)
        sz = jpeg_size(img)
        if not sz:
            return None
        w, h = sz
        if w >= SPACE_MIN_W and SPACE_MIN_AR <= w / h <= SPACE_MAX_AR:
            return {'nasa_id': nasa_id, 'title': title, 'url': url}
    except Exception:
        return None
    return None


def build_space():
    seen_id, items = set(), []
    for q in SPACE_QUERIES:
        try:
            d = json.loads(fetch('%s/search?q=%s&media_type=image' % (NASA_API, urllib.parse.quote(q))))
        except Exception:
            continue
        for it in d['collection']['items'][:14]:
            nid = it.get('data', [{}])[0].get('nasa_id')
            if nid and nid not in seen_id:
                seen_id.add(nid)
                items.append(it)
    with cf.ThreadPoolExecutor(max_workers=12) as ex:
        good = [g for g in ex.map(measure_space, items) if g]
    print('space: %d / %d wide&large' % (len(good), len(items)), file=sys.stderr)
    return good[:SPACE_CAP]


def main():
    pool, seen = [], set()

    def add(e):
        sid = e['id']
        while sid in seen:
            sid += 'x'
        seen.add(sid)
        e['id'] = sid
        pool.append(e)

    for s in build_scenery():
        add(entry('scenery', slug(s['url']), (s.get('author') or 'Ambient photo').strip(),
                  s['url'], (s.get('author') or '').strip() or None))
    for sp in build_space():
        add(entry('space', slug(sp['nasa_id']), sp['title'], sp['url'], 'NASA'))

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text('/* Bundled Ambient photos pool. Generated by scripts/fetch-ambient.py. */\n'
                   'window.CleanFrameAmbient = ' + json.dumps(pool, indent=2) + ';\n')
    libs = {}
    for e in pool:
        libs[e['library']] = libs.get(e['library'], 0) + 1
    print('Wrote %d photos to %s (%s)' % (len(pool), OUT, ', '.join('%s=%d' % (k, v) for k, v in libs.items())))
    # Menu backgrounds (blurred glass + accent colour) are computed offline from tiny copies.
    subprocess.run([sys.executable, str(ROOT / 'scripts' / 'ambient-glass.py')], check=True)


if __name__ == '__main__':
    main()
