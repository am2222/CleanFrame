#!/usr/bin/env python3
"""Build app/assets/ambient/art.js, the "Art" Ambient library.

Public-domain paintings (made in 1850 or earlier) held by major museums, found
through Wikidata (queried on QLever), with images from Wikimedia Commons. No API key. Commons resizes
a file from its address (?width=), so the TV loads a 1920-wide copy to show and a
48-wide copy for the blurred menu glass. Idea and museum list after lvndry's
tv-dashboard (MIT). Runs ambient-glass.py afterwards for the accent colour and
whether each work is shown whole ('contain') or fills the screen ('cover').

Needs network and Pillow; not run in CI.
"""
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'app' / 'assets' / 'ambient' / 'art.js'
UA = {'User-Agent': 'cleanframe-art/1.0 (offline catalogue build)', 'Accept': 'application/sparql-results+json'}
PER_MUSEUM, TOTAL, LATEST = 18, 150, 1850
MUSEUMS = {
    'Q19675': 'Louvre, Paris', 'Q3044768': 'Louvre, Paris', 'Q51252': 'Uffizi, Florence', 'Q160112': 'Prado, Madrid',
    'Q180788': 'National Gallery, London', 'Q190804': 'Rijksmuseum, Amsterdam', 'Q160236': 'The Met, New York',
    'Q657415': 'Cleveland Museum of Art', 'Q95569': 'Kunsthistorisches Museum, Vienna', 'Q132783': 'Hermitage, St Petersburg',
    'Q214867': 'National Gallery of Art, Washington',
}
NOT_ARTWORK = re.compile(r'(\.svg$|plan|map|diagram|layout|schema|drawing of)', re.I)
QUERY = '''
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?item ?itemLabel ?image ?creatorLabel ?inception ?collection ?links WHERE {
  VALUES ?collection { %s }
  ?item wdt:P31 wd:Q3305213 . ?item wdt:P195 ?collection . ?item wdt:P18 ?image . ?item wdt:P571 ?inception .
  ?item wikibase:sitelinks ?links .
  ?item rdfs:label ?itemLabel . FILTER(LANG(?itemLabel) = "en")
  OPTIONAL { ?item wdt:P170 ?creator . ?creator rdfs:label ?creatorLabel . FILTER(LANG(?creatorLabel) = "en") }
  FILTER(YEAR(?inception) <= %d && ?links >= 10)
} ORDER BY DESC(?links) LIMIT 1500
''' % (' '.join('wd:' + q for q in MUSEUMS), LATEST)


def clean_title(label):
    """Drop a trailing inventory number ("Ife head-73.1996.1.4") and start with a capital."""
    t = re.sub(r'\s*\([A-Z]{1,4}\.?\s*[\d.,\s/]+\)$', '', label)
    t = re.sub(r'\s*[-–]\s*[A-Z]{0,4}\s*\d[\d.\s]*$', '', t)
    t = re.sub(r'\s+\d{2,}(\.\d+){2,}$', '', t).strip()
    return t[:1].upper() + t[1:]


def commons_url(path, width):
    """An https Commons address resized to `width`, or None for plans, maps and drawings."""
    name = urllib.parse.unquote(path.rsplit('/', 1)[-1])
    if NOT_ARTWORK.search(name):
        return None
    return path.replace('http://', 'https://', 1) + '?width=%d' % width


def year_of(inception):
    m = re.match(r'(-?)(\d{1,4})', inception or '')
    return None if not m else (-int(m.group(2)) if m.group(1) else int(m.group(2)))


def entry(row):
    qid = row['item']['value'].rsplit('/', 1)[-1]
    title = clean_title(row.get('itemLabel', {}).get('value', ''))
    src = commons_url(row['image']['value'], 1920)
    if not src or not title or re.fullmatch(r'Q\d+', title):
        return None
    maker = row.get('creatorLabel', {}).get('value', '')
    if re.fullmatch(r'Q\d+', maker) or maker.startswith('http'):
        maker = ''
    year = year_of(row.get('inception', {}).get('value'))
    museum = MUSEUMS[row['collection']['value'].rsplit('/', 1)[-1]]
    return {
        'id': 'art-' + qid.lower(), 'name': title, 'src': src, 'author': maker or museum, 'library': 'art',
        'caption': {'title': title, 'meta': ' · '.join(x for x in [maker, '%d BCE' % -year if year and year < 0 else str(year or '')] if x),
                    'place': museum},
        '_museum': museum, '_links': int(row['links']['value']),
    }


def choose(rows):
    """Most-linked first, at most PER_MUSEUM per museum, each work once, TOTAL in all."""
    seen, per, out = set(), {}, []
    for row in rows:
        e = entry(row)
        if not e or e['id'] in seen or per.get(e['_museum'], 0) >= PER_MUSEUM:
            continue
        seen.add(e['id']); per[e['_museum']] = per.get(e['_museum'], 0) + 1
        out.append(e)
        if len(out) >= TOTAL:
            break
    for e in out:
        del e['_museum'], e['_links']
    return out


def main():
    # QLever's public Wikidata endpoint: the same data as query.wikidata.org, which throttles hard.
    url = 'https://qlever.dev/api/wikidata?' + urllib.parse.urlencode({'query': QUERY})
    for attempt in range(4):   # the query service rate-limits; it asks callers to wait
        try:
            rows = json.loads(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read())['results']['bindings']
            break
        except urllib.error.HTTPError as err:
            if err.code != 429 or attempt == 3:
                raise
            print('Wikidata is rate-limiting; waiting a minute', file=sys.stderr)
            time.sleep(65)
    works = choose(rows)
    OUT.write_text('/* Ambient "Art" library: public-domain paintings via Wikidata and Wikimedia Commons.\n'
                   '   Generated by scripts/fetch-art.py; accent, glass and fit by scripts/ambient-glass.py. */\n'
                   'window.CleanFrameAmbientArt = ' + json.dumps(works, indent=2, ensure_ascii=False) + ';\n')
    print('%d works from %d museums' % (len(works), len({w['caption']['place'] for w in works})))
    subprocess.run([sys.executable, str(Path(__file__).with_name('ambient-glass.py')), str(OUT)], check=True)


if __name__ == '__main__':
    main()
