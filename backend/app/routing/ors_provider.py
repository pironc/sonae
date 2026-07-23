import httpx

from app.models.schemas import (
    ElevationPreference,
    RoutePlanResponse,
    SurfacePreference,
    Waypoint,
)
from app.routing.base import RoutingProvider

# Confirmed against openrouteservice's ors-api request/response DTOs (RouteRequest,
# RequestProfileParamsWeightings, GeoJSONRouteResponse): coordinates are [lon, lat],
# the endpoint is POST {base_url}/v2/directions/{profile}/geojson, and the
# response is a GeoJSON FeatureCollection with distance/duration under
# features[0].properties.summary. The self-hosted Docker image additionally
# serves under a "/ors" servlet context path that the public hosted API doesn't
# have -- rather than branching on which one is configured, that difference
# lives entirely in Settings.ors_base_url (see config.py).
ORS_DIRECTIONS_PATH = "/v2/directions/{profile}/geojson"

# ORS foot profiles have no numeric difficulty/steepness weighting (that only
# applies to cycling-* profiles) and no pedestrian surface-preference option, so
# Talos always routes trail-biased with the foot-hiking profile (mountain
# sac_scale paths stay routable) and biases toward quieter/greener ways. This is
# a secondary, self-hosted fallback provider (Valhalla is the default) -- so
# surface_preference and elevation_preference are intentionally unmapped/no-ops
# here; only Valhalla honours them.
_FOOT_PROFILE = "foot-hiking"


def _build_request_body(waypoints: list[Waypoint]) -> dict:
    return {
        "coordinates": [[wp.lon, wp.lat] for wp in waypoints],
        # Bias toward quieter / greener ways (ORS's closest stand-in for
        # "prefer trails over valley roads"). Custom foot_network models are
        # not relied on here -- not all hosted ORS tiers expose them.
        "options": {
            "profile_params": {
                "weightings": {
                    "green": {"factor": 1.0},
                    "quiet": {"factor": 1.0},
                }
            }
        },
    }


class OrsRoutingProvider(RoutingProvider):
    def __init__(self, base_url: str, api_key: str | None) -> None:
        self._base_url = base_url
        self._api_key = api_key

    async def plan(
        self,
        waypoints: list[Waypoint],
        surface_preference: SurfacePreference,
        elevation_preference: ElevationPreference,
    ) -> RoutePlanResponse:
        # Hiking maps to a foot profile; surface/elevation preferences have no ORS
        # foot equivalent (see module docstring above).
        profile = _FOOT_PROFILE
        body = _build_request_body(waypoints)
        # api.openrouteservice.org expects the raw key in this header (no "Bearer" prefix).
        headers = {"Authorization": self._api_key} if self._api_key else {}

        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                f"{self._base_url}{ORS_DIRECTIONS_PATH.format(profile=profile)}",
                json=body,
                headers=headers,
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
