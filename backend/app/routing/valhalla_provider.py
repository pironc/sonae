import httpx

from app.models.schemas import (
    ElevationPreference,
    RoutePlanResponse,
    SurfacePreference,
    Waypoint,
)
from app.routing.base import RoutingProvider
from app.utils.geo import haversine_km

ROUTE_PATH = "/route"
TRACE_ATTRIBUTES_PATH = "/trace_attributes"

# Any carriageway / street the hiker should not spend hours on.
_STREET_ROAD_CLASSES = frozenset(
    {
        "motorway",
        "trunk",
        "primary",
        "secondary",
        "tertiary",
        "unclassified",
        "residential",
        "service",
        "living_street",
    }
)
_TRAIL_USES = frozenset(
    {"footway", "path", "pedestrian", "steps", "track", "bridleway", "cycleway"}
)

# sac_scale ceiling (OSM): 5 = demanding alpine. Sonae always routes trail-biased,
# so the ceiling stays high enough that alpine path segments near summits stay in
# the graph.
_MAX_HIKING_DIFFICULTY_TRAILS = 5
# Shape points sent to trace_attributes (the public server accepts far more).
_TRACE_MAX_POINTS = 2000

# Valhalla has no pedestrian surface-preference costing option and no true
# elevation-maximize/minimize costing -- surface/elevation preferences are
# best-effort proxies using the closest real knobs Valhalla's pedestrian costing
# exposes, not literal guarantees. The frontend surfaces this as a caveat rather
# than overclaiming.
#
# Critical hiking gotcha: Valhalla's *time/cost* pedestrian mode (shortest=
# false) applies large sac_scale cost multipliers to mountain trails and does
# not weight highway=path at all, so flat valley roads beat mountain trails.
# Distance mode (shortest=true) avoids that failure mode, so routing always uses
# it.
_USE_TRACKS_BY_SURFACE = {
    SurfacePreference.any: 0.5,  # Valhalla's own default
    SurfacePreference.dirt: 1.0,  # fully willing to use unpaved tracks/paths
    SurfacePreference.paved: 0.0,  # avoid tracks, prefer maintained walkways
}
_WALKWAY_FACTOR_BY_SURFACE = {
    SurfacePreference.any: 1.0,  # neutral
    SurfacePreference.dirt: 1.0,  # neutral -- use_tracks does the real work
    SurfacePreference.paved: 0.5,  # actively prefer maintained walkways/sidewalks
}
_USE_HILLS_BY_ELEVATION = {
    ElevationPreference.any: 0.5,
    ElevationPreference.maximize: 1.0,
    ElevationPreference.minimize: 0.0,
}


def _decode_polyline6(encoded: str) -> list[tuple[float, float]]:
    """Decodes Valhalla's default shape encoding: Google's polyline algorithm
    at 1e-6 precision (vs. the more common 1e-5 used elsewhere)."""
    coords: list[tuple[float, float]] = []
    index, lat, lon = 0, 0, 0
    length = len(encoded)
    while index < length:
        for is_lat in (True, False):
            shift = result = 0
            while True:
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if result & 1 else (result >> 1)
            if is_lat:
                lat += delta
            else:
                lon += delta
        coords.append((lat / 1e6, lon / 1e6))
    return coords


def _resolve_costing_options(
    surface_preference: SurfacePreference,
    elevation_preference: ElevationPreference,
) -> dict:
    use_tracks = _USE_TRACKS_BY_SURFACE[surface_preference]
    walkway_factor = _WALKWAY_FACTOR_BY_SURFACE[surface_preference]
    use_hills = _USE_HILLS_BY_ELEVATION[elevation_preference]

    # Sonae always routes trail-biased (the only path mode the UI exposes):
    # favor tracks/footways, allow harder alpine trails, and don't avoid climbing
    # unless the user asked to minimize elevation -- hill avoidance is what makes
    # valley highways win over mountain paths.
    use_tracks = max(use_tracks, 1.0)
    if surface_preference is not SurfacePreference.paved:
        walkway_factor = min(walkway_factor, 0.4)
    if elevation_preference is ElevationPreference.any:
        use_hills = 1.0

    return {
        "pedestrian": {
            "max_hiking_difficulty": _MAX_HIKING_DIFFICULTY_TRAILS,
            # Always distance-based for hiking -- see module comment above.
            "shortest": True,
            "use_tracks": use_tracks,
            "walkway_factor": walkway_factor,
            "use_hills": use_hills,
            # Keep the trail ceiling high; no stair penalty for trail-biased routing.
            "step_penalty": 0,
        }
    }


class ValhallaRoutingProvider(RoutingProvider):
    """Talks to a Valhalla routing service -- by default FOSSGIS's free public
    instance (https://valhalla1.openstreetmap.de), community-run OSM
    infrastructure with no signup/API key and a fair-use rate limit
    (1 call/user/sec, 100 calls/sec total) far more generous than ORS's hosted
    free tier, since it isn't funneling free users toward a paid plan.
    `client_id` is sent as X-Client-Id purely as a courtesy identifying this
    app to the server operators -- it is not an auth credential.
    """

    def __init__(self, base_url: str, client_id: str) -> None:
        self._base_url = base_url.rstrip("/")
        self._client_id = client_id

    async def plan(
        self,
        waypoints: list[Waypoint],
        surface_preference: SurfacePreference,
        elevation_preference: ElevationPreference,
    ) -> RoutePlanResponse:
        # Hiking is foot-based, so routing uses Valhalla's pedestrian costing.
        body = {
            # `radius` (metres) lets alpine peaks / meadows snap onto the nearest
            # path in the graph instead of 400-ing when the pin isn't on an edge.
            "locations": [
                {"lat": wp.lat, "lon": wp.lon, "radius": 5000} for wp in waypoints
            ],
            "costing": "pedestrian",
            "costing_options": _resolve_costing_options(
                surface_preference, elevation_preference
            ),
            "units": "kilometers",
        }
        headers = {"X-Client-Id": self._client_id} if self._client_id else {}

        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                f"{self._base_url}{ROUTE_PATH}", json=body, headers=headers
            )
            if response.is_error:
                detail = response.text
                try:
                    err = response.json()
                    detail = err.get("error") or err.get("message") or detail
                except ValueError:
                    pass
                raise httpx.HTTPStatusError(
                    f"Valhalla {response.status_code}: {detail}",
                    request=response.request,
                    response=response,
                )
            response.raise_for_status()

        trip = response.json()["trip"]
        path: list[tuple[float, float]] = []
        for leg in trip["legs"]:
            leg_path = _decode_polyline6(leg["shape"])
            # Consecutive legs share their boundary point -- drop the duplicate.
            path.extend(leg_path[1:] if path else leg_path)

        geometry = {
            "type": "Feature",
            "properties": {},
            "geometry": {
                "type": "LineString",
                "coordinates": [[lon, lat] for lat, lon in path],
            },
        }

        return RoutePlanResponse(
            geometry=geometry,
            path=path,
            distance_km=round(trip["summary"]["length"], 2),
            duration_hours=round(trip["summary"]["time"] / 3600, 2),
        )

    async def _trace(
        self,
        path: list[tuple[float, float]],
    ) -> tuple[list[dict], list[tuple[float, int | None]]] | None:
        """Map-match `path`: (edges, [(path_km, edge index or None), ...]).

        The second list locates each traced shape point along the path and names
        the edge it matched (None = off the graph). That is what ties an edge to
        a *position on the route*: matching can skip sections (the matched edges
        covered 20 of 30 km on an alpine route), so cumulative edge length does
        not line up with route distance.
        """
        if len(path) < 2:
            return [], []
        # Dense enough to follow the trail between points; a sparse trace gets
        # snapped onto whatever roads lie in the gaps.
        step = max(1, len(path) // _TRACE_MAX_POINTS)
        indices = list(range(0, len(path), step))
        if indices[-1] != len(path) - 1:
            indices.append(len(path) - 1)

        body = {
            "shape": [{"lat": path[i][0], "lon": path[i][1]} for i in indices],
            "costing": "pedestrian",
            # Same ceiling as routing: the default (sac_scale 1) drops alpine
            # paths from the graph, leaving the high sections unmatched.
            "costing_options": {
                "pedestrian": {"max_hiking_difficulty": _MAX_HIKING_DIFFICULTY_TRAILS}
            },
            "shape_match": "walk_or_snap",
            "units": "kilometers",
            "filters": {
                "attributes": [
                    "edge.length",
                    "edge.road_class",
                    "edge.use",
                    "matched.edge_index",
                    "matched.type",
                ],
                "action": "include",
            },
        }
        headers = {"X-Client-Id": self._client_id} if self._client_id else {}
        try:
            async with httpx.AsyncClient(timeout=45.0) as client:
                response = await client.post(
                    f"{self._base_url}{TRACE_ATTRIBUTES_PATH}",
                    json=body,
                    headers=headers,
                )
                if response.is_error:
                    return None
                payload = response.json()
        except (httpx.HTTPError, ValueError, TypeError):
            return None
        edges = payload.get("edges")
        edges = list(edges) if isinstance(edges, list) else []
        matched = payload.get("matched_points")
        matched = matched if isinstance(matched, list) else []

        located: list[tuple[float, int | None]] = []
        km = 0.0
        previous = indices[0]
        for position, index in enumerate(indices):
            for i in range(previous, index):
                km += haversine_km(path[i], path[i + 1])
            previous = index
            point = matched[position] if position < len(matched) else {}
            edge_index = point.get("edge_index")
            on_graph = (
                point.get("type") != "unmatched"
                and isinstance(edge_index, int)
                and 0 <= edge_index < len(edges)
            )
            located.append((km, edge_index if on_graph else None))
        return edges, located

    async def _trace_edges(
        self,
        path: list[tuple[float, float]],
    ) -> list[dict] | None:
        traced = await self._trace(path)
        return None if traced is None else traced[0]

    @staticmethod
    def _edge_is_street(edge: dict) -> bool:
        """True when the edge is a road/street rather than a hiking path/track."""
        use = str(edge.get("use") or "")
        if use in _TRAIL_USES:
            return False
        road_class = str(edge.get("road_class") or "")
        if road_class in _STREET_ROAD_CLASSES:
            return True
        return use in {"road", "ramp", "turn_channel"}

    async def surface_stats(
        self,
        path: list[tuple[float, float]],
    ) -> dict[str, float] | None:
        """Trail vs street km, plus paved approach/exit before/after the hike core."""
        edges = await self._trace_edges(path)
        if edges is None:
            return None
        segments: list[tuple[float, bool]] = []  # (length_km, is_street)
        for edge in edges:
            try:
                length = float(edge.get("length") or 0.0)
            except (TypeError, ValueError):
                continue
            if length <= 0:
                continue
            segments.append((length, self._edge_is_street(edge)))
        if not segments:
            return {"road_km": 0.0, "trail_km": 0.0, "approach_road_km": 0.0, "exit_road_km": 0.0}

        road_km = sum(length for length, street in segments if street)
        trail_km = sum(length for length, street in segments if not street)
        total = road_km + trail_km

        approach = 0.0
        for length, street in segments:
            if not street:
                break
            approach += length

        exit_road = 0.0
        for length, street in reversed(segments):
            if not street:
                break
            exit_road += length

        return {
            "road_km": round(road_km, 2),
            "trail_km": round(trail_km, 2),
            "total_km": round(total, 2),
            "approach_road_km": round(approach, 2),
            "exit_road_km": round(exit_road, 2),
        }

    async def surfaces_at_distances(
        self,
        path: list[tuple[float, float]],
        distances_km: list[float],
    ) -> list[str | None] | None:
        """For each sample distance, 'trail' or 'road' (None if attribution failed).

        A sample takes the kind of the nearest traced point along the route;
        points the engine could not match are off any road, so they are trail.
        """
        traced = await self._trace(path)
        if traced is None:
            return None
        edges, located = traced
        if not edges or not located:
            return [None] * len(distances_km)
        kinds = [
            "road" if index is not None and self._edge_is_street(edges[index]) else "trail"
            for _, index in located
        ]
        out: list[str | None] = []
        cursor = 0
        for distance in distances_km:  # ascending, like `located`
            while cursor < len(located) - 1 and abs(located[cursor + 1][0] - distance) <= abs(
                located[cursor][0] - distance
            ):
                cursor += 1
            out.append(kinds[cursor])
        return out
