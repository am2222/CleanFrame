#!/usr/bin/env python3
"""Add menu-background data to app/assets/ambient/catalog.js.

Ambient photos are hotlinked and ship no pre-rendered glass, so each entry gets:

- glass:  a tiny copy of the photo (a few KB). The TV draws it into a 32x18 canvas
          and stretches that full-screen, which reads as a heavy blur without a
          live CSS blur on the TV.
- accent: one colour taken from the photo, for the "Accent colour" menu background.

Pixel analysis happens here, offline, never on the TV. Run after fetch-ambient.py
(which calls this automatically). Needs network and Pillow; not run in CI.
"""
import colorsys
import concurrent.futures as cf
import io
import json
import re
import sys
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'app' / 'assets' / 'ambient' / 'catalog.js'
UA = {'User-Agent': 'Mozilla/5.0'}
GOOGLE_SIZE = re.compile(r'/s\d+-w\d+-h\d+-c/')


def glass_url(src):
    """A small copy of the same photo, or None when the host offers none."""
    if 'googleusercontent.com' in src and GOOGLE_SIZE.search(src):
        return GOOGLE_SIZE.sub('/s48-w48-h27-c/', src)
    if 'images-assets.nasa.gov' in src and '~large.' in src:
        return src.replace('~large.', '~thumb.')
    return None


def accent(im):
    """Average colour of the photo's chromatic pixels, as #rrggbb at mid lightness."""
    px = im.convert('RGB').resize((32, 18), Image.BILINEAR).getdata()
    r = g = b = w = 0.0
    for pr, pg, pb in px:
        h, l, s = colorsys.rgb_to_hls(pr / 255, pg / 255, pb / 255)
        if l < .06 or l > .96:
            continue
        k = s * (1 - abs(2 * l - 1)) + .02   # chroma, plus a little weight for greys
        r += pr * k; g += pg * k; b += pb * k; w += k
    if not w:
        return '#5a6470'
    h, l, s = colorsys.rgb_to_hls(r / w / 255, g / w / 255, b / w / 255)
    s = max(.12, min(.55, s * 1.25))
    return '#%02x%02x%02x' % tuple(round(c * 255) for c in colorsys.hls_to_rgb(h, .45, s))


def measure(e):
    url = glass_url(e['src'])
    if not url:
        return e['id'], None, None
    try:
        data = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25).read()
        return e['id'], url, accent(Image.open(io.BytesIO(data)))
    except Exception as err:  # a dead photo keeps no glass; the TV falls back to Plain
        print('skip %s: %s' % (e['id'], err), file=sys.stderr)
        return e['id'], None, None


def main():
    text = CATALOG.read_text()
    head, body = text[:text.index('[')], text[text.index('['):text.rindex(']') + 1]
    pool = json.loads(body)
    with cf.ThreadPoolExecutor(max_workers=12) as ex:
        found = {i: (u, a) for i, u, a in ex.map(measure, pool)}
    n = 0
    for e in pool:
        u, a = found.get(e['id'], (None, None))
        e.pop('glass', None); e.pop('accent', None)
        if u:
            e['glass'] = u; e['accent'] = a; n += 1
    CATALOG.write_text(head + json.dumps(pool, indent=2) + ';\n')
    print('Menu glass for %d / %d ambient photos' % (n, len(pool)))


if __name__ == '__main__':
    main()
