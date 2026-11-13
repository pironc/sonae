"""Trip insights for a saved route: walking-hours weather, per-night camp
conditions and daylight -- the data behind the route page widgets and the
gear check.

Timeline model: the trip has D days, each starting at the planned start's time
of day. Walking weather assumes equal shares of moving time per day; where each
night is spent is chosen by `services/camps.py` (huts, shelters and low, gentle
ground near the split -- never simply "wherever the split falls").
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

import httpx

from app.models.schemas import NightConditions, RouteInsights, WalkingConditions
from app.services.camps import pick_camps
from app.services.meteorology import (
    MAX_FORECAST_DAYS,
    fetch_elevations,
    fetch_forecast_locations,
    hour_index,
    metrics_at,
    utc_offset,
)
from app.services.vectorization import build_path_checkpoints, downsample_to_checkpoints
from app.utils.geo import clean_latlon_path, haversine_km

# Moving hours per day assumed when the route has a start date but no end date.
DEFAULT_MOVING_HOURS_PER_DAY = 8.0
# Cloud cover for stargazing is averaged over the last hours before departure.
DARK_HOURS = 10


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


def clock_at(start: datetime, elapsed_h: float, per_day_h: float, days: int) -> datetime:
    """Wall-clock time at `elapsed_h` moving hours, with a night between days."""
    day = min(days - 1, int(elapsed_h // per_day_h)) if per_day_h > 0 else 0
    return start + timedelta(hours=day * 24 + (elapsed_h - day * per_day_h))


def _utc_midnight(when: datetime) -> datetime:
    return when.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)


def _daily_time(location: dict, key: str, day: datetime) -> str | None:
    """Sunrise / sunset on `day` as the location's naive local ISO time."""
    daily = location.get("daily") or {}
    try:
        index = daily["time"].index((day + utc_offset(location)).date().isoformat())
        return daily[key][index]
    except (KeyError, ValueError, IndexError, TypeError):
        return None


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

        moving_h = checkpoints[-1].elapsed_hours
        days = trip_days(start, _parse_utc(meta.get("planned_end")), moving_h)
        per_day_h = moving_h / days
        trip_end = clock_at(start, moving_h, per_day_h, days)
        # The hourly arrays run from about 00:00 today for MAX_FORECAST_DAYS; keep
        # a day of margin for the location's UTC offset.
        if trip_end >= today + timedelta(days=MAX_FORECAST_DAYS - 1):
            return RouteInsights(status="too_far")

        forecast_days = min(MAX_FORECAST_DAYS, (_utc_midnight(trip_end) - today).days + 2)

        profile = meta.get("elevation_profile") or []
        if len(profile) < 3:  # older saves: derive one from the checkpoints
            km = 0.0
            profile = []
            for previous, cp in zip([checkpoints[0], *checkpoints], checkpoints):
                km += haversine_km(previous.coordinate, cp.coordinate)
                profile.append({"distance_km": km, "elevation_m": cp.elevation_m})
        places = meta.get("pois")
        camps = pick_camps(profile, path, places or [], days)

        # One batched call for the walking checkpoints and the camps.
        locations = await fetch_forecast_locations(
            [(cp.coordinate[0], cp.coordinate[1], cp.elevation_m, 0.0) for cp in checkpoints]
            + [(camp.lat, camp.lon, camp.elevation_m, 0.0) for camp in camps],
            forecast_days,
        )

        walking = [
            metrics_at(
                location,
                cp.elevation_m,
                hour_index(location, clock_at(start, cp.elapsed_hours, per_day_h, days)),
            )
            for cp, location in zip(checkpoints, locations)
        ]

        nights: list[NightConditions] = []
        previous_share = 0.0
        for night, (camp, location) in enumerate(zip(camps, locations[len(checkpoints) :]), 1):
            # That day's leg, walked from the usual start time; then the night there.
            leg_h = (camp.share - previous_share) * moving_h
            previous_share = camp.share
            arrive = start + timedelta(hours=(night - 1) * 24 + leg_h)
            leave = start + timedelta(hours=night * 24)
            first, last = hour_index(location, arrive), hour_index(location, leave)
            hours = [metrics_at(location, camp.elevation_m, i) for i in range(first, last + 1)]
            cloud = [
                c
                for c in location["hourly"]["cloud_cover"][max(first, last - DARK_HOURS) : last + 1]
                if c is not None
            ]
            nights.append(
                NightConditions(
                    date=(arrive + utc_offset(location)).date().isoformat(),
                    lat=camp.lat,
                    lon=camp.lon,
                    elevation_m=round(camp.elevation_m),
                    kind=camp.kind,
                    name=camp.name,
                    near_water=camp.near_water,
                    low_c=min(m.temperature_c for m in hours),
                    feels_low_c=min(m.feels_like_c for m in hours),
                    wind_max_kmh=max(m.wind_speed_kmh for m in hours),
                    rain_max_pct=max(m.precipitation_probability_pct for m in hours),
                    cloud_pct=round(sum(cloud) / len(cloud)) if cloud else 0.0,
                )
            )
    except (httpx.HTTPError, KeyError, ValueError, TypeError, IndexError):
        return RouteInsights(status="unavailable")

    return RouteInsights(
        status="ok",
        fetched_at=datetime.now(timezone.utc),
        with_places=places is not None,
        walking=WalkingConditions(
            temp_min_c=min(m.temperature_c for m in walking),
            temp_max_c=max(m.temperature_c for m in walking),
            feels_min_c=min(m.feels_like_c for m in walking),
            wind_max_kmh=max(m.wind_speed_kmh for m in walking),
            rain_max_pct=max(m.precipitation_probability_pct for m in walking),
        ),
        nights=nights,
        sunrise=_daily_time(locations[0], "sunrise", start),
        sunset=_daily_time(locations[0], "sunset", start),
    )


def _self_check() -> None:
    start = datetime(2026, 7, 1, 6, tzinfo=timezone.utc)
    # 3 calendar days -> 3 walking days, 2 nights.
    assert trip_days(start, start + timedelta(days=2), 20) == 3
    # No end date: 20 moving hours at 8 h/day -> 3 days; a short hike is 1 day.
    assert trip_days(start, None, 20) == 3 and trip_days(start, None, 5) == 1
    # 18 moving hours over 3 days = 6 h/day. Hour 7 is 1 h into day 2.
    assert clock_at(start, 7, 6, 3) == start + timedelta(hours=25)
    # The finish stays on the last day rather than rolling into a 4th.
    assert clock_at(start, 18, 6, 3) == start + timedelta(hours=54)


if __name__ == "__main__":
    _self_check()
    print("ok")
