import httpx

from app.models.schemas import Metrics

OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
OPEN_METEO_ELEVATION_URL = "https://api.open-meteo.com/v1/elevation"
LAPSE_RATE_C_PER_M = 6.5 / 1000


async def fetch_elevations(points: list[tuple[float, float]]) -> list[float]:
    async with httpx.AsyncClient(timeout=15.0) as client:
        response = await client.get(
            OPEN_METEO_ELEVATION_URL,
            params={
                "latitude": ",".join(str(lat) for lat, _ in points),
                "longitude": ",".join(str(lon) for _, lon in points),
            },
        )
        response.raise_for_status()
    return response.json()["elevation"]


async def fetch_checkpoint_metrics(
    lat: float, lon: float, elevation_m: float, elapsed_hours: float
) -> Metrics:
    # Deliberately omit `elevation=` here: Open-Meteo would otherwise downscale
    # temperature internally, making the explicit lapse-rate formula below (per
    # HANDOFF.MD sec. 4) double-count the adjustment. We take the model's native
    # grid elevation/temperature and apply the lapse rate ourselves instead.
    async with httpx.AsyncClient(timeout=15.0) as client:
        response = await client.get(
            OPEN_METEO_FORECAST_URL,
            params={
                "latitude": lat,
                "longitude": lon,
                "hourly": "temperature_2m,wind_speed_10m,cloud_cover_low",
                "forecast_days": 2,
                "timezone": "UTC",
            },
        )
        response.raise_for_status()
    data = response.json()
    hourly = data["hourly"]
    index = max(0, min(round(elapsed_hours), len(hourly["time"]) - 1))

    grid_elevation_m = data.get("elevation", elevation_m)
    grid_temperature_c = hourly["temperature_2m"][index]
    adjusted_temperature_c = grid_temperature_c - LAPSE_RATE_C_PER_M * (
        elevation_m - grid_elevation_m
    )

    return Metrics(
        temperature_c=round(adjusted_temperature_c, 1),
        wind_speed_kmh=hourly["wind_speed_10m"][index],
        low_cloud_fraction_pct=hourly["cloud_cover_low"][index],
    )
