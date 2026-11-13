from __future__ import annotations

import math
from dataclasses import dataclass

from app.utils.geo import haversine_km

TARGET_MIN_CHECKPOINTS = 10
TARGET_MAX_CHECKPOINTS = 15


@dataclass
class PathCheckpoint:
    elapsed_hours: float
    coordinate: tuple[float, float]
    elevation_m: float


def _perpendicular_distance(
    point: tuple[float, float], start: tuple[float, float], end: tuple[float, float]
) -> float:
    if start == end:
        return haversine_km(point, start)
    x1, y1 = start[1], start[0]
    x2, y2 = end[1], end[0]
    x0, y0 = point[1], point[0]
    numerator = abs((y2 - y1) * x0 - (x2 - x1) * y0 + x2 * y1 - y2 * x1)
    denominator = math.hypot(y2 - y1, x2 - x1)
    return numerator / denominator if denominator else 0.0


def douglas_peucker(
    points: list[tuple[float, float]], epsilon: float
) -> list[tuple[float, float]]:
    if len(points) < 3:
        return points
    dmax, index = 0.0, 0
    for i in range(1, len(points) - 1):
        d = _perpendicular_distance(points[i], points[0], points[-1])
        if d > dmax:
            index, dmax = i, d
    if dmax > epsilon:
        left = douglas_peucker(points[: index + 1], epsilon)
        right = douglas_peucker(points[index:], epsilon)
        return left[:-1] + right
    return [points[0], points[-1]]


def downsample_to_checkpoints(
    points: list[tuple[float, float]],
    target_min: int = TARGET_MIN_CHECKPOINTS,
    target_max: int = TARGET_MAX_CHECKPOINTS,
) -> list[tuple[float, float]]:
    """Binary-searches the Douglas-Peucker epsilon to land the simplified path
    within [target_min, target_max] vertices, per HANDOFF.MD's 10-15 checkpoint spec."""
    if len(points) <= target_max:
        return points

    lo, hi = 0.0, 0.001
    while len(douglas_peucker(points, hi)) > target_max and hi < 10:
        hi *= 2

    best = douglas_peucker(points, hi)
    for _ in range(20):
        mid = (lo + hi) / 2
        simplified = douglas_peucker(points, mid)
        if len(simplified) > target_max:
            lo = mid
        elif len(simplified) < target_min:
            hi = mid
        else:
            return simplified
        best = simplified
    return best


def _project_point_onto_segment(
    point: tuple[float, float], start: tuple[float, float], end: tuple[float, float]
) -> tuple[float, float]:
    """Projects `point` onto the segment [start, end] (all [lat, lon]), clamped to
    the segment's endpoints. Treats lat/lon as flat Cartesian -- fine at the short,
    sub-100km distances a single route segment spans; this is for visual marker
    snapping, not precise measurement."""
    lat0, lon0 = point
    lat1, lon1 = start
    lat2, lon2 = end
    dx, dy = lon2 - lon1, lat2 - lat1
    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq == 0:
        return start
    t = ((lon0 - lon1) * dx + (lat0 - lat1) * dy) / seg_len_sq
    t = max(0.0, min(1.0, t))
    return (lat1 + t * dy, lon1 + t * dx)


def snap_to_path(
    point: tuple[float, float], path: list[tuple[float, float]]
) -> tuple[tuple[float, float], int]:
    """Snaps a raw clicked waypoint to the nearest point on the routing engine's
    actual (trail-following) path, so its marker doesn't visually float off the
    trail the route line itself is drawn along. Provider-agnostic: works from the
    returned path alone, so it needs no per-provider snapped-location support
    (openrouteservice's `way_points` field only reports the overall route's
    start/end indices, not one per intermediate waypoint).

    Also returns the index into `path` marking the start of the segment the
    snapped point falls on. Callers can use this to truncate `path`/`geometry`
    exactly at a given waypoint without a fresh route computation -- e.g. when
    trailing waypoints are removed, the remaining prefix's route is unchanged."""
    if not path:
        return point, 0
    best_point = path[0]
    best_index = 0
    best_distance = haversine_km(point, best_point)
    for index, (start, end) in enumerate(zip(path, path[1:])):
        candidate = _project_point_onto_segment(point, start, end)
        distance = haversine_km(point, candidate)
        if distance < best_distance:
            best_distance = distance
            best_point = candidate
            best_index = index
    return best_point, best_index


# Tobler's classic curve is unloaded walking. Sonae targets overnight mountain
# hiking with a light kit (tent + sleeping bag class, about 5–8 kg): scale the
# Tobler speed down so map "Est. moving time" and chat timelines match that
# loaded pace. Breaks / altitude fatigue are still not included.
OVERNIGHT_PACK_SPEED_FACTOR = 0.80


def _tobler_speed_kmh(slope: float) -> float:
    """On-path walking speed (km/h) vs slope (rise/run), overnight-pack adjusted."""
    unloaded = 6.0 * math.exp(-3.5 * abs(slope + 0.05))
    return unloaded * OVERNIGHT_PACK_SPEED_FACTOR


def _segment_time_hours(distance_km: float, elevation_delta_m: float) -> float:
    if distance_km <= 0:
        return 0.0
    slope = (elevation_delta_m / 1000.0) / distance_km
    return distance_km / _tobler_speed_kmh(slope)


def hiking_duration_hours(
    distances_km: list[float], elevations_m: list[float]
) -> float:
    """Moving hours along a distance/elevation profile (overnight-pack Tobler)."""
    if len(distances_km) < 2 or len(distances_km) != len(elevations_m):
        return 0.0
    elapsed = 0.0
    for i in range(1, len(distances_km)):
        segment_km = float(distances_km[i]) - float(distances_km[i - 1])
        delta_m = float(elevations_m[i]) - float(elevations_m[i - 1])
        elapsed += _segment_time_hours(segment_km, delta_m)
    return round(elapsed, 2)


def packed_routing_duration_hours(router_hours: float) -> float:
    """Scale a router pedestrian time to the same overnight-pack assumption."""
    if router_hours <= 0:
        return 0.0
    return round(router_hours / OVERNIGHT_PACK_SPEED_FACTOR, 2)


def build_path_checkpoints(
    points: list[tuple[float, float]], elevations: list[float]
) -> tuple[list[PathCheckpoint], float, float, float]:
    """Combines a downsampled path with its elevation profile into timeline checkpoints,
    returning (checkpoints, total_distance_km, elevation_gain_m, elevation_loss_m)."""
    checkpoints: list[PathCheckpoint] = []
    elapsed_hours = 0.0
    total_distance_km = 0.0
    elevation_gain_m = 0.0
    elevation_loss_m = 0.0
    previous: tuple[tuple[float, float], float] | None = None

    for coordinate, elevation_m in zip(points, elevations):
        if previous is not None:
            prev_coordinate, prev_elevation = previous
            distance_km = haversine_km(prev_coordinate, coordinate)
            delta_m = elevation_m - prev_elevation
            elapsed_hours += _segment_time_hours(distance_km, delta_m)
            total_distance_km += distance_km
            if delta_m > 0:
                elevation_gain_m += delta_m
            else:
                elevation_loss_m -= delta_m
        checkpoints.append(
            PathCheckpoint(
                elapsed_hours=round(elapsed_hours, 2),
                coordinate=coordinate,
                elevation_m=elevation_m,
            )
        )
        previous = (coordinate, elevation_m)

    return (
        checkpoints,
        round(total_distance_km, 2),
        round(elevation_gain_m, 1),
        round(elevation_loss_m, 1),
    )


def sample_evenly_with_distances(
    points: list[tuple[float, float]], max_points: int
) -> tuple[list[tuple[float, float]], list[float]]:
    """Evenly sample the path by distance, returning coords + path-km at each.

    Index-based thinning clusters samples where Valhalla densifies vertices
    (switchbacks), which turns DEM noise into needle spikes. Distance spacing
    keeps steps uniform. Distances are the true cumulative path length (not
    chord length between samples), so the terrain graph matches route distance.
    Always targets `max_points` via linear interpolation along the polyline.
    """
    if len(points) < 2 or max_points < 2:
        clipped = points[:max_points] if max_points > 0 else []
        return clipped, [0.0] * len(clipped)

    cumulative = [0.0]
    for previous, current in zip(points, points[1:]):
        cumulative.append(cumulative[-1] + haversine_km(previous, current))
    total_km = cumulative[-1]
    if total_km <= 0:
        ends = [points[0], points[-1]] if max_points >= 2 else [points[0]]
        return ends, [0.0] * len(ends)

    n = max(2, max_points)
    sampled: list[tuple[float, float]] = []
    distances: list[float] = []
    seg = 0
    for i in range(n):
        target = (i / (n - 1)) * total_km
        while seg < len(cumulative) - 2 and cumulative[seg + 1] < target:
            seg += 1
        span = cumulative[seg + 1] - cumulative[seg]
        t = 0.0 if span <= 0 else (target - cumulative[seg]) / span
        lat0, lon0 = points[seg]
        lat1, lon1 = points[seg + 1]
        sampled.append((lat0 + t * (lat1 - lat0), lon0 + t * (lon1 - lon0)))
        distances.append(target)
    sampled[0] = points[0]
    sampled[-1] = points[-1]
    distances[0] = 0.0
    distances[-1] = total_km
    return sampled, distances


def smooth_elevations(elevations: list[float], window: int = 5) -> list[float]:
    """Light moving-average — used for gain/loss only, not the drawn profile."""
    if len(elevations) < 3 or window < 3:
        return list(elevations)
    half = max(1, window // 2)
    smoothed: list[float] = []
    n = len(elevations)
    for i in range(n):
        lo = max(0, i - half)
        hi = min(n, i + half + 1)
        smoothed.append(sum(elevations[lo:hi]) / (hi - lo))
    return smoothed


def elevation_gain_loss(elevations: list[float]) -> tuple[float, float]:
    """Total ascent and descent (metres) over a sequence of elevations."""
    gain = loss = 0.0
    for previous, current in zip(elevations, elevations[1:]):
        delta = current - previous
        if delta > 0:
            gain += delta
        else:
            loss -= delta
    return round(gain, 1), round(loss, 1)


def build_elevation_profile(
    points: list[tuple[float, float]],
    elevations: list[float],
    distances_km: list[float] | None = None,
) -> list[dict[str, float]]:
    """Distance (km) + elevation (m) samples for the terrain graph.

    Prefer `distances_km` from `sample_evenly_with_distances` (true path length).
    Falling back to chord haversine between samples under-counts winding routes.
    Returns plain dicts; `/route/plan` validates them into `ElevationSample`.
    """
    if not points or len(points) != len(elevations):
        return []
    if distances_km is not None and len(distances_km) == len(points):
        return [
            {
                "distance_km": round(float(distance_km), 3),
                "elevation_m": round(float(elevation_m), 1),
            }
            for distance_km, elevation_m in zip(distances_km, elevations)
        ]

    profile: list[dict[str, float]] = []
    cumulative_km = 0.0
    previous = points[0]
    for point, elevation_m in zip(points, elevations):
        cumulative_km += haversine_km(previous, point)
        profile.append(
            {
                "distance_km": round(cumulative_km, 3),
                "elevation_m": round(float(elevation_m), 1),
            }
        )
        previous = point
    return profile


# Detailed profile for the saved-route graph: a sample every 25 m, capped at
# 1500 points (a graph is ~1000 px wide, so more would not be visible; an
# 80 km route gets one every ~55 m).
DETAILED_PROFILE_SPACING_KM = 0.025
DETAILED_PROFILE_MAX_POINTS = 1500


def detailed_profile_points(total_km: float) -> int:
    wanted = math.ceil(total_km / DETAILED_PROFILE_SPACING_KM) + 1
    return max(2, min(DETAILED_PROFILE_MAX_POINTS, wanted))
