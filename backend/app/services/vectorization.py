import math
from dataclasses import dataclass

EARTH_RADIUS_KM = 6371.0088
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


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def _tobler_speed_kmh(slope: float) -> float:
    """Tobler's hiking function: on-path walking speed as a function of slope (rise/run)."""
    return 6.0 * math.exp(-3.5 * abs(slope + 0.05))


def _segment_time_hours(distance_km: float, elevation_delta_m: float) -> float:
    if distance_km <= 0:
        return 0.0
    slope = (elevation_delta_m / 1000.0) / distance_km
    return distance_km / _tobler_speed_kmh(slope)


def build_path_checkpoints(
    points: list[tuple[float, float]], elevations: list[float]
) -> tuple[list[PathCheckpoint], float, float]:
    """Combines a downsampled path with its elevation profile into timeline checkpoints,
    returning (checkpoints, total_distance_km, elevation_gain_m)."""
    checkpoints: list[PathCheckpoint] = []
    elapsed_hours = 0.0
    total_distance_km = 0.0
    elevation_gain_m = 0.0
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
        checkpoints.append(
            PathCheckpoint(
                elapsed_hours=round(elapsed_hours, 2),
                coordinate=coordinate,
                elevation_m=elevation_m,
            )
        )
        previous = (coordinate, elevation_m)

    return checkpoints, round(total_distance_km, 2), round(elevation_gain_m, 1)
