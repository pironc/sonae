"""Trip insights for a saved route: daytime weather along the line, overnight
conditions at the places a hiker might sleep, and daylight -- the data behind
the route page widgets and the gear check.

No pace model. How fast someone walks, how long they rest and where they stop
is theirs to decide, so nothing here assumes it:
- walking weather is the range over every daylight hour of the trip, at every
  checkpoint along the line;
- nights run from sunset to sunrise and are reported per *place*: each mapped
  hut / roofed shelter on the route, plus the route's high and low points,
  which bracket anywhere else a tent might go.
The only inference left is the number of nights, from the trip dates.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

import httpx

from app.models.schemas import (
    NightConditions,
    NightPlace,
    RouteInsights,
    WalkingConditions,
)
from app.services.meteorology import (
    MAX_FORECAST_DAYS,
    fetch_elevations,
    fetch_forecast_locations,
    metrics_at,
    utc_offset,
)
from app.services.vectorization import build_path_checkpoints, downsample_to_checkpoints
from app.utils.geo import clean_latlon_path, haversine_km

# Moving hours per day assumed when the route has a start date but no end date.
DEFAULT_MOVING_HOURS_PER_DAY = 8.0
# Huts / roofed shelters reported per night (nearest the line first).
MAX_NIGHT_HUTS = 8


def _parse_utc(value: object) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def trip_days(start: datetime, end: datetime | None, moving_hours: float) -> int:
    if end is not None and end > start:
        return max(1, round((end - start).total_seconds() / 86400) + 1)
    return max(1, math.ceil(moving_hours / DEFAULT_MOVING_HOURS_PER_DAY))


def _local_hour(location: dict, local_iso: str) -> int:
    """Index of a local wall-clock time (as in `daily.sunrise`) in the hourly arrays."""
    times = location["hourly"]["time"]
    hours = (datetime.fromisoformat(local_iso) - datetime.fromisoformat(times[0])).total_seconds()
    return max(0, min(round(hours / 3600), len(times) - 1))


def _day_index(location: dict, start: datetime, day: int) -> int:
    """Position of trip day `day` (0-based) in the location's daily arrays."""
    date = (start + utc_offset(location) + timedelta(days=day)).date().isoformat()
    return location["daily"]["time"].index(date)


def _path_point_at(path: list[tuple[float, float]], share: float) -> tuple[float, float]:
    """Vertex of `path` at `share` (0..1) of its length."""
    km = [0.0]
    for a, b in zip(path, path[1:]):
        km.append(km[-1] + haversine_km(a, b))
    target = share * km[-1]
    return path[min(range(len(path)), key=lambda i: abs(km[i] - target))]


def night_places(
    profile: list[dict], path: list[tuple[float, float]], pois: list[dict]
) -> list[tuple[str, str | None, float, float, float | None]]:
    """(kind, name, lat, lon, elevation_m or None) for every place a night is
    reported at: roofed huts / shelters, then the route's high and low points."""
    places: list[tuple[str, str | None, float, float, float | None]] = [
        (p["kind"], p.get("name"), p["lat"], p["lon"], None)
        for p in pois
        if p.get("roofed")
    ][:MAX_NIGHT_HUTS]
    if len(profile) >= 2:
        total_km = profile[-1]["distance_km"] or 1.0
        for kind, pick in (("high", max), ("low", min)):
            sample = pick(profile, key=lambda s: s["elevation_m"])
            lat, lon = _path_point_at(path, sample["distance_km"] / total_km)
            places.append((kind, None, lat, lon, sample["elevation_m"]))
    return places


def _utc_midnight(when: datetime) -> datetime:
    return when.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)


async def build_route_insights(meta: dict) -> RouteInsights:
    start = _parse_utc(meta.get("planned_start"))
    path = clean_latlon_path(meta.get("path") or [])
    if start is None or len(path) < 2:
        return RouteInsights(status="no_dates")

    today = _utc_midnight(datetime.now(timezone.utc))
    if start < today:
        return RouteInsights(status="past")

    try:
        simplified = downsample_to_checkpoints(path)
        elevations = await fetch_elevations(simplified)
        checkpoints, *_ = build_path_checkpoints(simplified, elevations)

        days = trip_days(
            start, _parse_utc(meta.get("planned_end")), checkpoints[-1].elapsed_hours
        )
        # The hourly arrays run from about 00:00 today for MAX_FORECAST_DAYS; keep
        # a day of margin for the location's UTC offset.
        if start + timedelta(days=days) >= today + timedelta(days=MAX_FORECAST_DAYS - 1):
            return RouteInsights(status="too_far")
        forecast_days = min(
            MAX_FORECAST_DAYS, (_utc_midnight(start + timedelta(days=days)) - today).days + 2
        )

        stored_places = meta.get("pois")
        places = night_places(meta.get("elevation_profile") or [], path, stored_places or [])
        place_points = [(lat, lon) for _, _, lat, lon, _ in places] if days > 1 else []
        # Huts sit off the line: their own elevation (cached, one batched call).
        place_elevations = await fetch_elevations(place_points) if place_points else []

        # One batched forecast call for the walking checkpoints and the places.
        locations = await fetch_forecast_locations(
            [(cp.coordinate[0], cp.coordinate[1], cp.elevation_m, 0.0) for cp in checkpoints]
            + [(lat, lon, 0.0, 0.0) for lat, lon in place_points],
            forecast_days,
        )
        walk_locations = locations[: len(checkpoints)]
        place_locations = locations[len(checkpoints) :]

        # Daytime: every daylight hour of every trip day, at every checkpoint.
        walking = []
        for cp, location in zip(checkpoints, walk_locations):
            for day in range(days):
                index = _day_index(location, start, day)
                first = _local_hour(location, location["daily"]["sunrise"][index])
                last = _local_hour(location, location["daily"]["sunset"][index])
                walking += [metrics_at(location, cp.elevation_m, i) for i in range(first, last + 1)]

        # Nights: sunset to the next sunrise, at each place.
        nights: list[NightConditions] = []
        for night in range(days - 1):
            rows: list[NightPlace] = []
            rain = wind = 0.0
            cloud: list[float] = []
            for (kind, name, lat, lon, known), fetched, location in zip(
                places, place_elevations, place_locations
            ):
                elevation_m = known if known is not None else fetched
                index = _day_index(location, start, night)
                first = _local_hour(location, location["daily"]["sunset"][index])
                last = _local_hour(location, location["daily"]["sunrise"][index + 1])
                hours = [metrics_at(location, elevation_m, i) for i in range(first, last + 1)]
                cloud += [
                    c for c in location["hourly"]["cloud_cover"][first : last + 1] if c is not None
                ]
                rain = max(rain, *(m.precipitation_probability_pct for m in hours))
                wind = max(wind, *(m.wind_speed_kmh for m in hours))
                rows.append(
                    NightPlace(
                        kind=kind,
                        name=name,
                        lat=lat,
                        lon=lon,
                        elevation_m=round(elevation_m),
                        low_c=min(m.temperature_c for m in hours),
                        feels_low_c=min(m.feels_like_c for m in hours),
                        wind_max_kmh=max(m.wind_speed_kmh for m in hours),
                    )
                )
            date = location["daily"]["time"][index] if places else ""
            nights.append(
                NightConditions(
                    date=date,
                    rain_max_pct=rain,
                    wind_max_kmh=wind,
                    cloud_pct=round(sum(cloud) / len(cloud)) if cloud else 0.0,
                    places=sorted(rows, key=lambda row: -row.elevation_m),
                )
            )

        first_day = _day_index(walk_locations[0], start, 0)
        sunrise = walk_locations[0]["daily"]["sunrise"][first_day]
        sunset = walk_locations[0]["daily"]["sunset"][first_day]
    except (httpx.HTTPError, KeyError, ValueError, TypeError, IndexError):
        return RouteInsights(status="unavailable")

    return RouteInsights(
        status="ok",
        fetched_at=datetime.now(timezone.utc),
        with_places=stored_places is not None,
        walking=WalkingConditions(
            temp_min_c=min(m.temperature_c for m in walking),
            temp_max_c=max(m.temperature_c for m in walking),
            feels_min_c=min(m.feels_like_c for m in walking),
            wind_max_kmh=max(m.wind_speed_kmh for m in walking),
            rain_max_pct=max(m.precipitation_probability_pct for m in walking),
        ),
        nights=nights,
        sunrise=sunrise,
        sunset=sunset,
    )


def _self_check() -> None:
    start = datetime(2026, 7, 1, 6, tzinfo=timezone.utc)
    # 3 calendar days -> 3 walking days, 2 nights.
    assert trip_days(start, start + timedelta(days=2), 20) == 3
    # No end date: 20 moving hours at 8 h/day -> 3 days; a short hike is 1 day.
    assert trip_days(start, None, 20) == 3 and trip_days(start, None, 5) == 1

    # Local sunrise strings index the (local) hourly array; out of range clamps.
    location = {"hourly": {"time": [f"2026-07-01T{h:02d}:00" for h in range(24)]}}
    assert _local_hour(location, "2026-07-01T05:40") == 6
    assert _local_hour(location, "2026-07-03T05:40") == 23

    # Up to a summit and down: roofed hut first, then high and low points;
    # a wind wall (not roofed) is not a place to report a night at.
    profile = [
        {"distance_km": km, "elevation_m": 1000 + 100 * min(km, 10 - km)} for km in range(11)
    ]
    path = [(42.0 + km * 0.009, 2.0) for km in range(11)]
    pois = [
        {"kind": "hut", "name": "Refuge", "lat": 42.03, "lon": 2.0, "roofed": True},
        {"kind": "shelter", "name": "Wall", "lat": 42.04, "lon": 2.0, "roofed": False},
    ]
    kinds = [(place[0], place[1], place[4]) for place in night_places(profile, path, pois)]
    assert kinds == [("hut", "Refuge", None), ("high", None, 1500), ("low", None, 1000)], kinds
    high = night_places(profile, path, [])[0]
    assert abs(high[2] - path[5][0]) < 1e-9  # the summit is the path's midpoint


if __name__ == "__main__":
    _self_check()
    print("ok")
