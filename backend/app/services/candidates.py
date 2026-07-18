"""Concrete, measured route candidates built from live OSM/Valhalla data.

The old planner asked the LLM to *invent* geocodable place names, then tried to
reconnect them with Valhalla — fragile, and useless where the model has no
memorized local names. This module flips it: the backend turns real OSM
``route=hiking`` corridor geometry (fetched in ``access.py``) into concrete
candidate routes with measured distance / elevation / start height, and the LLM
merely *selects* one that fits the hiker's constraints.

Everything here is derived from data fetched at request time — corridor
polylines from Overpass, elevations from Open-Meteo, access points from OSM.
There are no baked-in coordinates, trail names, or per-region constants.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import httpx

from app.services.access import (
    AccessLookup,
    AccessPoint,
    HikingCorridor,
    _drive_minutes,
)
from app.services.geocoding import haversine_km
from app.services.meteorology import fetch_elevations
from app.services.vectorization import (
    elevation_gain_loss,
    sample_evenly_with_distances,
    smooth_elevations,
)

# An endpoint counts as "on a road" (taxi drops right at the trail) when within
# this crow distance of a fetched parking / trailhead / hut. Used only to orient
# which end is the drop and to rank — real reachability is the Valhalla check.
REACH_NEAR_KM = 0.8
# Points sampled along each corridor for elevation + windowing.
CORRIDOR_SAMPLES = 20
# Ordered vias handed to the frontend so its Valhalla redraw hugs the corridor.
VIA_COUNT = 6
# Absolute floor for "meaningfully above the base town" before we scale it to
# the local relief — a suburban road-end 100 m above the valley is not a start.
MIN_MOUNTAIN_MARGIN_M = 200.0
# Elevation-sample at most this many corridors per plan (bounds Open-Meteo load).
MAX_CORRIDORS_SAMPLED = 10


@dataclass(frozen=True)
class RouteCandidate:
    """A pre-measured route the LLM can pick by id — no geocoding round-trip."""

    id: str
    name: str
    kind: str  # "corridor" | "pair"
    vias: list[tuple[float, float]]  # ordered [lat, lon] for the map/redraw
    start: tuple[float, float]
    end: tuple[float, float]
    start_elev_m: float
    end_elev_m: float
    length_km: float
    gain_m: float | None
    loss_m: float | None
    min_elev_m: float | None
    max_elev_m: float | None
    start_reachable: bool
    end_reachable: bool
    start_drive_min: float | None
    note: str = ""
    score: float = field(default=0.0, compare=False)


def _access_points(lookup: AccessLookup) -> list[AccessPoint]:
    """Every road-adjacent access point OSM gave us (drop/pickup candidates)."""
    return list(lookup.points) + list(lookup.far_highs)


def _nearest_access(
    point: tuple[float, float], access: list[AccessPoint]
) -> tuple[float, AccessPoint | None]:
    best_km = float("inf")
    best: AccessPoint | None = None
    for ap in access:
        km = haversine_km(point, (ap.lat, ap.lon))
        if km < best_km:
            best_km, best = km, ap
    return best_km, best


def _mountain_window(
    sampled: list[tuple[float, float]],
    dists: list[float],
    elevs: list[float],
    target_km: float,
) -> tuple[int, int]:
    """Pick the contiguous ~target_km window with the highest mean elevation.

    Long thru-corridors overshoot a weekend budget; rather than truncate blindly
    we keep the highest stretch (deepest in the mountains), computed from the
    fetched DEM — no geographic assumptions.
    """
    n = len(dists)
    if n < 2 or dists[-1] <= target_km:
        return 0, n - 1
    best = (0, n - 1)
    best_mean = -1e9
    end = 0
    for start in range(n):
        if end < start:
            end = start
        while end < n - 1 and dists[end] - dists[start] < target_km:
            end += 1
        if dists[end] - dists[start] < target_km * 0.85 and start > 0:
            break
        window = elevs[start : end + 1]
        mean = sum(window) / len(window)
        if mean > best_mean:
            best_mean, best = mean, (start, end)
        if end >= n - 1:
            break
    return best


def _even_pick(points: list[tuple[float, float]], count: int) -> list[tuple[float, float]]:
    if len(points) <= count:
        return list(points)
    step = (len(points) - 1) / (count - 1)
    picked = [points[round(i * step)] for i in range(count)]
    # Guarantee exact endpoints.
    picked[0] = points[0]
    picked[-1] = points[-1]
    return picked


async def build_candidates(
    *,
    lookup: AccessLookup,
    town_coord: tuple[float, float] | None,
    trip_days: int,
    km_per_day: float,
    gain_per_day: float,
    one_way: bool,
    drive_base_url: str | None = None,
    drive_client_id: str = "",
    max_taxi_min: float = 80.0,
    max_drive_checks: int = 6,
    limit: int = 5,
) -> list[RouteCandidate]:
    """Turn OSM corridors near the base into ranked, measured route candidates.

    Corridors are the primary source. Each is sampled, elevation-profiled, and
    (if longer than the trip budget) windowed to its highest stretch. Endpoints
    are oriented so the hike starts at the higher, road-reachable end — honoring
    "start high, not in the city" — and filtered to those genuinely above town.
    """
    corridors = list(lookup.corridors)
    if not corridors:
        return []

    town_elev = lookup.town_elevation_m
    access = _access_points(lookup)
    target_km = max(1.0, trip_days * km_per_day)
    min_km = max(6.0, target_km * 0.45) if trip_days >= 2 else 3.0
    max_km = target_km * 1.35
    max_gain = trip_days * gain_per_day * 1.4

    # Relative mountain margin from the local relief (no fixed per-region value).
    access_elevs = [ap.elevation_m for ap in access]
    max_access = max(access_elevs) if access_elevs else (town_elev or 0.0)
    if town_elev is not None:
        margin = max(MIN_MOUNTAIN_MARGIN_M, 0.15 * (max_access - town_elev))
    else:
        margin = MIN_MOUNTAIN_MARGIN_M
    min_start_elev = (town_elev + margin) if town_elev is not None else None

    # Cheap geometric pre-rank: closest-to-budget length, nearest to town first.
    def _prefit(c: HikingCorridor) -> float:
        length_fit = abs(min(c.length_km, max_km) - target_km) / target_km
        if town_coord is not None:
            mid = c.points[len(c.points) // 2]
            near = haversine_km(town_coord, mid) / 50.0
        else:
            near = 0.0
        too_short = 1.0 if c.length_km < min_km * 0.6 else 0.0
        return length_fit + near + too_short

    corridors.sort(key=_prefit)
    corridors = corridors[:MAX_CORRIDORS_SAMPLED]

    # One batched elevation lookup for all sampled corridor points.
    sampled_per: list[tuple[list[tuple[float, float]], list[float]]] = []
    all_points: list[tuple[float, float]] = []
    for c in corridors:
        pts, dists = sample_evenly_with_distances(c.points, CORRIDOR_SAMPLES)
        sampled_per.append((pts, dists))
        all_points.extend(pts)
    try:
        all_elevs = await fetch_elevations(all_points)
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        all_elevs = [0.0] * len(all_points)
    if len(all_elevs) != len(all_points):
        all_elevs = [0.0] * len(all_points)

    candidates: list[RouteCandidate] = []
    cursor = 0
    for c, (pts, dists) in zip(corridors, sampled_per):
        elevs = all_elevs[cursor : cursor + len(pts)]
        cursor += len(pts)
        if len(elevs) != len(pts) or len(pts) < 2:
            continue

        lo, hi = _mountain_window(pts, dists, elevs, target_km)
        win_pts = pts[lo : hi + 1]
        win_elevs = elevs[lo : hi + 1]
        if len(win_pts) < 2:
            continue
        length_km = dists[hi] - dists[lo] if hi < len(dists) else c.length_km
        if length_km <= 0:
            length_km = c.length_km
        gain_m, loss_m = elevation_gain_loss(smooth_elevations(win_elevs, window=3))
        min_elev = min(win_elevs)
        max_elev = max(win_elevs)

        # Orient so the TAXI DROP (start) is the more road-accessible endpoint —
        # that's where a taxi can actually reach; the higher end is a tiebreak
        # ("start high"). vias run start -> end so the map draws hiking order.
        a_pt, a_elev = win_pts[0], win_elevs[0]
        b_pt, b_elev = win_pts[-1], win_elevs[-1]
        a_reach_km, _ = _nearest_access(a_pt, access)
        b_reach_km, _ = _nearest_access(b_pt, access)
        if abs(a_reach_km - b_reach_km) <= REACH_NEAR_KM:
            start_is_a = a_elev >= b_elev  # equally accessible → start higher
        else:
            start_is_a = a_reach_km < b_reach_km
        if start_is_a:
            start, end = a_pt, b_pt
            start_elev, end_elev = a_elev, b_elev
            start_road_km, end_road_km = a_reach_km, b_reach_km
            ordered = win_pts
        else:
            start, end = b_pt, a_pt
            start_elev, end_elev = b_elev, a_elev
            start_road_km, end_road_km = b_reach_km, a_reach_km
            ordered = win_pts[::-1]

        # Only ONE hard filter: drop corridors that start clearly BELOW the town
        # (an urban / down-valley walk, not a mountain hike). Everything else is
        # kept — budget mismatches (too long/short/steep) become notes and score
        # penalties, never a silent drop, so a real trail is always offered
        # rather than soft-failing when the fetched set is thin or all steep.
        if town_elev is not None and start_elev < town_elev - 50:
            continue

        in_mountains = min_start_elev is None or start_elev >= min_start_elev
        notes: list[str] = []
        if length_km < min_km:
            notes.append("shorter than a full 2-day budget")
        elif length_km > max_km:
            notes.append("long — a firm pace or a 3rd day")
        if gain_m is not None and gain_m > max_gain:
            notes.append(f"strenuous (+{round(gain_m)} m)")
        if not in_mountains:
            notes.append("starts low — a valley approach")

        # Score (lower = better): mountain starts first, then budget fit, higher
        # start, and a road-reachable drop. Out-of-budget only nudges the rank.
        fit = abs(length_km - target_km) / target_km
        over_gain = max(0.0, (gain_m or 0.0) - max_gain) / 2000.0
        elev_bonus = -(start_elev - (town_elev or 0.0)) / 2000.0
        access_penalty = start_road_km / 15.0
        score = fit + over_gain + elev_bonus + access_penalty
        if not in_mountains:
            score += 5.0  # keep, but rank below every genuine mountain start

        candidates.append(
            RouteCandidate(
                id="cand",
                name=c.name,
                kind="corridor",
                vias=_even_pick(ordered, VIA_COUNT),
                start=start,
                end=end,
                start_elev_m=round(start_elev),
                end_elev_m=round(end_elev),
                length_km=round(length_km, 1),
                gain_m=None if gain_m is None else round(gain_m),
                loss_m=None if loss_m is None else round(loss_m),
                min_elev_m=round(min_elev),
                max_elev_m=round(max_elev),
                start_reachable=start_road_km <= REACH_NEAR_KM,
                end_reachable=end_road_km <= REACH_NEAR_KM,
                start_drive_min=None,
                note="; ".join(notes),
                score=score,
            )
        )

    candidates.sort(key=lambda c: c.score)

    # Confirm a taxi can actually reach the drop, and get its real drive time —
    # authoritative vs. the sparse named-access proximity. Bounded to a handful
    # of Valhalla auto calls (FOSSGIS fair-use); walk down the ranking until we
    # have `limit` reachable routes. If routing is unavailable, keep top-by-score.
    if not drive_base_url:
        return _reindex(candidates[:limit])

    reachable: list[RouteCandidate] = []
    confirmed_ids: set[int] = set()
    checks = 0
    for cand in candidates:
        if len(reachable) >= limit or checks >= max_drive_checks:
            break
        checks += 1
        minutes = await _drive_minutes(
            town_coord, cand.start, base_url=drive_base_url, client_id=drive_client_id
        ) if town_coord is not None else None
        if minutes is None or minutes > max_taxi_min:
            continue
        reachable.append(
            RouteCandidate(**{**cand.__dict__, "start_drive_min": minutes})
        )
        confirmed_ids.add(id(cand))
    # Top up the menu with the next best-scored routes we didn't get to confirm
    # (drive time unknown, not disqualified) so the model always has a real
    # choice — never a thin/empty list just because the drive-check budget ran
    # out. Confirmed (taxi-timed) routes rank first.
    if len(reachable) < limit:
        for cand in candidates:
            if len(reachable) >= limit:
                break
            if id(cand) in confirmed_ids:
                continue
            reachable.append(cand)
    return _reindex(reachable)


def _reindex(candidates: list[RouteCandidate]) -> list[RouteCandidate]:
    """Assign stable cand-1..N ids in final ranked order (cand-1 = top pick)."""
    return [
        RouteCandidate(**{**c.__dict__, "id": f"cand-{i + 1}"})
        for i, c in enumerate(candidates)
    ]


def format_candidates(candidates: list[RouteCandidate]) -> str | None:
    """Compact ctx block: one measured candidate route per row for the LLM."""
    if not candidates:
        return None
    lines = [
        "candidates=id|name|km|gain_m|start_elev|end_elev|access|note "
        "(pre-measured real OSM trail routes near the base. PICK the one that "
        "best fits the hiker and set chosen_route_id to its id — do NOT invent "
        "place names or emit proposed_waypoints when candidates= is present. "
        "If several fit or the hiker should choose, ask; if none fit, say so.)"
    ]
    for c in candidates:
        if c.start_drive_min is not None:
            access = f"taxi ~{c.start_drive_min:.0f}min"
        elif c.start_reachable:
            access = "taxi-reachable"
        else:
            access = "remote"
        note = f" ({c.note})" if c.note else ""
        lines.append(
            f"{c.id}|{c.name}|{c.length_km:.0f}|"
            f"{'?' if c.gain_m is None else int(c.gain_m)}|"
            f"{c.start_elev_m:.0f}|{c.end_elev_m:.0f}|{access}{note}"
        )
    return "\n".join(lines)
