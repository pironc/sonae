import math
import time
from datetime import datetime, timedelta, timezone
from threading import Lock

import httpx

from app.models.schemas import Metrics

OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
OPEN_METEO_ELEVATION_URL = "https://api.open-meteo.com/v1/elevation"
# Public DEM fallback when Open-Meteo's free-tier daily quota is exhausted.
OPENTOPODATA_ELEVATION_URL = "https://api.opentopodata.org/v1/mapzen"
LAPSE_RATE_C_PER_M = 6.5 / 1000
# Open-Meteo's free-tier forecast endpoint horizon.
MAX_FORECAST_DAYS = 16
# Elevation API docs: up to 100 coordinate pairs per request (Open-Meteo and
# OpenTopoData public alike). Keep profile sampling ≤ this so one plan = one call.
ELEVATION_BATCH_SIZE = 100
# Server-side reuse window so chat follow-ups / replans don't re-hit Open-Meteo.
WEATHER_CACHE_TTL_SECONDS = 3 * 60 * 60


class _TtlCache:
    """Process-local TTL cache. Fine for a single backend worker; avoids extra
    upstream calls when the same route is analysed repeatedly within a few hours."""

    def __init__(self, ttl_seconds: float, max_entries: int = 256) -> None:
        self._ttl = ttl_seconds
        self._max = max_entries
        self._data: dict[object, tuple[float, object]] = {}
        self._lock = Lock()

    def get(self, key: object) -> object | None:
        with self._lock:
            row = self._data.get(key)
            if row is None:
                return None
            expires, value = row
            if time.monotonic() >= expires:
                del self._data[key]
                return None
            return value

    def set(self, key: object, value: object) -> None:
        with self._lock:
            now = time.monotonic()
            if len(self._data) >= self._max:
                expired = [k for k, (exp, _) in self._data.items() if now >= exp]
                for k in expired:
                    del self._data[k]
                while len(self._data) >= self._max:
                    self._data.pop(next(iter(self._data)))
            self._data[key] = (now + self._ttl, value)


_elevation_cache = _TtlCache(WEATHER_CACHE_TTL_SECONDS)
_forecast_cache = _TtlCache(WEATHER_CACHE_TTL_SECONDS)


def _round_coord(value: float) -> float:
    # ~11 m — enough to collapse float noise without merging distinct peaks.
    return round(value, 4)


def _elevation_cache_key(points: list[tuple[float, float]]) -> tuple[tuple[float, float], ...]:
    return tuple((_round_coord(lat), _round_coord(lon)) for lat, lon in points)


def _forecast_cache_key(
    checkpoints: list[tuple[float, float, float, float]],
    forecast_days: int,
) -> tuple[object, ...]:
    # Cache the raw hourly arrays by location set, not by start_offset — offset
    # only changes which hour we index, which we recompute cheaply on each call.
    locations = tuple(
        (_round_coord(lat), _round_coord(lon)) for lat, lon, _, _ in checkpoints
    )
    return (locations, forecast_days)


def _feels_like_c(temperature_c: float, wind_speed_kmh: float) -> float:
    """Apparent temperature via the NWS wind-chill formula. Wind chill is only
    defined for cold, breezy conditions (temp <= 10C and wind >= 4.8 km/h);
    outside that range the perceived temperature is just the air temperature."""
    if temperature_c > 10 or wind_speed_kmh < 4.8:
        return round(temperature_c, 1)
    v = wind_speed_kmh**0.16
    chill = 13.12 + 0.6215 * temperature_c - 11.37 * v + 0.3965 * temperature_c * v
    return round(chill, 1)


async def _fetch_elevations_open_meteo(
    client: httpx.AsyncClient, points: list[tuple[float, float]]
) -> list[float]:
    elevations: list[float] = []
    for start in range(0, len(points), ELEVATION_BATCH_SIZE):
        chunk = points[start : start + ELEVATION_BATCH_SIZE]
        response = await client.get(
            OPEN_METEO_ELEVATION_URL,
            params={
                "latitude": ",".join(str(lat) for lat, _ in chunk),
                "longitude": ",".join(str(lon) for _, lon in chunk),
            },
        )
        response.raise_for_status()
        elevations.extend(response.json()["elevation"])
    return elevations


async def _fetch_elevations_opentopodata(
    client: httpx.AsyncClient, points: list[tuple[float, float]]
) -> list[float]:
    elevations: list[float] = []
    for start in range(0, len(points), ELEVATION_BATCH_SIZE):
        chunk = points[start : start + ELEVATION_BATCH_SIZE]
        locations = "|".join(f"{lat},{lon}" for lat, lon in chunk)
        response = await client.get(
            OPENTOPODATA_ELEVATION_URL,
            params={"locations": locations},
        )
        response.raise_for_status()
        payload = response.json()
        if payload.get("status") != "OK":
            raise ValueError(f"OpenTopoData status: {payload.get('status')}")
        elevations.extend(float(row["elevation"]) for row in payload["results"])
    return elevations


async def fetch_elevations(points: list[tuple[float, float]]) -> list[float]:
    """Batch elevation lookups (≤100 coords per request).

    Tries Open-Meteo first (same provider as the forecast pipeline); on HTTP
    failure (notably free-tier 429 daily limits) falls back to OpenTopoData's
    public Mapzen DEM so the terrain graph still works. Results are cached
    server-side for WEATHER_CACHE_TTL_SECONDS.
    """
    if not points:
        return []

    cache_key = _elevation_cache_key(points)
    cached = _elevation_cache.get(cache_key)
    if isinstance(cached, list):
        return list(cached)

    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            elevations = await _fetch_elevations_open_meteo(client, points)
        except (httpx.HTTPError, KeyError, ValueError):
            elevations = await _fetch_elevations_opentopodata(client, points)

    _elevation_cache.set(cache_key, elevations)
    return elevations


def utc_offset(location: dict) -> timedelta:
    """The location's own UTC offset (forecasts are requested with timezone=auto)."""
    return timedelta(seconds=location.get("utc_offset_seconds") or 0)


def hour_index(location: dict, when: datetime) -> int:
    """Index into a location's hourly arrays for the instant `when`, clamped.

    Open-Meteo's hourly arrays start at local midnight *today* (not at the
    current hour), so the index is measured from the array's own first
    timestamp, shifted back to UTC by the location's offset.
    """
    times = location["hourly"]["time"]
    first = datetime.fromisoformat(times[0]).replace(tzinfo=timezone.utc) - utc_offset(location)
    index = round((when - first).total_seconds() / 3600)
    return max(0, min(index, len(times) - 1))


def metrics_at(location: dict, elevation_m: float, index: int) -> Metrics:
    # Deliberately ignore Open-Meteo's own `elevation=` downscaling: we requested
    # the model's native grid temperature/elevation and apply the lapse-rate
    # formula ourselves (per HANDOFF.MD sec. 4) -- letting Open-Meteo downscale
    # too would double-count the adjustment.
    hourly = location["hourly"]

    grid_elevation_m = location.get("elevation", elevation_m)
    grid_temperature_c = hourly["temperature_2m"][index]
    adjusted_temperature_c = grid_temperature_c - LAPSE_RATE_C_PER_M * (
        elevation_m - grid_elevation_m
    )
    # Open-Meteo can return null for an individual hour; coalesce to 0 so one
    # null hour doesn't blow up feels-like (TypeError) and drop the whole turn's
    # weather -- same defensive treatment as precipitation_probability below.
    wind_raw = hourly["wind_speed_10m"][index]
    wind_speed_kmh = float(wind_raw) if wind_raw is not None else 0.0
    cloud_raw = hourly["cloud_cover_low"][index]
    low_cloud_fraction_pct = float(cloud_raw) if cloud_raw is not None else 0.0

    precip = hourly.get("precipitation_probability") or []
    precip_pct = precip[index] if index < len(precip) and precip[index] is not None else 0.0

    return Metrics(
        temperature_c=round(adjusted_temperature_c, 1),
        feels_like_c=_feels_like_c(adjusted_temperature_c, wind_speed_kmh),
        wind_speed_kmh=wind_speed_kmh,
        low_cloud_fraction_pct=low_cloud_fraction_pct,
        precipitation_probability_pct=float(precip_pct),
    )


async def fetch_forecast_locations(
    checkpoints: list[tuple[float, float, float, float]],
    forecast_days: int,
) -> list[dict]:
    cache_key = _forecast_cache_key(checkpoints, forecast_days)
    cached = _forecast_cache.get(cache_key)
    if isinstance(cached, list):
        return cached

    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.get(
            OPEN_METEO_FORECAST_URL,
            params={
                "latitude": ",".join(str(lat) for lat, _, _, _ in checkpoints),
                "longitude": ",".join(str(lon) for _, lon, _, _ in checkpoints),
                "hourly": "temperature_2m,wind_speed_10m,cloud_cover_low,cloud_cover,precipitation_probability",
                "daily": "sunrise,sunset",
                "forecast_days": forecast_days,
                # Local time per location: sunrise / night dates read as the
                # hiker's wall clock there; hour_index converts back to UTC.
                "timezone": "auto",
            },
        )
        response.raise_for_status()

    data = response.json()
    # Multi-location requests return a JSON array (one object per location);
    # a lone location would return a bare object -- normalize to a list.
    locations = data if isinstance(data, list) else [data]
    _forecast_cache.set(cache_key, locations)
    return locations


async def fetch_checkpoint_metrics(
    checkpoints: list[tuple[float, float, float, float]],
    start_offset_hours: float = 0.0,
) -> list[Metrics]:
    """Fetches weather for every checkpoint in ONE Open-Meteo forecast call.

    Each checkpoint is `(lat, lon, elevation_m, elapsed_hours)`. Open-Meteo's
    forecast endpoint accepts comma-separated coordinates and returns a
    per-location array (same multi-location pattern `fetch_elevations` uses) --
    batching this way is what keeps a 10-15 checkpoint route from firing 10-15
    *concurrent* requests, which reliably trips Open-Meteo's free-tier rate
    limit (429). One request for all locations is both gentler on the limit and
    faster.

    `start_offset_hours` anchors each checkpoint's elapsed-hours-since-trip-start
    to a real future start time instead of assuming the hike begins the moment
    this request is made (the hourly array itself begins at local midnight today;
    `hour_index` accounts for that) -- 0 (the default) reproduces the old "starts right now" behavior.
    `forecast_days` is sized to the *latest* checkpoint so the whole trip fits
    in the single fetched window (each checkpoint still indexes its own hour).

    Raw forecast payloads are cached for WEATHER_CACHE_TTL_SECONDS; hour indexing
    is recomputed on every call so a drifting start offset stays correct without
    another upstream hit.
    """
    if not checkpoints:
        return []

    max_total_hours = max(start_offset_hours + elapsed for *_, elapsed in checkpoints)
    forecast_days = min(MAX_FORECAST_DAYS, math.ceil(max_total_hours / 24) + 1)

    locations = await fetch_forecast_locations(checkpoints, forecast_days)

    now = datetime.now(timezone.utc)
    return [
        metrics_at(
            location,
            elevation_m,
            hour_index(location, now + timedelta(hours=start_offset_hours + elapsed_hours)),
        )
        for (_, _, elevation_m, elapsed_hours), location in zip(checkpoints, locations)
    ]
