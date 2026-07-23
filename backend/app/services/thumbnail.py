"""Bake a Strava-style My Routes card thumbnail from MapTiler raster tiles.

Static Maps requires a paid MapTiler plan (free keys get HTTP 403). Tile
endpoints work on the free tier, so we stitch outdoor-v2 raster tiles for the
route bbox and draw the polyline (no waypoints). Soft-fails to None on any
error — the route save still succeeds and the UI falls back to an SVG path.

Framing matches Strava activity cards: the *entire* route fits inside the
640×360 frame with margin (contain + expand bbox to card aspect). Never
cover-crop — that was clipping tall loops at the top/bottom.
"""

from __future__ import annotations

import asyncio
import logging
import math
from io import BytesIO
from typing import Sequence

import httpx
from PIL import Image, ImageDraw

from app.config import get_settings

logger = logging.getLogger(__name__)

_PATH_MAX = 200
_OUT_W = 640
_OUT_H = 360
_OUT_ASPECT = _OUT_W / _OUT_H
_TILE = 512
_STROKE = (37, 99, 235, 255)  # #2563eb
# Card is 640×360; thin strokes disappear on terrain. Match Strava-ish weight.
_STROKE_WIDTH = 12
_HALO_WIDTH = 18
_TIMEOUT_S = 30.0
_MAP_ID = "outdoor-v2"
_MAX_TILES = 16  # fair-use cap per bake
# Fraction of the geographic span added on each side (Strava-like margin).
_PAD = 0.18


def _clean_path(
    path: Sequence[tuple[float, float] | list[float]],
) -> list[tuple[float, float]]:
    cleaned: list[tuple[float, float]] = []
    for point in path:
        if isinstance(point, (list, tuple)) and len(point) >= 2:
            cleaned.append((float(point[0]), float(point[1])))
    return cleaned


def _downsample(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Even sample for drawing only — bbox always uses the full path."""
    if len(points) <= _PATH_MAX:
        return points
    step = max(1, (len(points) - 1) / (_PATH_MAX - 1))
    sampled = [points[int(round(i * step))] for i in range(_PATH_MAX - 1)]
    sampled.append(points[-1])
    return sampled


def _latlon_to_world(lat: float, lon: float, zoom: int) -> tuple[float, float]:
    """Web Mercator pixel coords at `zoom` for MapTiler {_TILE}-px tiles."""
    scale = _TILE * (2**zoom)
    x = (lon + 180.0) / 360.0 * scale
    siny = math.sin(math.radians(lat))
    siny = min(max(siny, -0.9999), 0.9999)
    y = (0.5 - math.log((1.0 + siny) / (1.0 - siny)) / (4.0 * math.pi)) * scale
    return x, y


def _padded_world_box(
    min_lat: float,
    max_lat: float,
    min_lon: float,
    max_lon: float,
    zoom: int,
) -> tuple[float, float, float, float]:
    """Route bbox → world pixels with margin, then expand to card aspect ratio.

    Expanding to 16:9 (instead of cover-cropping later) keeps the whole route
    visible — same framing idea as Strava activity cards.
    """
    x_nw, y_nw = _latlon_to_world(max_lat, min_lon, zoom)
    x_se, y_se = _latlon_to_world(min_lat, max_lon, zoom)
    left = min(x_nw, x_se)
    right = max(x_nw, x_se)
    top = min(y_nw, y_se)
    bottom = max(y_nw, y_se)

    w = max(right - left, 1.0)
    h = max(bottom - top, 1.0)
    pad_x = max(w * _PAD, 8.0)
    pad_y = max(h * _PAD, 8.0)
    left -= pad_x
    right += pad_x
    top -= pad_y
    bottom += pad_y

    w = right - left
    h = bottom - top
    if w / h < _OUT_ASPECT:
        # Too tall — widen so the card doesn't crop top/bottom.
        target_w = h * _OUT_ASPECT
        extra = (target_w - w) / 2
        left -= extra
        right += extra
    else:
        # Too wide — heighten.
        target_h = w / _OUT_ASPECT
        extra = (target_h - h) / 2
        top -= extra
        bottom += extra

    return left, right, top, bottom


def _choose_zoom(
    min_lat: float, max_lat: float, min_lon: float, max_lon: float
) -> int:
    """Largest zoom where the padded, aspect-expanded bbox fits the tile cap."""
    for z in range(14, 4, -1):
        left, right, top, bottom = _padded_world_box(
            min_lat, max_lat, min_lon, max_lon, z
        )
        w = right - left
        h = bottom - top
        tiles = math.ceil(w / _TILE) * math.ceil(h / _TILE)
        if tiles <= _MAX_TILES:
            return z
    return 5


async def _fetch_tile(
    client: httpx.AsyncClient, key: str, z: int, x: int, y: int
) -> Image.Image | None:
    n = 2**z
    if x < 0 or y < 0 or x >= n or y >= n:
        return None
    url = f"https://api.maptiler.com/maps/{_MAP_ID}/{z}/{x}/{y}.png"
    try:
        response = await client.get(url, params={"key": key})
        if response.status_code != 200 or not response.content:
            logger.info("MapTiler tile %s/%s/%s HTTP %s", z, x, y, response.status_code)
            return None
        return Image.open(BytesIO(response.content)).convert("RGBA")
    except Exception as exc:  # noqa: BLE001 — soft-fail bake
        logger.info("MapTiler tile %s/%s/%s error: %s", z, x, y, exc)
        return None


async def bake_route_thumbnail(
    path: Sequence[tuple[float, float] | list[float]],
) -> tuple[bytes, str] | None:
    """Compose a terrain thumbnail for `path` ([lat, lon] pairs).

    Returns `(bytes, content_type)` or None on any failure.
    """
    settings = get_settings()
    key = (settings.maptiler_api_key or "").strip()
    if not key:
        return None

    all_points = _clean_path(path)
    if len(all_points) < 2:
        return None

    # Bbox from every point so a downsampled draw never shrinks the frame.
    lats = [p[0] for p in all_points]
    lons = [p[1] for p in all_points]
    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)
    # Avoid zero-size bbox (tiny out-and-back).
    if max_lat - min_lat < 0.001:
        min_lat -= 0.001
        max_lat += 0.001
    if max_lon - min_lon < 0.001:
        min_lon -= 0.001
        max_lon += 0.001

    draw_points = _downsample(all_points)

    zoom = _choose_zoom(min_lat, max_lat, min_lon, max_lon)
    left, right, top, bottom = _padded_world_box(
        min_lat, max_lat, min_lon, max_lon, zoom
    )

    tx0 = int(math.floor(left / _TILE))
    ty0 = int(math.floor(top / _TILE))
    tx1 = int(math.floor((right - 1e-6) / _TILE))
    ty1 = int(math.floor((bottom - 1e-6) / _TILE))

    cols = tx1 - tx0 + 1
    rows = ty1 - ty0 + 1
    while cols * rows > _MAX_TILES and zoom > 4:
        zoom -= 1
        left, right, top, bottom = _padded_world_box(
            min_lat, max_lat, min_lon, max_lon, zoom
        )
        tx0 = int(math.floor(left / _TILE))
        ty0 = int(math.floor(top / _TILE))
        tx1 = int(math.floor((right - 1e-6) / _TILE))
        ty1 = int(math.floor((bottom - 1e-6) / _TILE))
        cols = tx1 - tx0 + 1
        rows = ty1 - ty0 + 1
    if cols * rows > _MAX_TILES:
        logger.info("Thumbnail bbox too large (%sx%s tiles); skip", cols, rows)
        return None

    canvas = Image.new("RGBA", (cols * _TILE, rows * _TILE), (243, 241, 236, 255))
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT_S) as client:
            jobs = [
                _fetch_tile(client, key, zoom, tx, ty)
                for ty in range(ty0, ty1 + 1)
                for tx in range(tx0, tx1 + 1)
            ]
            tiles = await asyncio.gather(*jobs)
        i = 0
        for ty in range(ty0, ty1 + 1):
            for tx in range(tx0, tx1 + 1):
                tile = tiles[i]
                i += 1
                if tile is None:
                    continue
                if tile.size != (_TILE, _TILE):
                    tile = tile.resize((_TILE, _TILE), Image.Resampling.BILINEAR)
                canvas.paste(tile, ((tx - tx0) * _TILE, (ty - ty0) * _TILE))
    except httpx.HTTPError as exc:
        logger.info("MapTiler thumbnail tile fetch error: %s", exc)
        return None

    crop_l = max(0, int(math.floor(left - tx0 * _TILE)))
    crop_t = max(0, int(math.floor(top - ty0 * _TILE)))
    crop_r = min(canvas.width, int(math.ceil(right - tx0 * _TILE)))
    crop_b = min(canvas.height, int(math.ceil(bottom - ty0 * _TILE)))
    if crop_r - crop_l < 8 or crop_b - crop_t < 8:
        return None
    view = canvas.crop((crop_l, crop_t, crop_r, crop_b))

    draw = ImageDraw.Draw(view)
    line: list[tuple[float, float]] = []
    for lat, lon in draw_points:
        wx, wy = _latlon_to_world(lat, lon, zoom)
        line.append((wx - tx0 * _TILE - crop_l, wy - ty0 * _TILE - crop_t))
    if len(line) >= 2:
        # Soft white halo then blue core (reads on both light and dark terrain).
        draw.line(line, fill=(255, 255, 255, 230), width=_HALO_WIDTH, joint="curve")
        draw.line(line, fill=_STROKE, width=_STROKE_WIDTH, joint="curve")

    # Contain-fit into 640×360 (never cover-crop — that clipped tall routes).
    scale = min(_OUT_W / view.width, _OUT_H / view.height)
    scaled = view.resize(
        (max(1, int(view.width * scale)), max(1, int(view.height * scale))),
        Image.Resampling.LANCZOS,
    )
    out = Image.new("RGB", (_OUT_W, _OUT_H), (243, 241, 236))
    paste_x = (_OUT_W - scaled.width) // 2
    paste_y = (_OUT_H - scaled.height) // 2
    out.paste(scaled.convert("RGB"), (paste_x, paste_y))

    buf = BytesIO()
    out.save(buf, format="WEBP", quality=82, method=4)
    return buf.getvalue(), "image/webp"
