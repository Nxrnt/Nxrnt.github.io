"""Fail the deploy if a local asset path is broken on GitHub Pages.

Pages is case-sensitive and macOS isn't, so "images/Thumb/x.webp" works on a
Mac and 404s on the live site. This checks every image, video and font path
in index.html, css/*.css and data/**/*.csv / *.json:
  - the file exists, with exactly that case in every folder and file name
  - the path has no backslash (Windows-style "images\\thumb\\x.webp")
Remote URLs are skipped, except https://nxrnt.com/... (this site), which
are checked as local files. HTML and CSS comments are ignored.

Run by the deploy workflow before publishing; exits 1 and lists the bad
paths if anything fails. Locally: python3 scripts/check-paths.py
"""
import csv
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
SITE = 'https://nxrnt.com/'
EXTS = {
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.ico',   # images
    '.mp4', '.webm', '.mov', '.m4v',                                     # video
    '.woff', '.woff2', '.otf', '.ttf',                                   # fonts
}
REMOTE = re.compile(r'^([a-z][a-z0-9+.-]*:|//)', re.I)  # http:, data:, mailto:, //host


def is_asset(value):
    clean = re.split(r'[?#]', value.strip(), maxsplit=1)[0]
    return Path(clean.replace('\\', '/')).suffix.lower() in EXTS


def exists_exact(path):
    """True if path (relative to ROOT) exists with exactly this case."""
    current = ROOT
    for part in path.split('/'):
        if part in ('', '.'):
            continue
        if part == '..':
            current = current.parent
            continue
        if not current.is_dir() or part not in {p.name for p in current.iterdir()}:
            return False
        current = current / part
    return current.is_file()


problems = []


def check(value, source, base=''):
    """value: the path as written; base: folder it's relative to (from ROOT)."""
    value = value.strip()
    if not value or not is_asset(value):
        return
    if value.startswith(SITE):
        value = '/' + value[len(SITE):]
    elif REMOTE.match(value):
        return
    if '\\' in value:
        problems.append(f'{source}: {value}  (backslash: use /)')
        return
    path = unquote(re.split(r'[?#]', value, maxsplit=1)[0])
    full = path.lstrip('/') if path.startswith('/') else f'{base}/{path}' if base else path
    if not exists_exact(full):
        problems.append(f'{source}: {value}  (no file with exactly this name and case)')


# ---- index.html: attribute values and inline style url()s ----
class Attrs(HTMLParser):
    def handle_starttag(self, tag, attrs):
        line = f'index.html:{self.getpos()[0]}'
        for name, value in attrs:
            if not value:
                continue
            if name in ('srcset', 'imagesrcset'):
                for candidate in value.split(','):
                    check(candidate.strip().split(' ')[0], line)
            elif name == 'style':
                for url in re.findall(r'url\(\s*[\'"]?([^\'")]+)', value):
                    check(url, line)
            else:
                check(value, line)


Attrs().feed((ROOT / 'index.html').read_text(encoding='utf-8'))

# ---- CSS: url(...) and @import, relative to the CSS file ----
for css in sorted((ROOT / 'css').rglob('*.css')):
    text = css.read_text(encoding='utf-8')
    text = re.sub(r'/\*.*?\*/', lambda m: '\n' * m.group().count('\n'), text, flags=re.S)
    rel = css.relative_to(ROOT).as_posix()
    for m in re.finditer(r'url\(\s*([\'"]?)(.*?)\1\s*\)', text):
        line = text.count('\n', 0, m.start()) + 1
        check(m.group(2), f'{rel}:{line}', css.parent.relative_to(ROOT).as_posix())

# ---- data/: every CSV cell and JSON string (paths are relative to the site root) ----
for f in sorted((ROOT / 'data').rglob('*.csv')):
    rel = f.relative_to(ROOT).as_posix()
    with f.open(encoding='utf-8-sig', newline='') as fh:
        for row_no, row in enumerate(csv.reader(fh), start=1):
            for cell in row:
                check(cell, f'{rel} row {row_no}')


def walk_json(node, rel):
    if isinstance(node, str):
        check(node, rel)
    elif isinstance(node, list):
        for item in node:
            walk_json(item, rel)
    elif isinstance(node, dict):
        for item in node.values():
            walk_json(item, rel)


for f in sorted((ROOT / 'data').rglob('*.json')):
    rel = f.relative_to(ROOT).as_posix()
    walk_json(json.loads(f.read_text(encoding='utf-8')), rel)

if problems:
    print(f'{len(problems)} broken asset path(s): fix the path or the file name.')
    print('Pages is case-sensitive (macOS is not), and paths must use / not \\.')
    for p in problems:
        print(f'  {p}')
    sys.exit(1)
print('All local image, video and font paths exist with matching case.')
