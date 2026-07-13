import httpx

from app.models.schemas import RoutePlanResponse, SportType, TerrainPreference, Waypoint

# Confirmed against openrouteservice's ors-api request/response DTOs (RouteRequest,
# RequestProfileParamsWeightings, GeoJSONRouteResponse): coordinates are [lon, lat],
# the endpoint is POST {base_url}/ors/v2/directions/{profile}/geojson, and the
# response is a GeoJSON FeatureCollection with distance/duration under
# features[0].properties.summary.
ORS_DIRECTIONS_PATH = "/ors/v2/directions/{profile}/geojson"

# `steepness_difficulty` (options.profile_params.weightings) only applies to
# cycling-* profiles in ORS -- foot profiles have no equivalent query-time
# weighting. So terrain preference for foot sports is instead expressed by
# profile choice: foot-walking avoids steep/rough terrain, foot-hiking allows it.
_FOOT_SPORTS = {SportType.hiking, SportType.trail_running}
_STEEPNESS_DIFFICULTY_BY_TERRAIN = {
    TerrainPreference.easy: 0,
    TerrainPreference.moderate: 2,
    TerrainPreference.challenging: 3,
}


def _resolve_profile(sport: SportType, terrain: TerrainPreference) -> str:
    if sport in _FOOT_SPORTS:
        return "foot-walking" if terrain is TerrainPreference.easy else "foot-hiking"
    return "cycling-road" if sport is SportType.cycling_road else "cycling-mountain"


def _build_request_body(
    waypoints: list[Waypoint], sport: SportType, terrain: TerrainPreference
) -> dict:
    body: dict = {"coordinates": [[wp.lon, wp.lat] for wp in waypoints]}
    if sport not in _FOOT_SPORTS:
        body["options"] = {
            "profile_params": {
                "weightings": {"steepness_difficulty": _STEEPNESS_DIFFICULTY_BY_TERRAIN[terrain]}
            }
        }
    return body


async def compute_route(
    base_url: str, waypoints: list[Waypoint], sport: SportType, terrain: TerrainPreference
) -> RoutePlanResponse:
    profile = _resolve_profile(sport, terrain)
    body = _build_request_body(waypoints, sport, terrain)

    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.post(
            f"{base_url}{ORS_DIRECTIONS_PATH.format(profile=profile)}",
            json=body,
        )
        response.raise_for_status()

    feature = response.json()["features"][0]
    summary = feature["properties"]["summary"]
    coordinates = feature["geometry"]["coordinates"]

    return RoutePlanResponse(
        geometry={"type": "Feature", "properties": {}, "geometry": feature["geometry"]},
        # ORS geometry coordinates are [lon, lat]; the app's convention is (lat, lon).
        path=[(lat, lon) for lon, lat in coordinates],
        distance_km=round(summary["distance"] / 1000, 2),
        duration_hours=round(summary["duration"] / 3600, 2),
    )
