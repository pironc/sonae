#!/usr/bin/env python3
"""Bake map-load-cover contours from an SRTM lat/lon window → topo-paths.json."""
from __future__ import annotations

import argparse
import gzip
import json
import math
import struct
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_JSON = ROOT / "src" / "assets" / "topo-paths.json"
BOUNDS_FILE = Path(__file__).resolve().parent / "topo-bounds.json"
CACHE_DIR = Path("/tmp/srtm")

LAT_MIN, LAT_MAX = 42.01144, 42.31027
LON_MIN, LON_MAX = 79.85939, 80.46409
ROWS, COLS = 180, 280
CONTOUR_STEP_M = 75
INDEX_EVERY = 3
VW, VH = 1200, 800
RDP_EPS = 0.18
CHAIKIN_ITERS = 2

_TILES: dict[tuple[int, int], list[list[float]]] = {}


def tile_name(lat_s: int, lon_w: int) -> str:
    ns = "N" if lat_s >= 0 else "S"
    ew = "E" if lon_w >= 0 else "W"
    return f"{ns}{abs(lat_s):02d}{ew}{abs(lon_w):03d}"


def download_tile(lat_s: int, lon_w: int) -> Path:
    name = tile_name(lat_s, lon_w)
    dest = CACHE_DIR / f"{name}.hgt"
    if dest.exists() and dest.stat().st_size > 1_000_000:
        return dest
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    url = (
        f"https://s3.amazonaws.com/elevation-tiles-prod/skadi/"
        f"{name[:3]}/{name}.hgt.gz"
    )
    gz = dest.with_suffix(".hgt.gz")
    print(f"Downloading {url} …", flush=True)
    urllib.request.urlretrieve(url, gz)
    with gzip.open(gz, "rb") as f_in, open(dest, "wb") as f_out:
        f_out.write(f_in.read())
    gz.unlink(missing_ok=True)
    return dest


def load_hgt(path: Path) -> list[list[float]]:
    data = path.read_bytes()
    n = int(math.sqrt(len(data) / 2))
    assert n * n * 2 == len(data)
    grid: list[list[float]] = []
    for r in range(n):
        row: list[float] = []
        for c in range(n):
            v = struct.unpack_from(">h", data, (r * n + c) * 2)[0]
            row.append(float("nan") if v == -32768 else float(v))
        grid.append(row)
    return grid


def get_tile(lat_s: int, lon_w: int) -> list[list[float]]:
    key = (lat_s, lon_w)
    if key not in _TILES:
        _TILES[key] = load_hgt(download_tile(lat_s, lon_w))
    return _TILES[key]


def sample_elev(lat: float, lon: float) -> float:
    lat_s = math.floor(lat)
    lon_w = math.floor(lon)
    if lat == lat_s + 1:
        lat_s += 1
    if lon == lon_w + 1:
        lon_w += 1
    grid = get_tile(lat_s, lon_w)
    n = len(grid)
    rf = ((lat_s + 1) - lat) * (n - 1)
    cf = (lon - lon_w) * (n - 1)
    rf = min(max(rf, 0.0), float(n - 1))
    cf = min(max(cf, 0.0), float(n - 1))
    r0 = min(max(int(rf), 0), n - 2)
    c0 = min(max(int(cf), 0), n - 2)
    fr = min(max(rf - r0, 0.0), 1.0)
    fc = min(max(cf - c0, 0.0), 1.0)
    z00, z10 = grid[r0][c0], grid[r0 + 1][c0]
    z01, z11 = grid[r0][c0 + 1], grid[r0 + 1][c0 + 1]
    vals = [v for v in (z00, z01, z10, z11) if not math.isnan(v)]
    if len(vals) < 4:
        return sum(vals) / len(vals) if vals else 0.0
    top = z00 * (1 - fc) + z01 * fc
    bot = z10 * (1 - fc) + z11 * fc
    return top * (1 - fr) + bot * fr


def sample_window() -> list[list[float]]:
    out: list[list[float]] = []
    for i in range(ROWS):
        lat = LAT_MAX - (LAT_MAX - LAT_MIN) * i / (ROWS - 1)
        out.append(
            [
                sample_elev(lat, LON_MIN + (LON_MAX - LON_MIN) * j / (COLS - 1))
                for j in range(COLS)
            ]
        )
    return out


def cell_segments(z00, z10, z01, z11, level, i, j):
    bits = (
        (1 if z00 >= level else 0)
        | (2 if z01 >= level else 0)
        | (4 if z11 >= level else 0)
        | (8 if z10 >= level else 0)
    )
    if bits in (0, 15):
        return []

    def edge(e):
        if e == 0:
            t = 0.5 if z01 == z00 else (level - z00) / (z01 - z00)
            return (j + t, i)
        if e == 1:
            t = 0.5 if z11 == z01 else (level - z01) / (z11 - z01)
            return (j + 1, i + t)
        if e == 2:
            t = 0.5 if z11 == z10 else (level - z10) / (z11 - z10)
            return (j + t, i + 1)
        t = 0.5 if z10 == z00 else (level - z00) / (z10 - z00)
        return (j, i + t)

    cases = {
        1: (0, 3), 2: (0, 1), 3: (1, 3), 4: (1, 2), 5: (0, 1, 2, 3),
        6: (0, 2), 7: (2, 3), 8: (2, 3), 9: (0, 2), 10: (0, 3, 1, 2),
        11: (1, 2), 12: (1, 3), 13: (0, 1), 14: (0, 3),
    }
    edges = cases.get(bits, ())
    return [(edge(edges[k]), edge(edges[k + 1])) for k in range(0, len(edges), 2)]


def snap_pt(p, prec=5):
    return (round(p[0], prec), round(p[1], prec))


def merge_near_ends(polys, tol=0.4):
    if len(polys) < 2:
        return polys
    alive = [True] * len(polys)
    changed = True
    while changed:
        changed = False
        for i in range(len(polys)):
            if not alive[i]:
                continue
            for j in range(i + 1, len(polys)):
                if not alive[j]:
                    continue
                a0, a1 = polys[i][0], polys[i][-1]
                b0, b1 = polys[j][0], polys[j][-1]

                def man(p, q):
                    return abs(p[0] - q[0]) + abs(p[1] - q[1])

                cands = (
                    (man(a1, b0), polys[i] + polys[j][1:]),
                    (man(a1, b1), polys[i] + list(reversed(polys[j][:-1]))),
                    (man(a0, b1), polys[j] + polys[i][1:]),
                    (man(a0, b0), list(reversed(polys[j])) + polys[i][1:]),
                )
                best_d, best_poly = min(cands, key=lambda t: t[0])
                if best_d <= tol:
                    polys[i] = best_poly
                    alive[j] = False
                    changed = True
                    break
            if changed:
                break
    return [p for k, p in enumerate(polys) if alive[k]]


def contours_for_level(elev, level):
    rows, cols = len(elev), len(elev[0])
    segs = []
    for i in range(rows - 1):
        for j in range(cols - 1):
            for a, b in cell_segments(
                elev[i][j], elev[i + 1][j], elev[i][j + 1], elev[i + 1][j + 1], level, i, j
            ):
                a, b = snap_pt(a), snap_pt(b)
                if a != b:
                    segs.append((a, b))
    adj: dict = {}
    for si, (a, b) in enumerate(segs):
        adj.setdefault(a, []).append((b, si))
        adj.setdefault(b, []).append((a, si))
    used = [False] * len(segs)
    polys = []

    def extend(poly, forward):
        while True:
            tip = poly[-1] if forward else poly[0]
            prev = (
                poly[-2]
                if forward and len(poly) > 1
                else (poly[1] if (not forward and len(poly) > 1) else tip)
            )
            nxt, nsi = None, -1
            for nb, si in adj.get(tip, []):
                if used[si] or nb == prev:
                    continue
                nxt, nsi = nb, si
                break
            if nxt is None:
                return
            used[nsi] = True
            if forward:
                poly.append(nxt)
            else:
                poly.insert(0, nxt)

    seed_order = []
    for si, (a, b) in enumerate(segs):
        if len(adj.get(a, [])) == 1 or len(adj.get(b, [])) == 1:
            seed_order.append(si)
    for si in range(len(segs)):
        if si not in seed_order:
            seed_order.append(si)
    for si in seed_order:
        if used[si]:
            continue
        a, b = segs[si]
        used[si] = True
        if len(adj.get(a, [])) == 1:
            poly = [a, b]
        elif len(adj.get(b, [])) == 1:
            poly = [b, a]
        else:
            poly = [a, b]
        extend(poly, True)
        extend(poly, False)
        if len(poly) >= 3:
            polys.append(poly)
    return merge_near_ends(polys)


def rdp(points, eps):
    if len(points) < 3:
        return points

    def perp(p, a, b):
        ax, ay = a
        bx, by = b
        px, py = p
        dx, dy = bx - ax, by - ay
        if dx == 0 and dy == 0:
            return math.hypot(px - ax, py - ay)
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
        return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

    def rec(pts):
        if len(pts) < 3:
            return pts
        a, b = pts[0], pts[-1]
        dmax, idx = -1.0, 0
        for i in range(1, len(pts) - 1):
            d = perp(pts[i], a, b)
            if d > dmax:
                dmax, idx = d, i
        if dmax > eps:
            return rec(pts[: idx + 1])[:-1] + rec(pts[idx:])
        return [a, b]

    return rec(points)


def chaikin(points, closed=False):
    if len(points) < 3:
        return points
    out = []
    n = len(points)
    last = n if closed else n - 1
    if not closed:
        out.append(points[0])
    for i in range(last):
        p, q = points[i], points[(i + 1) % n]
        out.append((0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]))
        out.append((0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]))
    if not closed:
        out.append(points[-1])
    return out


def to_norm(paths, levels):
    level_index = {lv: i for i, lv in enumerate(levels)}
    staged = []
    for level, poly in paths:
        closed = abs(poly[0][0] - poly[-1][0]) + abs(poly[0][1] - poly[-1][1]) < 0.75
        work = list(poly)
        if closed and work[0] != work[-1]:
            work.append(work[0])
        simplified = rdp(work, RDP_EPS * 0.7)
        if len(simplified) < 3:
            continue
        smooth = simplified
        for _ in range(CHAIKIN_ITERS):
            smooth = chaikin(smooth, closed=closed)
        smooth = rdp(smooth, RDP_EPS * 0.28)
        if len(smooth) < 3:
            continue
        if closed and smooth[0] != smooth[-1]:
            smooth = list(smooth) + [smooth[0]]
        xs = [p[0] / (COLS - 1) for p in smooth]
        ys = [p[1] / (ROWS - 1) for p in smooth]
        if max(xs) - min(xs) < 0.008 and max(ys) - min(ys) > 0.3:
            continue
        weight = 1 if level_index.get(level, 0) % INDEX_EVERY == 0 else 0
        pts = [[round(x, 5), round(y, 5)] for x, y in zip(xs, ys)]
        dedup = [pts[0]]
        for pt in pts[1:]:
            if pt != dedup[-1]:
                dedup.append(pt)
        if len(dedup) >= 2:
            staged.append((level, weight, dedup))

    by_level: dict = {}
    for level, weight, pts in staged:
        by_level.setdefault(level, []).append((weight, pts))
    out = []
    for _level, items in by_level.items():
        polys = [list(pts) for _, pts in items]
        weights = [w for w, _ in items]
        alive = [True] * len(polys)
        tol = 0.01
        changed = True
        while changed:
            changed = False
            for i in range(len(polys)):
                if not alive[i]:
                    continue
                for j in range(i + 1, len(polys)):
                    if not alive[j]:
                        continue
                    a0, a1 = polys[i][0], polys[i][-1]
                    b0, b1 = polys[j][0], polys[j][-1]

                    def d(p, q):
                        return abs(p[0] - q[0]) + abs(p[1] - q[1])

                    cands = (
                        (d(a1, b0), polys[i][:-1] + [a1] + polys[j][1:]),
                        (d(a1, b1), polys[i][:-1] + [a1] + list(reversed(polys[j][:-1]))),
                        (d(a0, b1), polys[j][:-1] + [b1] + polys[i][1:]),
                        (d(a0, b0), list(reversed(polys[j][1:])) + [b0] + polys[i][1:]),
                    )
                    best = min(cands, key=lambda t: t[0])
                    if best[0] <= tol:
                        polys[i] = best[1]
                        alive[j] = False
                        changed = True
                        break
                if changed:
                    break
        for i, on in enumerate(alive):
            if not on:
                continue
            gridish = [(p[0] * (COLS - 1), p[1] * (ROWS - 1)) for p in polys[i]]
            slim = rdp(gridish, RDP_EPS * 0.4)
            if len(slim) < 2:
                continue
            pts = [[round(p[0] / (COLS - 1), 5), round(p[1] / (ROWS - 1), 5)] for p in slim]
            dedup = [pts[0]]
            for pt in pts[1:]:
                if pt != dedup[-1]:
                    dedup.append(pt)
            if len(dedup) >= 2:
                out.append({"w": weights[i], "p": dedup})
    return out


def bake_window(
    lat_min: float,
    lat_max: float,
    lon_min: float,
    lon_max: float,
    *,
    rows: int = 180,
    cols: int = 280,
    step_m: int = 75,
    write_assets: bool = False,
) -> dict:
    """Sample SRTM + marching-squares → {vw,vh,paths,zmin,zmax,bounds}."""
    global LAT_MIN, LAT_MAX, LON_MIN, LON_MAX, ROWS, COLS, CONTOUR_STEP_M

    if lat_max <= lat_min or lon_max <= lon_min:
        raise ValueError("need lat_max>lat_min and lon_max>lon_min")

    LAT_MIN, LAT_MAX = lat_min, lat_max
    LON_MIN, LON_MAX = lon_min, lon_max
    ROWS, COLS = rows, cols
    CONTOUR_STEP_M = step_m

    elev = sample_window()
    flat = [z for row in elev for z in row]
    zmin, zmax = min(flat), max(flat)
    lo = math.ceil(zmin / CONTOUR_STEP_M) * CONTOUR_STEP_M
    hi = math.floor(zmax / CONTOUR_STEP_M) * CONTOUR_STEP_M
    levels = list(range(lo, hi + 1, CONTOUR_STEP_M)) if lo <= hi else []
    raw = []
    for level in levels:
        for poly in contours_for_level(elev, level):
            raw.append((level, poly))
    paths = to_norm(raw, levels)
    result = {
        "vw": VW,
        "vh": VH,
        "paths": paths,
        "zmin": zmin,
        "zmax": zmax,
        "levels": len(levels),
        "raw": len(raw),
        "bounds": {
            "lat_min": lat_min,
            "lat_max": lat_max,
            "lon_min": lon_min,
            "lon_max": lon_max,
        },
    }
    if write_assets:
        OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
        OUT_JSON.write_text(
            json.dumps({"vw": VW, "vh": VH, "paths": paths}, separators=(",", ":"))
        )
        BOUNDS_FILE.write_text(json.dumps(result["bounds"], indent=2) + "\n")
        result["wrote"] = {
            "json": str(OUT_JSON),
            "bounds": str(BOUNDS_FILE),
        }
    return result


def main():
    ap = argparse.ArgumentParser(description="Bake map-load-cover contours from an SRTM window.")
    ap.add_argument("--lat-min", type=float, default=LAT_MIN)
    ap.add_argument("--lat-max", type=float, default=LAT_MAX)
    ap.add_argument("--lon-min", type=float, default=LON_MIN)
    ap.add_argument("--lon-max", type=float, default=LON_MAX)
    ap.add_argument("--rows", type=int, default=ROWS)
    ap.add_argument("--cols", type=int, default=COLS)
    ap.add_argument("--step-m", type=int, default=CONTOUR_STEP_M)
    args = ap.parse_args()

    result = bake_window(
        args.lat_min,
        args.lat_max,
        args.lon_min,
        args.lon_max,
        rows=args.rows,
        cols=args.cols,
        step_m=args.step_m,
        write_assets=True,
    )
    print(
        f"Elevation {result['zmin']:.0f}–{result['zmax']:.0f} m "
        f"({args.lat_min}–{args.lat_max}N, {args.lon_min}–{args.lon_max}E)"
    )
    print(f"Wrote {OUT_JSON} — {len(result['paths'])} paths, {OUT_JSON.stat().st_size} bytes")


if __name__ == "__main__":
    main()
