#!/usr/bin/env python3
"""Recomputes an SVG's viewBox to tightly wrap its actual rendered content.

SVG has no live "auto-fit" for viewBox -- it's a static number you have to
supply, and it silently goes stale the moment the content's bounding box
changes (font, size, letter-spacing, text, ...). This script re-derives it
by rendering the file in headless Chrome and reading the real geometry back
via getBBox(), instead of hand-measuring and hardcoding numbers.

Usage:
    python3 scripts/fit-logo-viewbox.py assets/logo.svg [padding]
"""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "google-chrome",
    "chromium",
]


def find_chrome():
    for candidate in CHROME_CANDIDATES:
        if Path(candidate).exists():
            return candidate
        if subprocess.run(["which", candidate], capture_output=True).returncode == 0:
            return candidate
    raise RuntimeError("No Chrome/Chromium binary found")


def measure_bbox(svg_text, chrome):
    # Swap in a huge neutral viewBox so nothing clips during measurement,
    # and wrap everything after </defs> in a group we can call getBBox() on.
    neutral = re.sub(r'viewBox="[^"]*"', 'viewBox="-4000 -4000 8000 8000"', svg_text, count=1)
    head, sep, tail = neutral.partition("</defs>")
    if not sep:
        raise RuntimeError("Expected a </defs> tag in the SVG")
    body, _, closing = tail.rpartition("</svg>")
    wrapped = f'{head}{sep}<g id="__bbox__">{body}</g>{closing}'

    html = f"""<!doctype html><html><body style="margin:0">
{wrapped}
<script>
  const bbox = document.getElementById('__bbox__').getBBox();
  document.title = JSON.stringify({{x:bbox.x,y:bbox.y,width:bbox.width,height:bbox.height}});
</script>
</body></html>"""

    with tempfile.NamedTemporaryFile(suffix=".html", mode="w", delete=False) as f:
        f.write(html)
        html_path = f.name

    result = subprocess.run(
        [chrome, "--headless", "--disable-gpu", "--dump-dom",
         "--virtual-time-budget=2000", f"file://{html_path}"],
        capture_output=True, text=True, timeout=30,
    )
    match = re.search(r"<title>([^<]*)</title>", result.stdout)
    if not match:
        raise RuntimeError("Could not read back bbox from headless Chrome")
    return json.loads(match.group(1))


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    svg_path = Path(sys.argv[1])
    padding = float(sys.argv[2]) if len(sys.argv) > 2 else 15

    svg_text = svg_path.read_text()
    chrome = find_chrome()
    bbox = measure_bbox(svg_text, chrome)

    new_viewbox = (
        f"{bbox['x'] - padding:g} {bbox['y'] - padding:g} "
        f"{bbox['width'] + 2 * padding:g} {bbox['height'] + 2 * padding:g}"
    )
    updated = re.sub(r'viewBox="[^"]*"', f'viewBox="{new_viewbox}"', svg_text, count=1)
    svg_path.write_text(updated)
    print(f"content bbox: {bbox}")
    print(f"new viewBox:  {new_viewbox}")


if __name__ == "__main__":
    main()
