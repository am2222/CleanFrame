#!/usr/bin/env python3
"""Write dist/catalog.json for Apps2Samsung.

Apps2Samsung's "Your sources" reads a release's catalog.json (spec:
Apps2Samsung/tizen-community-packages docs/catalog.md) to show an app with a real
version, a category/tile colour, a screenshot (preview_image) and a version history
instead of just the asset's filename and date. Run after export-public.py (it reads
the built widget's name + sha256 from dist/public-export.json).
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'

REPO = 'am2222/CleanFrame'
PREVIEW = 'https://raw.githubusercontent.com/am2222/CleanFrame/main/docs/images/cleanframe-dock.jpg'


def main():
    version = (sys.argv[1] if len(sys.argv) > 1 else '').lstrip('v') or '0.0.0'
    export = json.loads((DIST / 'public-export.json').read_text())
    wgt, sha = export['file'], export['sha256']

    catalog = {
        'schemaVersion': 1,
        'categories': {'home': 'Home & launchers', 'other': 'Other'},
        'category_colors': {'home': '#10B981', 'other': '#868E96'},
        'apps': [{
            'file': wgt,
            'name': 'CleanFrame',
            'description': 'A quieter TV home screen with Apple Aerial video backgrounds, an idle screensaver and self-updates.',
            'category': 'home',
            'group': 'CleanFrame',
            'variant': 'Tizen 5.0 and later',
            'repo': REPO,
            'host': 'github',
            'app_id': 'nClrkHome1.FrameHome',
            'package_id': 'nClrkHome1',
            'required_version': '5.0',
            'version': version,
            'preview_image': PREVIEW,
            'history': [{'file': wgt, 'sha256': sha, 'version': version}],
        }],
    }

    DIST.mkdir(exist_ok=True)
    (DIST / 'catalog.json').write_text(json.dumps(catalog, indent=2) + '\n')
    print('Wrote catalog.json for ' + version)


if __name__ == '__main__':
    main()
