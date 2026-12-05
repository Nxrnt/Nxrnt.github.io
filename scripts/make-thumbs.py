"""Make the small (300px wide) copies of the local card thumbnails.

The cards ask for these through srcset (js/main.js, makeWorkCard): a Short
card is 160-200px wide, so on a 1x screen the 540px original is ~3x more
pixels than needed. For each image in images/thumb/ this writes
<name>-300.webp next to it, unless that file is already newer.

Run by the deploy workflow, so a new thumbnail gets its copy on the next
deploy. Locally: pip install pillow, then python3 scripts/make-thumbs.py
"""
from pathlib import Path

from PIL import Image

WIDTH = 300
ROOT = Path(__file__).resolve().parent.parent
FOLDER = ROOT / 'images' / 'thumb'

if not FOLDER.is_dir():
    raise SystemExit('No images/thumb folder, nothing to do')

for src in sorted(FOLDER.iterdir()):
    if src.suffix.lower() not in {'.webp', '.png', '.jpg', '.jpeg'} or src.stem.endswith(f'-{WIDTH}'):
        continue
    out = src.with_name(f'{src.stem}-{WIDTH}.webp')
    if out.exists() and out.stat().st_mtime >= src.stat().st_mtime:
        continue
    with Image.open(src) as im:
        if im.width <= WIDTH:
            continue
        h = round(im.height * WIDTH / im.width)
        im.convert('RGB').resize((WIDTH, h), Image.LANCZOS).save(out, quality=82, method=6)
    print(f'{out.relative_to(ROOT)}  {WIDTH}x{h}')
