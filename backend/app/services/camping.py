"""Find practical wild-camping pitches near a route checkpoint.

Official tourism=camp_site / picnic_site are *not* wild camping — hikers who
asked for tent/bivouac want an unmarked flat patch. We sample a small DEM grid
(Open-Meteo ~90 m), estimate local slope, and pick the flattest cell near the
checkpoint, preferring slightly *below* a crest/col (wind, no usable ground on
the saddle itself).

Resolution is coarse — good enough to leave a windy col for a nearby terrace,
not to certify a legal or perfect pitch.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import httpx

from app.services.meteorology import fetch_elevations

# ~7×7 grid ≈ 49 samples, well under the elevation batch limit of 100.
_GRID_HALF = 3
_GRID_STEP_M = 90.0
# Prefer pitches gentler than this (approximate).
_MAX_SLOPE_DEG = 10.0
# How far below the reference (col) we still accept as "nearby terrace".
_MAX_DROP_M = 120.0


@dataclass(frozen=True)
class CampSpot:
    lat: float
    lon: float
    elevation_m: float
    slope_deg: float
    source: str  # "dem"


def _offset_point(
    lat: float,
    lon: float,
    *,
    north_m: float,
    east_m: float,
) -> tuple[float, float]:
    dlat = north_m / 111_000.0
    dlon = east_m / (111_000.0 * max(0.2, math.cos(math.radians(lat))))
    return lat + dlat, lon + dlon


def _slope_deg(
    elev: list[list[float | None]],
    row: int,
    col: int,
    step_m: float,
) -> float | None:
    """Finite-difference slope from a 3×3 neighbourhood (degrees)."""
    center = elev[row][col]
    if center is None:
        return None
    east = elev[row][col + 1] if col + 1 < len(elev[row]) else None
    west = elev[row][col - 1] if col - 1 >= 0 else None
    north = elev[row - 1][col] if row - 1 >= 0 else None
    south = elev[row + 1][col] if row + 1 < len(elev) else None

    dz_dx = None
    if east is not None and west is not None:
        dz_dx = (east - west) / (2 * step_m)
    elif east is not None:
        dz_dx = (east - center) / step_m
    elif west is not None:
        dz_dx = (center - west) / step_m

    dz_dy = None
    if north is not None and south is not None:
        dz_dy = (north - south) / (2 * step_m)
    elif north is not None:
        dz_dy = (north - center) / step_m
    elif south is not None:
        dz_dy = (center - south) / step_m

    if dz_dx is None or dz_dy is None:
        return None
    return math.degrees(math.atan(math.hypot(dz_dx, dz_dy)))


async def find_camp_spot_near(
    lat: float,
    lon: float,
    *,
    reference_elevation_m: float | None = None,
) -> CampSpot | None:
    """Best practical wild-camp pitch near (lat, lon) from DEM slope only."""
    half = _GRID_HALF
    step = _GRID_STEP_M
    samples: list[tuple[float, float]] = []
    index_of: dict[tuple[int, int], int] = {}
    for row in range(-half, half + 1):
        for col in range(-half, half + 1):
            index_of[(row, col)] = len(samples)
            samples.append(
                _offset_point(lat, lon, north_m=row * step, east_m=col * step)
            )

    try:
        elevations = await fetch_elevations(samples)
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        return None
    if len(elevations) != len(samples):
        return None

    size = 2 * half + 1
    grid: list[list[float | None]] = [
        [None for _ in range(size)] for _ in range(size)
    ]
    for (row, col), idx in index_of.items():
        grid[row + half][col + half] = float(elevations[idx])

    ref = (
        float(reference_elevation_m)
        if reference_elevation_m is not None
        else float(elevations[index_of[(0, 0)]])
    )

    candidates: list[tuple[float, float, float, float, float, float]] = []
    for row in range(size):
        for col in range(size):
            elev = grid[row][col]
            if elev is None:
                continue
            slope = _slope_deg(grid, row, col, step)
            if slope is None or slope > _MAX_SLOPE_DEG:
                continue
            drop = ref - elev
            if drop < -15:  # don't climb above the col/crest
                continue
            if drop > _MAX_DROP_M:
                continue
            r = row - half
            c = col - half
            dist_m = math.hypot(r * step, c * step)
            plat, plon = samples[index_of[(r, c)]]
            candidates.append((slope, -drop, dist_m, plat, plon, elev))

    if not candidates:
        return None

    candidates.sort(key=lambda row: (row[0], row[1], row[2]))
    slope, _neg_drop, _dist, plat, plon, elev = candidates[0]
    return CampSpot(
        lat=plat,
        lon=plon,
        elevation_m=elev,
        slope_deg=slope,
        source="dem",
    )
