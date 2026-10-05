"""Shared geospatial utilities."""
from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from typing import TypeVar

T = TypeVar("T")

# Mean Earth radius in km (IUGG).
EARTH_RADIUS_KM = 6371.0088


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Great-circle distance in km between two (lat, lon) points."""
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    h = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def clean_latlon_path(path: Iterable[object]) -> list[tuple[float, float]]:
    """Coerce a loosely typed path (lists/tuples, e.g. from JSONB) to float
    ``(lat, lon)`` tuples, dropping malformed entries."""
    cleaned: list[tuple[float, float]] = []
    for point in path:
        if isinstance(point, (list, tuple)) and len(point) >= 2:
            cleaned.append((float(point[0]), float(point[1])))
    return cleaned


def downsample_even(points: Sequence[T], max_points: int) -> list[T]:
    """At most ``max_points`` evenly spaced samples, always keeping both endpoints.

    ``max_points`` must be >= 2. Returns a copy when no thinning is needed.
    """
    if len(points) <= max_points:
        return list(points)
    step = (len(points) - 1) / (max_points - 1)
    sampled = [points[round(i * step)] for i in range(max_points - 1)]
    sampled.append(points[-1])
    return sampled
