"""Build step: TikTok play counts → data/social.json

Reads the optional "TikTok Link" column of data/projects/shorts.csv and
long.csv, opens each public video page once (no login) and reads its play
count. The site adds that count to the card's total, in place of the
hand-typed "TikTok Views" cell.

Never breaks the build: a link TikTok won't answer for keeps its last good
count (from the live site's data/social.json), and if there's none the
site falls back to the "TikTok Views" cell. The file is gitignored, like
data/youtube.json.

Env: LAST_GOOD_URL  default https://nxrnt.com/data/social.json
Locally: python3 scripts/fetch-tiktok.py
"""
import csv
import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'social.json'
CSVS = [ROOT / 'data/projects/shorts.csv', ROOT / 'data/projects/long.csv']
LAST_GOOD_URL = os.environ.get('LAST_GOOD_URL', 'https://nxrnt.com/data/social.json')
UA = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/131.0 Safari/537.36')


def get(url, timeout=15):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'en'})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.geturl(), res.read().decode('utf-8', 'replace')


def tiktok_links():
    links = []
    for path in CSVS:
        if not path.exists():
            continue
        with path.open(encoding='utf-8-sig', newline='') as f:
            for row in csv.DictReader(f):
                link = (row.get('TikTok Link') or '').strip()
                if link and 'tiktok.com' in link and link not in links:
                    links.append(link)
    return links


def play_count(link):
    final, page = get(link)
    m = re.search(r'/video/(\d+)', final)
    if m:  # the stats that belong to this video id, not a recommended one
        hit = re.search(r'"id":"%s".{0,20000}?"playCount":(\d+)' % m.group(1), page, re.S)
        if hit:
            return int(hit.group(1))
    hit = re.search(r'"playCount":(\d+)', page)
    return int(hit.group(1)) if hit else None


def main():
    links = tiktok_links()
    last = {}
    try:
        last = json.loads(get(LAST_GOOD_URL)[1]).get('tiktok', {})
    except (urllib.error.URLError, ValueError, TimeoutError, AttributeError):
        pass

    counts, failed = {}, []
    for i, link in enumerate(links):
        if i:
            time.sleep(1.5)  # one request at a time, spaced out
        try:
            n = play_count(link)
        except (urllib.error.URLError, TimeoutError, ValueError):
            n = None
        if n is None:
            failed.append(link)
            if link in last:
                counts[link] = last[link]
        else:
            counts[link] = max(n, int(last.get(link) or 0))  # counts never go down

    OUT.write_text(json.dumps({'tiktok': counts, 'updated': int(time.time())}, indent=1) + '\n')
    print(f'TikTok: {len(counts) - len([l for l in failed if l in counts])} fetched, '
          f'{len([l for l in failed if l in counts])} kept from last time, '
          f'{len([l for l in failed if l not in counts])} using the CSV value')
    for link in failed:
        print(f'::warning::TikTok gave no count for {link}')


if __name__ == '__main__':
    main()
