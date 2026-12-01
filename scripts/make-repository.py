#!/usr/bin/env python3
"""Build and sign the Apps2Samsung independent-repository manifest.

Apps2Samsung's custom "Your sources" reads a signed repository manifest (spec:
Apps2Samsung/tizen-community-packages docs/repositories.md), not a release's
catalog.json. A bare GitHub repo added as a source only shows the asset's upload
date, never the real version. This publishes, next to the self-updating app on
GitHub Pages, three files the app reads:

  repository.json          the manifest (for humans)
  repository.json.signed    <base64 RSA-SHA256 signature>\\n<manifest bytes>
  repository.pem            the public key (clients show its fingerprint)

so CleanFrame shows its real version, icon and screenshot and auto-updates. The
manifest must be re-signed at least every 7 days (the workflow runs daily).

Env: CLEANFRAME_REPO_KEY (PEM RSA private key, >=3072-bit), GH_TOKEN (optional,
for the GitHub API rate limit). Usage: make-repository.py <out-dir>.
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = 'am2222/CleanFrame'
PAGES = 'https://am2222.github.io/CleanFrame/'
PREVIEW = 'https://raw.githubusercontent.com/am2222/CleanFrame/main/docs/images/cleanframe-dock.jpg'
WGT_SUFFIX = '.wgt'
MAX_RELEASES = 10
# Apps2Samsung lists, searches and groups a signed repository's app by its release
# name, not the provider's displayName, so every release carries the app's name.
APP_NAME = 'CleanFrame'


def api(path):
    req = urllib.request.Request('https://api.github.com' + path, headers={
        'User-Agent': 'cleanframe-repo', 'Accept': 'application/vnd.github+json'})
    tok = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')
    if tok:
        req.add_header('Authorization', 'Bearer ' + tok)
    return json.loads(urllib.request.urlopen(req, timeout=30).read())


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'cleanframe-repo'}), timeout=60).read()


def manifest_meta():
    xml = (ROOT / 'app' / 'config.xml').read_text()
    app_id = re.search(r'tizen:application\s+id="([^"]+)"', xml).group(1)
    package_id = re.search(r'package="([^"]+)"', xml).group(1)
    required = re.search(r'required_version="([^"]+)"', xml).group(1)
    return app_id, package_id, required


def release_entry(rel, app_id, package_id, required):
    assets = {a['name']: a for a in rel.get('assets', [])}
    wgt = next((a for a in assets.values() if a['name'].endswith(WGT_SUFFIX)), None)
    if not wgt:
        return None
    export = assets.get('public-export.json')
    if export:
        info = json.loads(fetch(export['browser_download_url']))
        digest = info.get('sha256')
    else:
        digest = hashlib.sha256(fetch(wgt['browser_download_url'])).hexdigest()
    if not re.fullmatch(r'[0-9a-f]{64}', digest or ''):
        return None
    asset = {
        'name': wgt['name'],
        'browser_download_url': wgt['browser_download_url'],
        'size': wgt['size'],
        'digest': 'sha256:' + digest,
        'package_version': rel['tag_name'].lstrip('v'),
        'app_id': app_id,
        'package_id': package_id,
        'required_version': required,
    }
    icon = ROOT / 'app' / 'icon.png'
    if icon.is_file():
        asset['icon'] = PAGES + 'icon.png'
        asset['icon_digest'] = 'sha256:' + hashlib.sha256(icon.read_bytes()).hexdigest()
    return {'tag_name': rel['tag_name'], 'name': APP_NAME,
            'published_at': rel.get('published_at'), 'draft': False, 'assets': [asset]}


def build_manifest():
    app_id, package_id, required = manifest_meta()
    rels = [r for r in api('/repos/%s/releases?per_page=30' % REPO)
            if not r.get('draft') and not r.get('prerelease')][:MAX_RELEASES]
    releases = [e for e in (release_entry(r, app_id, package_id, required) for r in rels) if e]
    if not releases:
        raise SystemExit('No installable releases found')
    return {
        'schemaVersion': 1,
        'repository': {
            'id': 'io.github.am2222.cleanframe',
            'name': 'CleanFrame (am2222)',
            'maintainer': 'am2222',
            'description': 'A quieter TV home screen for Samsung Tizen TVs.',
            'homepage': 'https://github.com/' + REPO,
        },
        'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'providers': [{
            'id': 'cleanframe',
            'category': 'home',
            'url': 'https://api.github.com/repos/%s/releases' % REPO,
            'displayName': APP_NAME,
            'source_url': 'https://github.com/' + REPO,
            'flags': ['self-updating'],
            'buildInfo': {
                'name': APP_NAME,
                'description': 'A quieter TV home screen with Aerial and Ambient backgrounds, an idle screensaver and self-updates.',
                'previewImage': PREVIEW,
            },
            'ok': True,
            'latestTag': releases[0]['tag_name'],
            'releases': releases,
        }],
    }


def sign(payload_bytes, key_pem, out_dir):
    with tempfile.TemporaryDirectory() as tmp:
        key = Path(tmp) / 'key.pem'
        key.write_text(key_pem)
        os.chmod(str(key), 0o600)
        payload = Path(tmp) / 'payload.json'
        payload.write_bytes(payload_bytes)
        sig = subprocess.check_output(['openssl', 'dgst', '-sha256', '-sign', str(key), str(payload)])
        pub = subprocess.check_output(['openssl', 'pkey', '-in', str(key), '-pubout'])
    sig_b64 = base64.b64encode(sig).decode()
    (out_dir / 'repository.json').write_bytes(payload_bytes)
    (out_dir / 'repository.json.signed').write_bytes(sig_b64.encode() + b'\n' + payload_bytes)
    (out_dir / 'repository.pem').write_bytes(pub)


def main():
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else (ROOT / 'app')
    key_pem = os.environ.get('CLEANFRAME_REPO_KEY')
    if not key_pem:
        raise SystemExit('CLEANFRAME_REPO_KEY is not set')
    payload_bytes = (json.dumps(build_manifest(), indent=2) + '\n').encode()
    out_dir.mkdir(parents=True, exist_ok=True)
    sign(payload_bytes, key_pem, out_dir)
    print('Signed repository manifest written to ' + str(out_dir))


if __name__ == '__main__':
    main()
