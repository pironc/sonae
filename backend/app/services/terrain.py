"""Elevations from MapTiler terrain-RGB tiles.

Much finer than the Open-Meteo elevation API (a ~90 m grid, 100 points per
request): at zoom 12 a pixel is ~14 m, and the cost is per tile, not per
point, so a profile can be sampled every 25 m. Used for the stored route
profile; returns None (caller falls back) without a key or on any tile error.
"""

from __future__ import annotations

import asyncio
import logging
from io import BytesIO

import httpx
from PIL import Image

from app.config import get_settings
from app.services.thumbnail import _TILE, _latlon_to_world

logger = logging.getLogger(__name__)

# Finest zoom first; drop a level while a route would need too many tiles
# (each is ~200 kB to download and decode).
_ZOOMS = (12, 11, 10)
_MAX_TILES = 40
# Tiles are decoded one at a time per worker: memory stays flat on a small VM.
_CONCURRENCY = 4
_TIMEOUT_S = 30.0


def decode_height(rgb: tuple[int, int, int]) -> float:
    """Terrain-RGB: metres = -10000 + (R * 256^2 + G * 256 + B) * 0.1."""
    r, g, b = rgb
    return -10000.0 + (r * 65536 + g * 256 + b) * 0.1


def _tile_groups(
    points: list[tuple[float, float]], zoom: int
) -> dict[tuple[int, int], list[tuple[int, float, float]]]:
    """tile (x, y) -> [(point index, pixel x, pixel y within the tile), ...]."""
    groups: dict[tuple[int, int], list[tuple[int, float, float]]] = {}
    for index, (lat, lon) in enumerate(points):
        wx, wy = _latlon_to_world(lat, lon, zoom)
        tile = (int(wx // _TILE), int(wy // _TILE))
        groups.setdefault(tile, []).append((index, wx - tile[0] * _TILE, wy - tile[1] * _TILE))
    return groups


def _bilinear(pixels, x: float, y: float) -> float:
    """Height at fractional pixel (x, y); neighbours are clamped to the tile."""
    x0 = min(max(int(x - 0.5), 0), _TILE - 1)
    y0 = min(max(int(y - 0.5), 0), _TILE - 1)
    x1, y1 = min(x0 + 1, _TILE - 1), min(y0 + 1, _TILE - 1)
    fx = min(max(x - 0.5 - x0, 0.0), 1.0)
    fy = min(max(y - 0.5 - y0, 0.0), 1.0)
    top = decode_height(pixels[x0, y0]) * (1 - fx) + decode_height(pixels[x1, y0]) * fx
    bottom = decode_height(pixels[x0, y1]) * (1 - fx) + decode_height(pixels[x1, y1]) * fx
    return top * (1 - fy) + bottom * fy


async def sample_terrain_elevations(points: list[tuple[float, float]]) -> list[float] | None:
    key = get_settings().maptiler_api_key
    if not key or not points:
        return None
    for zoom in _ZOOMS:
        groups = _tile_groups(points, zoom)
        if len(groups) <= _MAX_TILES:
            break
    else:
        return None

    heights: list[float | None] = [None] * len(points)
    gate = asyncio.Semaphore(_CONCURRENCY)

    async def load(client: httpx.AsyncClient, tile: tuple[int, int]) -> None:
        async with gate:
            url = f"https://api.maptiler.com/tiles/terrain-rgb-v2/{zoom}/{tile[0]}/{tile[1]}.webp"
            response = await client.get(url, params={"key": key})
            response.raise_for_status()
            image = Image.open(BytesIO(response.content)).convert("RGB")
            if image.size != (_TILE, _TILE):
                raise ValueError(f"unexpected terrain tile size {image.size}")
            pixels = image.load()
            for index, x, y in groups[tile]:
                heights[index] = _bilinear(pixels, x, y)

    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT_S) as client:
            await asyncio.gather(*(load(client, tile) for tile in groups))
    except Exception as exc:  # noqa: BLE001 -- soft-fail: caller has a fallback
        logger.info("Terrain tiles failed at z%s: %s", zoom, type(exc).__name__)
        return None
    return [round(h, 1) for h in heights] if all(h is not None for h in heights) else None


def _self_check() -> None:
    assert decode_height((1, 134, 160)) == 0.0  # 100000 * 0.1 - 10000
    assert abs(decode_height((1, 228, 1)) - 2390.5) < 1e-6
    # A flat tile interpolates to its own height anywhere, edges included.
    flat = {(x, y): (1, 228, 1) for x in (0, 1, _TILE - 2, _TILE - 1) for y in (0, 1, _TILE - 1)}
    assert abs(_bilinear(flat, 0.2, 0.2) - 2390.5) < 1e-6
    assert abs(_bilinear(flat, _TILE - 0.1, 0.7) - 2390.5) < 1e-6
    # A west-to-east ramp is read halfway between two pixel centres.
    west, east = (1, 134, 160), (1, 134, 180)  # 0 m and 2 m
    ramp = {(0, 0): west, (1, 0): east, (0, 1): west, (1, 1): east}
    assert abs(_bilinear(ramp, 1.0, 0.5) - 1.0) < 1e-6
    # Two nearby points share a tile; a far one does not.
    groups = _tile_groups([(42.38, 2.12), (42.381, 2.121), (43.5, 5.0)], 12)
    assert sorted(len(v) for v in groups.values()) == [1, 2]


if __name__ == "__main__":
    _self_check()
    print("ok")
