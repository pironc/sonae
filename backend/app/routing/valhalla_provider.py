import httpx

from app.models.schemas import (
    ElevationPreference,
    PathPreference,
    RoutePlanResponse,
    SportType,
    SurfacePreference,
    Waypoint,
)
from app.routing.base import RoutingProvider

ROUTE_PATH = "/route"
TRACE_ATTRIBUTES_PATH = "/trace_attributes"

# Road classes that make a "hike" feel like highway verges — reject long shares.
_MAJOR_ROAD_CLASSES = frozenset({"motorway", "trunk", "primary", "secondary"})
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

# sac_scale ceilings (OSM): 3 = demanding mountain hiking, 5 = demanding alpine.
# "Prefer trails" raises the ceiling so alpine path segments near summits stay in
# the graph; "most direct" keeps a moderate ceiling so via-ferrata-grade terrain
# isn't offered as a shortcut.
_MAX_HIKING_DIFFICULTY_DIRECT = 3
_MAX_HIKING_DIFFICULTY_TRAILS = 5

# Valhalla has no crowd-sourced "popularity" signal (that's proprietary to
# Strava's own heatmap data, not part of OSM/Valhalla) and no pedestrian
# surface-preference costing option, and no true elevation-maximize/minimize
# costing -- these are best-effort proxies using the closest real knobs
# Valhalla's pedestrian costing exposes, not literal guarantees. The frontend
# surfaces this as a caveat rather than overclaiming.
#
# Critical hiking gotcha: Valhalla's *time/cost* pedestrian mode (shortest=
# false) applies large sac_scale cost multipliers to mountain trails and does
# not weight highway=path at all, so flat valley roads beat mountain trails.
# Distance mode (shortest=true) avoids that failure mode -- both path
# preferences therefore use it; they differ by trail-difficulty ceiling and
# track willingness instead.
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
    path_preference: PathPreference,
    surface_preference: SurfacePreference,
    elevation_preference: ElevationPreference,
) -> dict:
    use_tracks = _USE_TRACKS_BY_SURFACE[surface_preference]
    walkway_factor = _WALKWAY_FACTOR_BY_SURFACE[surface_preference]
    use_hills = _USE_HILLS_BY_ELEVATION[elevation_preference]
    prefer_trails = path_preference is PathPreference.most_popular

    if prefer_trails:
        # Favor tracks/footways, allow harder alpine trails, and don't avoid
        # climbing when the user hasn't asked to minimize elevation — hill
        # avoidance is what makes valley highways win over mountain paths.
        use_tracks = max(use_tracks, 1.0)
        if surface_preference is not SurfacePreference.paved:
            walkway_factor = min(walkway_factor, 0.4)
        if elevation_preference is ElevationPreference.any:
            use_hills = 1.0

    return {
        "pedestrian": {
            "max_hiking_difficulty": (
                _MAX_HIKING_DIFFICULTY_TRAILS if prefer_trails else _MAX_HIKING_DIFFICULTY_DIRECT
            ),
            # Always distance-based for hiking -- see module comment above.
            "shortest": True,
            "use_tracks": use_tracks,
            "walkway_factor": walkway_factor,
            "use_hills": use_hills,
            # Slightly avoid stairs only; keep trail ceiling high for prefer_trails.
            "step_penalty": 0 if prefer_trails else 5,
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
        sport: SportType,
        path_preference: PathPreference,
        surface_preference: SurfacePreference,
        elevation_preference: ElevationPreference,
    ) -> RoutePlanResponse:
        # Both supported sports (hiking, trail running) are foot-based, so both
        # use Valhalla's pedestrian costing -- `sport` isn't otherwise
        # differentiated today.
        body = {
            # `radius` (metres) lets alpine peaks / meadows snap onto the nearest
            # path in the graph instead of 400-ing when the pin isn't on an edge.
            "locations": [
                {"lat": wp.lat, "lon": wp.lon, "radius": 5000} for wp in waypoints
            ],
            "costing": "pedestrian",
            "costing_options": _resolve_costing_options(
                path_preference, surface_preference, elevation_preference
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

    async def _trace_edges(
        self,
        path: list[tuple[float, float]],
    ) -> list[dict] | None:
        if len(path) < 2:
            return []
        step = max(1, len(path) // 80)
        sampled = path[::step]
        if sampled[-1] != path[-1]:
            sampled.append(path[-1])

        body = {
            "shape": [{"lat": lat, "lon": lon} for lat, lon in sampled],
            "costing": "pedestrian",
            "shape_match": "map_snap",
            "units": "kilometers",
            "filters": {
                "attributes": ["edge.length", "edge.road_class", "edge.use"],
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
        return list(edges) if isinstance(edges, list) else []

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

    async def major_road_km(
        self,
        path: list[tuple[float, float]],
    ) -> float | None:
        """Km of motorway/trunk/primary/secondary along a pedestrian path."""
        edges = await self._trace_edges(path)
        if edges is None:
            return None
        major_km = 0.0
        for edge in edges:
            road_class = str(edge.get("road_class") or "")
            use = str(edge.get("use") or "")
            try:
                length = float(edge.get("length") or 0.0)
            except (TypeError, ValueError):
                continue
            if road_class not in _MAJOR_ROAD_CLASSES:
                continue
            if use in _TRAIL_USES:
                continue
            major_km += length
        return round(major_km, 2)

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
        """For each sample distance, 'trail' or 'road' (None if attribution failed)."""
        edges = await self._trace_edges(path)
        if edges is None:
            return None
        # Cumulative edge ends: [(end_km, is_street), ...]
        cursor = 0.0
        spans: list[tuple[float, bool]] = []
        for edge in edges:
            try:
                length = float(edge.get("length") or 0.0)
            except (TypeError, ValueError):
                continue
            if length <= 0:
                continue
            cursor += length
            spans.append((cursor, self._edge_is_street(edge)))
        if not spans:
            return [None] * len(distances_km)

        out: list[str | None] = []
        for distance in distances_km:
            kind: str | None = None
            for end_km, is_street in spans:
                if distance <= end_km + 1e-6:
                    kind = "road" if is_street else "trail"
                    break
            if kind is None:
                kind = "road" if spans[-1][1] else "trail"
            out.append(kind)
        return out
