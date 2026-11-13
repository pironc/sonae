"""Where to spend each night on a saved route (a default, not a verdict).

The trip is split into equal shares of walking time, but the night is not
pinned to the split point: within reach of it we look for the best place to
sleep. Lower ground is warmer and more sheltered, steep ground can't take a
tent, and a hut or roofed shelter beats open ground. A summit or pass therefore
loses to anything reasonable either side of it.

Everything works from data the route already has (its elevation profile and
the stored huts / water) -- no extra lookups.

ponytail: scoring is a hand-set heuristic along the trail only. It cannot see
flat ground off the trail, legality, or the one good spot a hiker knows; the
upgrade is hiker-pinned camps stored on the route, with this as the default.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.services.vectorization import _segment_time_hours
from app.utils.geo import haversine_km

# How far (as a share of one day's walking time) a camp may sit from the even split.
WINDOW_SHARE = 0.35
# Score is in metres of elevation: lower is better.
GRADE_PENALTY_M = 600.0  # per unit of grade: a 20 % slope costs 120 m
OFF_TARGET_PENALTY_M = 250.0  # at the edge of the window
HUT_BONUS_M = 600.0
SHELTER_BONUS_M = 300.0
WATER_BONUS_M = 100.0
WATER_REACH_KM = 0.5
# Shelters / water further than this from the line are not "on the way" for a camp.
POI_MAX_OFF_ROUTE_M = 400


@dataclass(frozen=True)
class Camp:
    lat: float
    lon: float
    elevation_m: float
    share: float  # of the route's walking time, 0..1
    kind: str  # "hut" | "shelter" | "terrain"
    name: str | None
    near_water: bool


def _walking_shares(profile: list[dict]) -> list[float]:
    """Share of total walking time reached at each profile sample."""
    hours = [0.0]
    for a, b in zip(profile, profile[1:]):
        hours.append(
            hours[-1]
            + _segment_time_hours(
                b["distance_km"] - a["distance_km"], b["elevation_m"] - a["elevation_m"]
            )
        )
    total = hours[-1] or 1.0
    return [h / total for h in hours]


def _path_km(path: list[tuple[float, float]]) -> list[float]:
    km = [0.0]
    for a, b in zip(path, path[1:]):
        km.append(km[-1] + haversine_km(a, b))
    return km


def pick_camps(
    profile: list[dict],
    path: list[tuple[float, float]],
    pois: list[dict],
    days: int,
) -> list[Camp]:
    """One camp per night (`days - 1`), in route order."""
    if days < 2 or len(profile) < 3 or len(path) < 2:
        return []
    shares = _walking_shares(profile)
    path_km = _path_km(path)
    # The profile's km and the path's km differ slightly (sampling): map by ratio.
    scale = profile[-1]["distance_km"] / (path_km[-1] or 1.0)

    def profile_index(point: tuple[float, float]) -> int:
        nearest = min(range(len(path)), key=lambda i: haversine_km(path[i], point))
        km = path_km[nearest] * scale
        return min(range(len(profile)), key=lambda i: abs(profile[i]["distance_km"] - km))

    def path_point(index: int) -> tuple[float, float]:
        km = profile[index]["distance_km"] / (scale or 1.0)
        return path[min(range(len(path)), key=lambda i: abs(path_km[i] - km))]

    def grade(index: int) -> float:
        a, b = profile[max(0, index - 1)], profile[min(len(profile) - 1, index + 1)]
        run_m = (b["distance_km"] - a["distance_km"]) * 1000
        return abs(b["elevation_m"] - a["elevation_m"]) / run_m if run_m > 0 else 0.0

    near = [p for p in pois if p["off_route_m"] <= POI_MAX_OFF_ROUTE_M or p["kind"] == "hut"]
    placed = [(profile_index((p["lat"], p["lon"])), p) for p in near]
    water_km = [profile[i]["distance_km"] for i, p in placed if p["kind"] == "water"]

    def has_water(index: int) -> bool:
        km = profile[index]["distance_km"]
        return any(abs(km - w) <= WATER_REACH_KM for w in water_km)

    camps: list[Camp] = []
    reach = WINDOW_SHARE / days
    for night in range(1, days):
        target = night / days
        floor = camps[-1].share if camps else 0.0

        def score(index: int, bonus: float = 0.0) -> float:
            return (
                profile[index]["elevation_m"]
                + GRADE_PENALTY_M * grade(index)
                + OFF_TARGET_PENALTY_M * abs(shares[index] - target) / reach
                - (WATER_BONUS_M if has_water(index) else 0.0)
                - bonus
            )

        in_reach = [
            i
            for i in range(1, len(profile) - 1)
            if abs(shares[i] - target) <= reach and shares[i] > floor
        ]
        if not in_reach:  # degenerate profile: fall back to the split point
            in_reach = [min(range(len(profile)), key=lambda i: abs(shares[i] - target))]

        best_ground = min(in_reach, key=score)
        best: tuple[float, int, dict | None] = (score(best_ground), best_ground, None)
        for index, poi in placed:
            # Only places with a roof compete: OSM "shelters" include wind walls.
            if not poi.get("roofed") or index not in in_reach:
                continue
            value = score(index, HUT_BONUS_M if poi["kind"] == "hut" else SHELTER_BONUS_M)
            if value < best[0]:
                best = (value, index, poi)

        _, index, poi = best
        lat, lon = (poi["lat"], poi["lon"]) if poi else path_point(index)
        camps.append(
            Camp(
                lat=lat,
                lon=lon,
                elevation_m=profile[index]["elevation_m"],
                share=shares[index],
                kind=poi["kind"] if poi else "terrain",
                name=poi.get("name") if poi else None,
                near_water=has_water(index),
            )
        )
    return camps


def _self_check() -> None:
    # Up 1000 m to a summit at the halfway point, then back down: 20 km.
    profile = [
        {"distance_km": km, "elevation_m": 1000 + 100 * (km if km <= 10 else 20 - km)}
        for km in range(21)
    ]
    path = [(42.0 + km * 0.009, 2.0) for km in range(21)]  # ~1 km apart
    summit = max(p["elevation_m"] for p in profile)

    (camp,) = pick_camps(profile, path, [], days=2)
    # The even split is the summit; open ground must be picked well below it.
    assert camp.kind == "terrain" and camp.elevation_m <= summit - 200, camp

    # A hut just before the summit (higher than the open ground chosen above) wins.
    hut = {
        "kind": "hut",
        "name": "Refuge",
        "roofed": True,
        "lat": path[8][0],
        "lon": 2.0,
        "off_route_m": 50,
    }
    (camp,) = pick_camps(profile, path, [hut], days=2)
    assert camp.kind == "hut" and camp.name == "Refuge", camp

    # A wind wall at the same place does not.
    (camp,) = pick_camps(profile, path, [{**hut, "kind": "shelter", "roofed": False}], days=2)
    assert camp.kind == "terrain", camp

    # Three days -> two camps, in route order, neither on the summit.
    first, second = pick_camps(profile, path, [], days=3)
    assert first.share < second.share and max(first.elevation_m, second.elevation_m) < summit

    assert pick_camps(profile, path, [], days=1) == []


if __name__ == "__main__":
    _self_check()
    print("ok")
