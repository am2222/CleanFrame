#!/usr/bin/env python3
"""Stamp app/version.json and app/manifest.js with a build version + file lists.

version.json is what the TV fetches from GitHub Pages to detect an update; manifest.js
is the identical data bundled in the widget for the first (offline) launch. The version
only has to CHANGE when content changes, so the short git SHA (or an argument, or a
UTC timestamp) is enough. The CSS/JS lists below are the single source of truth — add a
new app file here and it becomes both bundled and self-updatable.
"""
from pathlib import Path
import json
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'app'

CSS = [
    'assets/fonts.css',
    'assets/typefaces.css',
    'assets/private-fonts.css',
    'style.css',
]
JS = [
    'assets/aerial-catalog.js',
    'aerial-bg.js',
    'device.js',
    'assets/icons/metrics.js',
    'assets/wallpapers/catalog.js',
    'assets/ambient/catalog.js',
    'assets/ambient/art.js',
    'assets/adaptive-ink.js',
    'assets/font-catalog.js',
    'media.js',
    'main.js',
]


def resolve_version():
    argument = ' '.join(sys.argv[1:]).strip()
    if argument:
        return argument
    try:
        sha = subprocess.check_output(['git', 'rev-parse', '--short', 'HEAD'], cwd=str(ROOT))
        return sha.decode().strip()
    except Exception:
        return time.strftime('%Y%m%d%H%M%S', time.gmtime())


def app_version():
    # The human-readable release version (package.json), shown in the app's Settings footer.
    # Separate from `version` above, which is a per-deploy id used only to detect updates.
    try:
        return str(json.loads((ROOT / 'package.json').read_text()).get('version') or '')
    except Exception:
        return ''


def main():
    # Every listed file must exist, so a stale list can't ship a broken manifest.
    for name in CSS + JS:
        assert (APP / name).is_file(), 'Manifest lists a missing file: ' + name

    version = resolve_version()
    manifest = {'version': version, 'name': app_version(), 'css': CSS, 'js': JS}

    (APP / 'version.json').write_text(json.dumps(manifest, indent=2) + '\n')
    (APP / 'manifest.js').write_text('window.CF_MANIFEST = ' + json.dumps(manifest, indent=2) + ';\n')
    print('Stamped manifest version ' + version)


if __name__ == '__main__':
    main()
