"""OSM access-point lookup for trip starts and taxi drop-offs.

Car trips: Overpass finds named amenity=parking near the trip base; Valhalla
*auto* costing measures drive time from the named town so a lot that is
"nearby" as the crow flies but the wrong valley by road is rejected.
Among reachable lots, rank by mountain geography (elevation above the named
town toward the ridges) then drive distance.

Taxi / flexible-end trips: discover access geometrically from OSM —
highway=trailhead, named parkings/huts, path∩driveable-road junctions, and
route=hiking relations (corridor center + optional from=/to=). Filter by
elevation above the town, cluster, optionally confirm taxi reachability,
then prefer proposals that follow a hiking-route corridor between two
road-linked ends — never a curated place list.
"""

from __future__ import annotations

import asyncio
import math
import re
import time
from dataclasses import dataclass, field
from threading import Lock

import httpx

from app.services.meteorology import fetch_elevations
from app.routing.valhalla_provider import _decode_polyline6

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
# Public Overpass instances are aggressively rate-limited and go busy/503 under
# load; a single endpoint silently returning nothing is what made trail
# discovery randomly empty. Rotate across mirrors and retry so a transient
# throttle on one instance doesn't wipe out a whole category of access points.
OVERPASS_MIRRORS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)
_USER_AGENT = "SonaeHikingApp/0.1 (https://github.com/pironc/sonae; trailhead lookup)"
_CACHE_TTL_SECONDS = 3 * 60 * 60
_cache: dict[object, tuple[float, object]] = {}
_cache_lock = Lock()

# FOSSGIS fair-use: keep auto drive checks polite.
_drive_lock = asyncio.Lock()
_last_drive_at = 0.0

# overpass-api.de is the reference instance — reliable and fast for bounded
# queries; the public mirrors are frequently unreachable, so they're only a
# fast-failover fallback (short timeout) and never the first choice. Queries are
# serialized with light spacing so we don't trip the primary's per-IP
# concurrent-slot limit (which shows up as 504s / throttling).
_FALLBACK_TIMEOUT_S = 10.0
# overpass-api.de allows 2 concurrent slots per IP with a per-query cooldown.
# Space queries so a slot frees between them (a burst of 4 back-to-back is what
# made corridor discovery randomly empty — the later query hit "no slots" 429).
_overpass_lock = asyncio.Lock()
_last_overpass_at = 0.0
_OVERPASS_MIN_SPACING_S = 1.2
# One retry after a slot-cooldown pause when every instance rejected the query.
_OVERPASS_RETRY_WAIT_S = 3.0


async def _overpass_once(query: str, *, timeout: float) -> dict | None:
    for index, url in enumerate(OVERPASS_MIRRORS):
        attempt_timeout = timeout if index == 0 else min(timeout, _FALLBACK_TIMEOUT_S)
        payload: object = None
        try:
            async with httpx.AsyncClient(timeout=attempt_timeout) as client:
                response = await client.post(
                    url,
                    data={"data": query},
                    headers={"User-Agent": _USER_AGENT},
                )
            if not response.is_error:
                payload = response.json()
        except (httpx.HTTPError, ValueError, TypeError):
            payload = None
        if isinstance(payload, dict) and isinstance(payload.get("elements"), list):
            return payload
    return None


async def _overpass(query: str, *, timeout: float = 25.0) -> dict | None:
    """POST an Overpass QL query to the primary, falling over to mirrors.

    Returns the parsed JSON payload (guaranteed to carry an ``elements`` list)
    or ``None`` when every instance failed even after a slot-cooldown retry.
    ``None`` means *unknown* — distinct from a genuinely empty ``elements`` — so
    callers never cache a transient throttle as "no data here" for the full TTL.
    Serialized + spaced to stay within the primary's 2 fair-use slots; a dead
    mirror fails fast, not for the full ``timeout``.
    """
    global _last_overpass_at
    async with _overpass_lock:
        wait = _OVERPASS_MIN_SPACING_S - (time.monotonic() - _last_overpass_at)
        if wait > 0:
            await asyncio.sleep(wait)
        try:
            payload = await _overpass_once(query, timeout=timeout)
            if payload is None:
                # All slots busy / transient error — wait for a slot, retry once.
                await asyncio.sleep(_OVERPASS_RETRY_WAIT_S)
                payload = await _overpass_once(query, timeout=timeout)
            return payload
        finally:
            _last_overpass_at = time.monotonic()

# Reachable from the named town by car — still rejects other-valley / abroad lots.
MAX_IMMEDIATE_DRIVE_MIN = 12.0
MAX_NEAR_DRIVE_MIN = 25.0
# Longer drives only when the hiker asks to start higher, or as far_trailheads.
MAX_HIGH_DRIVE_MIN = 35.0
# "Mountain approach": meaningfully above the village floor (not a lower
# lot in the next valley town).
MOUNTAIN_ABOVE_TOWN_M = 80.0
# Confirm/far list: clearly higher trailheads that need a longer drive.
HIGH_ABOVE_TOWN_M = 250.0
# Geographic search around the named town (then filter by drive time).
SEARCH_RADIUS_KM = 18.0
# Taxi / one-way: trail access often sits above the city, not downtown.
DROPOFF_SEARCH_RADIUS_KM = 28.0
# Drive-check mountain-side candidates first (elev + proximity), not only crow-nearest.
MAX_DRIVE_CHECKS = 8
# Taxi reachability checks — keep tiny (FOSSGIS ~1 call/s).
MAX_DROPOFF_DRIVE_CHECKS = 6
MAX_DROPOFF_DRIVE_MIN = 55.0
# How many town→parking drive lines to preview on the map.
MAX_APPROACH_OPTIONS = 4
# Cluster trail∩road nodes so we don't list every sidewalk joint.
JUNCTION_CLUSTER_KM = 0.55

# Map + chat colour pairing (tokens mirrored in frontend :root).
APPROACH_PALETTE: list[tuple[str, str, str]] = [
    ("terracotta", "#c2410c", "Terracotta"),
    ("teal", "#0f766e", "Teal"),
    ("ochre", "#a16207", "Ochre"),
    ("forest", "#166534", "Forest"),
]

ACCESS_TWEAK_HINT = re.compile(
    r"\b("
    r"higher|"
    r"trailhead|"
    r"parking|"
    r"car\s*park|"
    r"drive\s+up|"
    r"start\s+(higher|further|from)|"
    r"begin\s+(higher|at|from)|"
    r"paved|"
    r"road\s+end|"
    r"shorter\s+approach|"
    r"skip\s+(the\s+)?(valley|ascent|climb)|"
    r"from\s+the\s+parking|"
    r"start\s+higher|"
    r"extend\s+the\s+route"
    r")\b",
    re.IGNORECASE,
)

# Explicit "start higher" — elevation may beat pure proximity.
PREFER_HIGHER_HINT = re.compile(
    r"\b("
    r"higher|"
    r"drive\s+up|"
    r"start\s+higher|"
    r"begin\s+higher|"
    r"high(er)?\s+(parking|trailhead)|"
    r"maximize\s+(elevation|altitude)|"
    r"as\s+high\s+as"
    r")\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class AccessPoint:
    name: str
    lat: float
    lon: float
    elevation_m: float
    drive_min: float | None = None  # from named town, when measured


@dataclass(frozen=True)
class HikingCorridor:
    """A mapped OSM route=hiking relation with its stitched trail geometry.

    Unlike the single ``center`` point we used to fetch, this carries the full
    polyline so a real on-trail route can be measured and proposed end to end —
    no geocoding round-trip, no guessing which valley the corridor runs through.
    """

    name: str
    points: list[tuple[float, float]]  # [lat, lon] along the trail
    length_km: float
    from_label: str | None = None
    to_label: str | None = None


@dataclass(frozen=True)
class AccessLookup:
    """Parkings / trail access near the named town, plus whether to ask first."""

    points: list[AccessPoint]
    needs_confirm: bool
    town_label: str | None
    town_elevation_m: float | None
    far_highs: list[AccessPoint]  # tempting but long/awkward — ask first
    hiking_routes: list[AccessPoint] = field(default_factory=list)
    # Structural one-way proposals from route=hiking (from→to or "A – B" title).
    route_pairs: list[tuple[str, str, str]] = field(default_factory=list)
    # Full trail geometries for route=hiking relations near the base (Phase 2).
    corridors: list[HikingCorridor] = field(default_factory=list)


def _cache_get(key: object) -> object | None:
    with _cache_lock:
        row = _cache.get(key)
        if row is None:
            return None
        expires, value = row
        if time.monotonic() >= expires:
            del _cache[key]
            return None
        return value


def _cache_set(key: object, value: object) -> None:
    with _cache_lock:
        if len(_cache) > 64:
            now = time.monotonic()
            for k, (exp, _) in list(_cache.items()):
                if now >= exp:
                    del _cache[k]
        _cache[key] = (time.monotonic() + _CACHE_TTL_SECONDS, value)


def _bbox_from_points(
    points: list[tuple[float, float]],
    *,
    pad_km: float = 4.0,
) -> tuple[float, float, float, float]:
    lats = [lat for lat, _ in points]
    lons = [lon for _, lon in points]
    mid_lat = sum(lats) / len(lats)
    dlat = pad_km / 111.0
    dlon = pad_km / (111.0 * max(0.2, math.cos(math.radians(mid_lat))))
    return (
        min(lats) - dlat,
        min(lons) - dlon,
        max(lats) + dlat,
        max(lons) + dlon,
    )


def _bbox_around(
    center: tuple[float, float],
    radius_km: float,
) -> tuple[float, float, float, float]:
    lat, lon = center
    dlat = radius_km / 111.0
    dlon = radius_km / (111.0 * max(0.2, math.cos(math.radians(lat))))
    return (lat - dlat, lon - dlon, lat + dlat, lon + dlon)


def _parking_name(tags: dict) -> str | None:
    for key in ("name", "name:en", "official_name", "alt_name"):
        value = tags.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


# Guidepost "names" in OSM are often the whole destination board
# (place + km + hiking time fragments) — useless for chat/pins.
_DEST_BOARD = re.compile(
    r"("
    r"\d+[.,]?\d*\s*(km|км|h|hr|час|мин|min)\b|"
    r"\b\d+\s*h\s*\d+\s*min\b|"
    r"туристическ|"
    r"маршрут"
    r")",
    re.IGNORECASE,
)


def _is_usable_access_name(name: str) -> bool:
    cleaned = " ".join(name.split())
    if len(cleaned) < 2 or len(cleaned) > 48:
        return False
    if _DEST_BOARD.search(cleaned):
        return False
    # Multiple destinations crammed into one tag.
    if cleaned.count(",") >= 2 and any(ch.isdigit() for ch in cleaned):
        return False
    return True


def _display_access_name(name: str) -> str:
    """Short label for chat / soft-fail — never paste a destination board."""
    cleaned = " ".join(name.split())
    if not _is_usable_access_name(cleaned):
        # Keep the first clause before a distance/time fragment.
        cut = re.split(
            r"\s+\d+[.,]?\d*\s*(?:km|км|h|hr|час|мин|min)\b",
            cleaned,
            maxsplit=1,
            flags=re.IGNORECASE,
        )[0].strip(" .,;–—-")
        if cut and len(cut) <= 40 and not _DEST_BOARD.search(cut):
            return cut
        return "Trail access"
    return cleaned


async def _overpass_parkings(
    south: float,
    west: float,
    north: float,
    east: float,
) -> list[tuple[str, float, float]]:
    cache_key = (
        round(south, 3),
        round(west, 3),
        round(north, 3),
        round(east, 3),
    )
    cached = _cache_get(("parkings", cache_key))
    if isinstance(cached, list):
        return list(cached)

    query = f"""
    [out:json][timeout:25];
    (
      node["amenity"="parking"]({south},{west},{north},{east});
      way["amenity"="parking"]({south},{west},{north},{east});
    );
    out center tags;
    """
    payload = await _overpass(query, timeout=25.0)
    if payload is None:
        return []  # unknown (throttled) — don't cache, retry next turn

    found = _parse_named_elements(payload, require_name=True, unnamed_prefix=None)
    _cache_set(("parkings", cache_key), found)
    return found


def _parse_named_elements(
    payload: dict,
    *,
    require_name: bool,
    unnamed_prefix: str | None = None,
) -> list[tuple[str, float, float]]:
    found: list[tuple[str, float, float]] = []
    seen: set[tuple[float, float]] = set()
    for element in payload.get("elements") or []:
        tags = element.get("tags") or {}
        name = _parking_name(tags)
        if not name:
            if require_name or not unnamed_prefix:
                continue
            name = unnamed_prefix
        if element.get("type") == "node":
            lat, lon = element.get("lat"), element.get("lon")
        else:
            center = element.get("center") or {}
            lat, lon = center.get("lat"), center.get("lon")
        try:
            point = (float(lat), float(lon))
        except (TypeError, ValueError):
            continue
        key = (round(point[0], 4), round(point[1], 4))
        if key in seen:
            continue
        seen.add(key)
        if unnamed_prefix and name == unnamed_prefix:
            name = f"{unnamed_prefix} ({point[0]:.3f},{point[1]:.3f})"
        found.append((name, point[0], point[1]))
    return found


async def _overpass_trail_access(
    south: float,
    west: float,
    north: float,
    east: float,
) -> list[tuple[str, float, float]]:
    """Trailheads + usable named parkings/huts (no guidepost destination boards)."""
    cache_key = (
        "trail_access_v3",
        round(south, 3),
        round(west, 3),
        round(north, 3),
        round(east, 3),
    )
    cached = _cache_get(cache_key)
    if isinstance(cached, list):
        return list(cached)

    query = f"""
    [out:json][timeout:30];
    (
      node["highway"="trailhead"]({south},{west},{north},{east});
      way["highway"="trailhead"]({south},{west},{north},{east});
      node["amenity"="parking"]["name"]({south},{west},{north},{east});
      way["amenity"="parking"]["name"]({south},{west},{north},{east});
      node["tourism"="alpine_hut"]["name"]({south},{west},{north},{east});
      node["leisure"="picnic_site"]["name"]({south},{west},{north},{east});
    );
    out center tags;
    """
    payload = await _overpass(query, timeout=25.0)
    if payload is None:
        return []  # unknown (throttled) — don't cache, retry next turn

    found: list[tuple[str, float, float]] = []
    seen: set[tuple[float, float]] = set()
    for element in payload.get("elements") or []:
        tags = element.get("tags") or {}
        is_trailhead = tags.get("highway") == "trailhead"
        raw = _parking_name(tags)
        if not raw:
            if not is_trailhead:
                continue
            name = "Trailhead"
        else:
            name = _display_access_name(raw)
            if name == "Trail access":
                if is_trailhead:
                    name = "Trailhead"
                else:
                    continue
            elif not _is_usable_access_name(name):
                continue
        if element.get("type") == "node":
            lat, lon = element.get("lat"), element.get("lon")
        else:
            center = element.get("center") or {}
            lat, lon = center.get("lat"), center.get("lon")
        try:
            point = (float(lat), float(lon))
        except (TypeError, ValueError):
            continue
        key = (round(point[0], 4), round(point[1], 4))
        if key in seen:
            continue
        seen.add(key)
        if name == "Trailhead":
            name = f"Trailhead ({point[0]:.3f},{point[1]:.3f})"
        found.append((name, point[0], point[1]))

    _cache_set(cache_key, found)
    return found


async def _overpass_trail_road_junctions(
    south: float,
    west: float,
    north: float,
    east: float,
) -> list[tuple[str, float, float]]:
    """Where a footpath meets a driveable mountain road (taxi drop / pickup).

    Uses shared OSM nodes between path/footway/steps and
    track|unclassified|service|tertiary — not urban sidewalk∩residential
    (those flood city centres with thousands of crossings).
    """
    cache_key = (
        "trail_road_junc_v1",
        round(south, 3),
        round(west, 3),
        round(north, 3),
        round(east, 3),
    )
    cached = _cache_get(cache_key)
    if isinstance(cached, list):
        return list(cached)

    query = f"""
    [out:json][timeout:45];
    way["highway"~"^(path|footway|steps|bridleway)$"]({south},{west},{north},{east})->.trails;
    way["highway"~"^(track|unclassified|service|tertiary)$"]({south},{west},{north},{east})->.roads;
    node(w.trails)(w.roads);
    out 250;
    """
    payload = await _overpass(query, timeout=30.0)
    if payload is None:
        return []  # unknown (throttled) — don't cache, retry next turn

    found: list[tuple[str, float, float]] = []
    seen: set[tuple[float, float]] = set()
    for element in payload.get("elements") or []:
        if element.get("type") != "node":
            continue
        try:
            point = (float(element["lat"]), float(element["lon"]))
        except (KeyError, TypeError, ValueError):
            continue
        key = (round(point[0], 4), round(point[1], 4))
        if key in seen:
            continue
        seen.add(key)
        # Placeholder — elev-aware label applied after fetch_elevations.
        found.append(("Road end", point[0], point[1]))

    _cache_set(cache_key, found)
    return found


def _cluster_access_points(
    points: list[AccessPoint],
    *,
    radius_km: float = JUNCTION_CLUSTER_KM,
) -> list[AccessPoint]:
    """Keep the highest point in each local cluster."""
    ordered = sorted(points, key=lambda p: -p.elevation_m)
    kept: list[AccessPoint] = []
    for point in ordered:
        if any(
            _haversine_km((point.lat, point.lon), (k.lat, k.lon)) < radius_km
            for k in kept
        ):
            continue
        kept.append(point)
    return kept


def _stitch_segments(
    segments: list[list[tuple[float, float]]],
    *,
    max_gap_km: float = 1.5,
) -> list[tuple[float, float]]:
    """Greedily join member-way segments tail-to-nearest into one polyline.

    Hiking relations list their member ways in no guaranteed order/direction.
    We start from the first segment and repeatedly append whichever remaining
    segment starts (or, flipped, ends) closest to the current tail, stopping
    when the nearest gap exceeds ``max_gap_km`` (a branchy / disjoint relation).
    Good enough to get a representative line, its endpoints, and its length.
    """
    if not segments:
        return []
    chain = list(segments[0])
    remaining = [list(s) for s in segments[1:]]
    while remaining:
        tail = chain[-1]
        best_i: int | None = None
        best_flip = False
        best_d = max_gap_km
        for i, seg in enumerate(remaining):
            d_head = _haversine_km(tail, seg[0])
            d_end = _haversine_km(tail, seg[-1])
            if d_head <= best_d:
                best_i, best_flip, best_d = i, False, d_head
            if d_end <= best_d:
                best_i, best_flip, best_d = i, True, d_end
        if best_i is None:
            break
        seg = remaining.pop(best_i)
        if best_flip:
            seg = seg[::-1]
        # Drop a shared boundary point so we don't duplicate the join.
        chain.extend(seg[1:] if _haversine_km(tail, seg[0]) < 1e-4 else seg)
    return chain


def _polyline_length_km(points: list[tuple[float, float]]) -> float:
    return sum(
        _haversine_km(points[i], points[i + 1]) for i in range(len(points) - 1)
    )


# Bounds so a dense massif (Mont Blanc, Tatras…) can't blow up the geometry
# fetch. `relation[...]; out geom;` in one shot 504s / times out there; instead
# we grab tiny member-ref bodies, drop giant superroutes, and fetch geometry for
# a capped set of member ways.
_MAX_CORRIDOR_RELATIONS = 20
# Above this a relation is a long-distance tour (e.g. a 50 km+ multi-day loop)
# whose geometry is huge and doesn't fit a weekend anyway — skip it so Query B
# stays light and fast on the 2-slot public instance.
_MAX_WAYS_PER_RELATION = 90
_MAX_TOTAL_CORRIDOR_WAYS = 300
_SKIP_MEMBER_ROLES = frozenset(
    {"guidepost", "marker", "sign", "label", "fixme", "alternative", "excursion"}
)


def _corridor_name(tags: dict) -> str | None:
    raw = _parking_name(tags)
    if not raw:
        return None
    name = _display_access_name(raw)
    if name == "Trail access" or not _is_usable_access_name(name):
        cleaned = " ".join(raw.split())
        if len(cleaned) < 4 or len(cleaned) > 72 or _DEST_BOARD.search(cleaned):
            return None
        name = cleaned
    return name


async def _overpass_hiking_route_geometries(
    south: float,
    west: float,
    north: float,
    east: float,
) -> list[HikingCorridor]:
    """route=hiking relations rebuilt into measurable trail polylines.

    Two bounded queries (one big ``out geom;`` 504s in dense massifs):
      A. relation bodies — member way-ids + roles + tags (ids only, tiny).
      B. geometry for a CAPPED union of those member ways.
    Then each relation's polyline is stitched from its ways' geometry by id.
    Purely structural: only what mappers put in OSM for this bbox, no curated
    trail names, no per-region constants.
    """
    cache_key = (
        "hiking_geom_v2",
        round(south, 3),
        round(west, 3),
        round(north, 3),
        round(east, 3),
    )
    cached = _cache_get(cache_key)
    if isinstance(cached, list):
        return list(cached)

    # Query A — relation bodies (member refs only; `out body` omits geometry).
    # Capped: a dense massif has hundreds of relations and the full dump is
    # multi-MB/slow; we only keep a couple dozen anyway.
    body_q = f"""
    [out:json][timeout:25];
    relation["route"="hiking"]({south},{west},{north},{east});
    out body {_MAX_CORRIDOR_RELATIONS * 3};
    """
    body = await _overpass(body_q, timeout=25.0)
    if body is None:
        return []  # unknown (throttled) — don't cache, retry next turn

    # Collect kept relations (skip superroutes) and the union of way ids to fetch.
    kept: list[tuple[str, list[int], str | None, str | None]] = []
    want_ways: list[int] = []
    seen_ways: set[int] = set()
    seen_names: set[str] = set()
    for element in body.get("elements") or []:
        if element.get("type") != "relation" or len(kept) >= _MAX_CORRIDOR_RELATIONS:
            continue
        tags = element.get("tags") or {}
        name = _corridor_name(tags)
        if not name or name.casefold() in seen_names:
            continue
        way_ids: list[int] = []
        for member in element.get("members") or []:
            if member.get("type") != "way":
                continue
            if (member.get("role") or "") in _SKIP_MEMBER_ROLES:
                continue
            try:
                way_ids.append(int(member["ref"]))
            except (KeyError, TypeError, ValueError):
                continue
        if not (1 <= len(way_ids) <= _MAX_WAYS_PER_RELATION):
            continue
        if len(want_ways) + len(way_ids) > _MAX_TOTAL_CORRIDOR_WAYS:
            continue
        seen_names.add(name.casefold())
        from_label = tags.get("from") if isinstance(tags.get("from"), str) else None
        to_label = tags.get("to") if isinstance(tags.get("to"), str) else None
        from_label = " ".join(from_label.split())[:40] if from_label else None
        to_label = " ".join(to_label.split())[:40] if to_label else None
        kept.append((name, way_ids, from_label or None, to_label or None))
        for wid in way_ids:
            if wid not in seen_ways:
                seen_ways.add(wid)
                want_ways.append(wid)

    if not want_ways:
        _cache_set(cache_key, [])
        return []

    # Query B — geometry for exactly those member ways (bounded id list).
    id_list = ",".join(str(w) for w in want_ways)
    geom_q = f"""
    [out:json][timeout:60];
    way(id:{id_list});
    out geom;
    """
    geom = await _overpass(geom_q, timeout=45.0)
    if geom is None:
        return []  # unknown (throttled) — don't cache, retry next turn

    way_geom: dict[int, list[tuple[float, float]]] = {}
    for element in geom.get("elements") or []:
        if element.get("type") != "way":
            continue
        try:
            wid = int(element["id"])
        except (KeyError, TypeError, ValueError):
            continue
        coords = [
            (float(g["lat"]), float(g["lon"]))
            for g in (element.get("geometry") or [])
            if isinstance(g, dict) and "lat" in g and "lon" in g
        ]
        if len(coords) >= 2:
            way_geom[wid] = coords

    corridors: list[HikingCorridor] = []
    for name, way_ids, from_label, to_label in kept:
        segments = [way_geom[wid] for wid in way_ids if wid in way_geom]
        if not segments:
            continue
        points = _stitch_segments(segments)
        if len(points) < 2:
            continue
        length_km = _polyline_length_km(points)
        if length_km < 0.5:
            continue
        corridors.append(
            HikingCorridor(
                name=name,
                points=points,
                length_km=length_km,
                from_label=from_label,
                to_label=to_label,
            )
        )

    _cache_set(cache_key, corridors)
    return corridors


_TRAIL_NAME_SPLIT = re.compile(r"\s*[–—→\-]+\s*|\s+->\s+")


def _trail_endpoint_labels(route_name: str) -> tuple[str, str] | None:
    """Split an OSM route title 'A – B' / 'A -> B' into endpoint labels."""
    parts = _TRAIL_NAME_SPLIT.split(route_name, maxsplit=1)
    if len(parts) != 2:
        return None
    left, right = parts[0].strip(" ."), parts[1].strip(" .")
    if len(left) < 2 or len(right) < 2:
        return None
    if len(left) > 40 or len(right) > 40:
        return None
    return left, right


async def _drive_route(
    origin: tuple[float, float],
    dest: tuple[float, float],
    *,
    base_url: str,
    client_id: str,
) -> tuple[float, list[tuple[float, float]]] | None:
    """Car drive town → parking: minutes + decoded [lat, lon] path."""
    global _last_drive_at
    cache_key = (
        "drive_route",
        round(origin[0], 4),
        round(origin[1], 4),
        round(dest[0], 4),
        round(dest[1], 4),
    )
    cached = _cache_get(cache_key)
    if cached == "fail":
        return None
    if isinstance(cached, tuple) and len(cached) == 2:
        minutes, path = cached
        if isinstance(minutes, (int, float)) and isinstance(path, list):
            return float(minutes), list(path)

    body = {
        "locations": [
            {"lat": origin[0], "lon": origin[1], "radius": 2000},
            {"lat": dest[0], "lon": dest[1], "radius": 2000},
        ],
        "costing": "auto",
        "units": "kilometers",
    }
    headers = {"X-Client-Id": client_id} if client_id else {}
    url = f"{base_url.rstrip('/')}/route"

    async with _drive_lock:
        wait = 1.05 - (time.monotonic() - _last_drive_at)
        if wait > 0:
            await asyncio.sleep(wait)
        try:
            async with httpx.AsyncClient(timeout=40.0) as client:
                response = await client.post(url, json=body, headers=headers)
                _last_drive_at = time.monotonic()
                if response.is_error:
                    _cache_set(cache_key, "fail")
                    return None
                trip = response.json().get("trip") or {}
                summary = trip.get("summary") or {}
                seconds = summary.get("time")
                if seconds is None:
                    _cache_set(cache_key, "fail")
                    return None
                minutes = float(seconds) / 60.0
                path: list[tuple[float, float]] = []
                for leg in trip.get("legs") or []:
                    shape = leg.get("shape")
                    if not isinstance(shape, str):
                        continue
                    leg_path = _decode_polyline6(shape)
                    path.extend(leg_path[1:] if path else leg_path)
                if len(path) < 2:
                    _cache_set(cache_key, "fail")
                    return None
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            _last_drive_at = time.monotonic()
            _cache_set(cache_key, "fail")
            return None

    _cache_set(cache_key, (minutes, path))
    return minutes, path


async def _drive_minutes(
    origin: tuple[float, float],
    dest: tuple[float, float],
    *,
    base_url: str,
    client_id: str,
) -> float | None:
    """Car drive time town → parking via Valhalla auto costing."""
    result = await _drive_route(
        origin, dest, base_url=base_url, client_id=client_id
    )
    return None if result is None else result[0]


def _haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def _above_town_m(point: AccessPoint, town_elev: float | None) -> float:
    if town_elev is None:
        return 0.0
    return point.elevation_m - town_elev


def _approach_tier(point: AccessPoint, town_elev: float | None) -> int:
    """0 = mountain-side above town, 1 = near village floor, 2 = down-valley / other town."""
    above = _above_town_m(point, town_elev)
    if town_elev is None:
        return 0
    if above >= MOUNTAIN_ABOVE_TOWN_M:
        return 0
    if above >= -50.0:
        return 1
    return 2


def _precheck_sort_key(
    point: AccessPoint,
    origin: tuple[float, float],
    town_elev: float | None,
) -> tuple:
    """Which candidates get a Valhalla drive check — mountain-side + local first."""
    crow = _haversine_km(origin, (point.lat, point.lon))
    tier = _approach_tier(point, town_elev)
    # Soft crow cap: still check higher lots a bit farther out before distant lows.
    return (tier, crow > 10.0, -point.elevation_m, crow)


def _hiking_sort_key(
    point: AccessPoint,
    town_elev: float | None,
    *,
    prefer_higher: bool,
) -> tuple:
    """Rank trailheads for a real hike: geography (above town) then drive distance.

    A lower parking in a neighboring valley town (short drive, wrong place) loses
    to a higher lot above the named village even if the drive is a few minutes longer.
    """
    drive = point.drive_min if point.drive_min is not None else 1e9
    tier = _approach_tier(point, town_elev)
    elev = point.elevation_m
    if prefer_higher:
        # Explicit "start higher": elevation dominates within the drive pool.
        return (tier, -elev, drive)
    # Default: mountain approach first; among those, higher + shorter drive.
    # ~12 m of elevation ≈ 1 min drive — a clearly higher lot wins a modest detour.
    return (tier, -(elev - drive * 12.0), drive)


async def find_access_points(
    *,
    path: list[tuple[float, float]] | None = None,
    center: tuple[float, float] | None = None,
    from_town: tuple[float, float] | None = None,
    town_label: str | None = None,
    drive_base_url: str | None = None,
    drive_client_id: str = "",
    prefer_higher: bool = False,
    limit: int = 8,
) -> AccessLookup:
    """Named parkings for a car start near the hiker's town.

    Rank by **mountain geography** (elevation above the named town) and **drive
    distance** from that town. Drive time still rejects other-valley / abroad
    lots; among reachable parkings, a ridge approach above the village beats a
    lower lot in the next town down-valley.
    """
    empty = AccessLookup([], False, town_label, None, [])
    if path and len(path) >= 2:
        south, west, north, east = _bbox_from_points(path, pad_km=6.0)
        search_center = from_town or path[0]
    elif center is not None:
        south, west, north, east = _bbox_around(center, radius_km=SEARCH_RADIUS_KM)
        search_center = from_town or center
    elif from_town is not None:
        south, west, north, east = _bbox_around(from_town, radius_km=SEARCH_RADIUS_KM)
        search_center = from_town
    else:
        return empty

    parkings = await _overpass_parkings(south, west, north, east)
    if not parkings:
        return empty

    coords = [(lat, lon) for _, lat, lon in parkings]
    elev_coords = list(coords)
    if search_center is not None:
        elev_coords.append(search_center)
    try:
        elevations = await fetch_elevations(elev_coords)
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        elevations = [0.0] * len(elev_coords)

    town_elev: float | None = None
    if search_center is not None and len(elevations) == len(coords) + 1:
        town_elev = float(elevations[-1])
        parking_elevs = elevations[:-1]
    else:
        parking_elevs = elevations[: len(coords)]

    candidates = [
        AccessPoint(name=name, lat=lat, lon=lon, elevation_m=float(elev))
        for (name, lat, lon), elev in zip(parkings, parking_elevs)
    ]

    origin = from_town or search_center
    if origin is None:
        candidates.sort(key=lambda p: p.elevation_m, reverse=True)
        return AccessLookup(candidates[:limit], False, town_label, town_elev, [])

    candidates.sort(key=lambda p: _precheck_sort_key(p, origin, town_elev))

    if not drive_base_url:
        candidates.sort(
            key=lambda p: _hiking_sort_key(p, town_elev, prefer_higher=prefer_higher)
        )
        return AccessLookup(candidates[:limit], False, town_label, town_elev, [])

    measured: list[AccessPoint] = []
    for candidate in candidates[:MAX_DRIVE_CHECKS]:
        minutes = await _drive_minutes(
            origin,
            (candidate.lat, candidate.lon),
            base_url=drive_base_url,
            client_id=drive_client_id,
        )
        measured.append(
            AccessPoint(
                name=candidate.name,
                lat=candidate.lat,
                lon=candidate.lon,
                elevation_m=candidate.elevation_m,
                drive_min=minutes,
            )
        )

    immediate = [
        p
        for p in measured
        if p.drive_min is not None and p.drive_min <= MAX_IMMEDIATE_DRIVE_MIN
    ]
    near = [
        p
        for p in measured
        if p.drive_min is not None and p.drive_min <= MAX_NEAR_DRIVE_MIN
    ]
    high_ok = [
        p
        for p in measured
        if p.drive_min is not None and p.drive_min <= MAX_HIGH_DRIVE_MIN
    ]
    far = [
        p
        for p in measured
        if p.drive_min is None or p.drive_min > MAX_NEAR_DRIVE_MIN
    ]

    def _rank(pool: list[AccessPoint]) -> list[AccessPoint]:
        return sorted(
            pool,
            key=lambda p: _hiking_sort_key(p, town_elev, prefer_higher=prefer_higher),
        )

    needs_confirm = False
    # Prefer mountain-side lots (≥ ~80 m above town) among short/near drives.
    mountain_near = [
        p for p in near if _approach_tier(p, town_elev) == 0
    ]
    mountain_immediate = [
        p for p in immediate if _approach_tier(p, town_elev) == 0
    ]

    if prefer_higher:
        pool = _rank(high_ok or near or immediate)
        points = pool[:limit]
        highest = points[0].elevation_m if points else None
        if town_elev is not None and (
            highest is None or highest < town_elev + HIGH_ABOVE_TOWN_M
        ):
            needs_confirm = True
        far_highs = sorted(
            [p for p in far if p.drive_min is not None],
            key=lambda p: -p.elevation_m,
        )[:4]
    else:
        # Default: mountain approaches above the named town, still a local drive.
        pool = mountain_near or mountain_immediate or _rank(immediate or near or high_ok)
        points = _rank(pool)[:limit]
        # Higher/farther optional list — not auto-picked.
        chosen = {id(p) for p in points}
        far_highs = sorted(
            [
                p
                for p in measured
                if id(p) not in chosen
                and p.drive_min is not None
                and _above_town_m(p, town_elev) >= MOUNTAIN_ABOVE_TOWN_M
            ],
            key=lambda p: -p.elevation_m,
        )[:4]
        if not points and far:
            by_geo = _rank([p for p in far if p.drive_min is not None])
            points = by_geo[: min(3, limit)]
            needs_confirm = True
        elif points and _approach_tier(points[0], town_elev) >= 2:
            # Only down-valley options measured — ask before locking that in.
            needs_confirm = True

    return AccessLookup(
        points=points,
        needs_confirm=needs_confirm,
        town_label=town_label,
        town_elevation_m=town_elev,
        far_highs=far_highs,
    )


def _dropoff_sort_key(
    point: AccessPoint,
    origin: tuple[float, float] | None,
    town_elev: float | None,
) -> tuple:
    """Mountain-side first, then closer to the named town (crow or drive_min)."""
    tier = _approach_tier(point, town_elev)
    crow = (
        _haversine_km(origin, (point.lat, point.lon)) if origin is not None else 0.0
    )
    drive = point.drive_min if point.drive_min is not None else crow * 2.5
    return (tier, crow > 18.0, drive, -point.elevation_m, crow)


def _label_road_end(elev_m: float) -> str:
    return f"Road end (~{elev_m:.0f} m)"


async def find_trail_dropoffs(
    *,
    center: tuple[float, float] | None = None,
    from_town: tuple[float, float] | None = None,
    town_label: str | None = None,
    drive_base_url: str | None = None,
    drive_client_id: str = "",
    limit: int = 10,
) -> AccessLookup:
    """Find taxi-reachable trail starts/ends above the named town.

    Pipeline:
      1. Overpass named trailheads/parkings/huts in a wide radius
      2. Overpass path∩(track|unclassified|service|tertiary) junctions
      3. Elevation filter — keep mountain-side (above town), drop city lots
      4. Cluster nearby junctions; optional light Valhalla auto reachability
      5. Rank for drop-off / pickup; start+end may differ (one-way)
    """
    empty = AccessLookup([], False, town_label, None, [])
    search_center = from_town or center
    if search_center is None:
        return empty

    south, west, north, east = _bbox_around(
        search_center, radius_km=DROPOFF_SEARCH_RADIUS_KM
    )
    # Corridors are the primary signal and their fetch is two queries — run it
    # FIRST so it gets the primary Overpass instance's fair-use slots, then the
    # named access. The old path∩road "junction" query is dropped: it was the
    # heaviest access lookup yet produced only anonymous low road-ends; named
    # trailheads / parkings / huts plus the corridors' own endpoints give better
    # taxi drop/pickup points. Sequential (not gather) because the public
    # instance only has 2 slots — a burst just gets the later queries rejected.
    corridors = await _overpass_hiking_route_geometries(south, west, north, east)
    named = await _overpass_trail_access(south, west, north, east)
    junctions: list[tuple[str, float, float]] = []
    spots = named + junctions
    if not spots and not corridors:
        return empty

    coords = [(lat, lon) for _, lat, lon in spots]
    elev_coords = list(coords) + [search_center]
    try:
        elevations = await fetch_elevations(elev_coords)
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        elevations = [0.0] * len(elev_coords)

    town_elev: float | None = None
    if len(elevations) == len(coords) + 1:
        town_elev = float(elevations[-1])
        spot_elevs = elevations[:-1]
    else:
        spot_elevs = elevations[: len(coords)]

    raw_points: list[AccessPoint] = []
    for (name, lat, lon), elev in zip(spots, spot_elevs):
        elev_f = float(elev)
        label = name
        if name == "Road end":
            label = _label_road_end(elev_f)
        elif name.startswith("Trailhead ("):
            label = f"Trailhead (~{elev_f:.0f} m)"
        raw_points.append(
            AccessPoint(
                name=label,
                lat=lat,
                lon=lon,
                elevation_m=elev_f,
                drive_min=None,
            )
        )

    # City-floor parkings drown mountain access — keep elevation above town.
    mountain = [
        p for p in raw_points if _above_town_m(p, town_elev) >= MOUNTAIN_ABOVE_TOWN_M
    ]
    if not mountain and town_elev is not None:
        # Soften: top elev quartile of everything beyond 4 km from downtown.
        distant = [
            p
            for p in raw_points
            if _haversine_km(search_center, (p.lat, p.lon)) >= 4.0
        ]
        distant.sort(key=lambda p: -p.elevation_m)
        mountain = distant[: max(limit * 3, 12)]
    pool = mountain or raw_points

    # Prefer named trailheads/parkings over generic road ends when clustering.
    named_pts = [p for p in pool if not p.name.startswith("Road end")]
    road_pts = [p for p in pool if p.name.startswith("Road end")]
    clustered = _cluster_access_points(named_pts + road_pts)

    # Optional: confirm a taxi can drive from town (few Valhalla auto calls).
    measured: list[AccessPoint] = []
    if drive_base_url:
        pre = sorted(
            clustered,
            key=lambda p: _dropoff_sort_key(p, search_center, town_elev),
        )[:MAX_DROPOFF_DRIVE_CHECKS]
        for candidate in pre:
            minutes = await _drive_minutes(
                search_center,
                (candidate.lat, candidate.lon),
                base_url=drive_base_url,
                client_id=drive_client_id,
            )
            if minutes is None or minutes > MAX_DROPOFF_DRIVE_MIN:
                continue
            measured.append(
                AccessPoint(
                    name=candidate.name,
                    lat=candidate.lat,
                    lon=candidate.lon,
                    elevation_m=candidate.elevation_m,
                    drive_min=minutes,
                )
            )
        if measured:
            clustered = measured + [
                p
                for p in clustered
                if all(
                    _haversine_km((p.lat, p.lon), (m.lat, m.lon)) > JUNCTION_CLUSTER_KM
                    for m in measured
                )
            ]

    clustered.sort(key=lambda p: _dropoff_sort_key(p, search_center, town_elev))
    points = clustered[:limit]
    chosen = {id(p) for p in points}
    far_highs = [
        p
        for p in clustered
        if id(p) not in chosen
        and _above_town_m(p, town_elev) >= HIGH_ABOVE_TOWN_M
    ][:4]
    needs_confirm = bool(points) and _approach_tier(points[0], town_elev) >= 2

    # Named OSM hiking corridors — derived from the geometry we already fetched
    # (midpoint as a landmark), not a second Overpass round-trip. Used for the
    # ctx hiking_routes= hint and the soft-fail fallback list.
    hiking_routes: list[AccessPoint] = []
    route_pairs: list[tuple[str, str, str]] = []
    if corridors:
        mids = [c.points[len(c.points) // 2] for c in corridors]
        try:
            mid_elevs = await fetch_elevations(mids)
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            mid_elevs = [town_elev or 0.0] * len(mids)
        if len(mid_elevs) != len(mids):
            mid_elevs = [town_elev or 0.0] * len(mids)
        for corridor, (lat, lon), elev in zip(corridors, mids, mid_elevs):
            trail = AccessPoint(
                name=corridor.name, lat=lat, lon=lon, elevation_m=float(elev)
            )
            # Keep mountain-side corridors (skip urban walking loops).
            if town_elev is not None and trail.elevation_m < town_elev + 50:
                continue
            hiking_routes.append(trail)
            if corridor.from_label and corridor.to_label:
                ends: tuple[str, str] | None = (
                    corridor.from_label,
                    corridor.to_label,
                )
            else:
                ends = _trail_endpoint_labels(corridor.name)
            if ends:
                route_pairs.append((ends[0], ends[1], corridor.name))
        hiking_routes.sort(key=lambda p: -p.elevation_m)
        hiking_routes = hiking_routes[:12]
        route_pairs = route_pairs[:8]

    # Prefer access points that sit near a hiking-route corridor center.
    if hiking_routes and points:
        def _near_route_bonus(p: AccessPoint) -> tuple:
            nearest = min(
                _haversine_km((p.lat, p.lon), (t.lat, t.lon)) for t in hiking_routes
            )
            return (nearest > 6.0, nearest, -p.elevation_m)

        points = sorted(points, key=_near_route_bonus)[:limit]

    return AccessLookup(
        points=points,
        needs_confirm=needs_confirm,
        town_label=town_label,
        town_elevation_m=town_elev,
        far_highs=far_highs,
        hiking_routes=hiking_routes,
        route_pairs=route_pairs,
        corridors=corridors,
    )


def one_way_dropoff_pairs(
    points: list[AccessPoint],
    *,
    min_km: float = 8.0,
    max_km: float = 24.0,
    limit: int = 4,
) -> list[tuple[AccessPoint, AccessPoint, float]]:
    """Start/end pairs whose crow span fits a multi-day taxi hike budget."""
    pairs: list[tuple[AccessPoint, AccessPoint, float]] = []
    for i, start in enumerate(points):
        for end in points[i + 1 :]:
            dist = _haversine_km((start.lat, start.lon), (end.lat, end.lon))
            if min_km <= dist <= max_km:
                # Prefer higher average elev (more "in the mountains").
                pairs.append((start, end, dist))
    pairs.sort(
        key=lambda row: (
            -(row[0].elevation_m + row[1].elevation_m) / 2.0,
            abs(row[2] - (min_km + max_km) / 2.0),
        )
    )
    return pairs[:limit]


def format_dropoffs(
    lookup: AccessLookup | list[AccessPoint],
    *,
    min_pair_km: float = 8.0,
    max_pair_km: float = 24.0,
) -> str | None:
    """Ctx: geometric access catalog — no curated place gazetteer."""
    if isinstance(lookup, list):
        lookup = AccessLookup(lookup, False, None, None, [])
    if (
        not lookup.points
        and not lookup.far_highs
        and not lookup.hiking_routes
        and not lookup.route_pairs
    ):
        return None

    town = lookup.town_label or "the named town"
    lines: list[str] = []
    if lookup.needs_confirm:
        lines.append(
            f"note=confirm_dropoff: OSM trail access near {town} is thin or "
            "mostly down-valley — prefer dropoffs= above the town toward the "
            "ridges, or ask the hiker to drop pins."
        )

    if lookup.hiking_routes:
        lines.append(
            "hiking_routes=name|elev_m (OSM relation route=hiking — mapped "
            "foot corridors. PREFER proposing along one of these: mid via = "
            "route name; start/end = dropoffs= nearest its ends. Do not invent "
            "a road walk between unrelated parkings.)"
        )
        for trail in lookup.hiking_routes[:8]:
            lines.append(f"{trail.name}|{trail.elevation_m:.0f}")

    if lookup.route_pairs:
        lines.append(
            "route_pairs=start->end|via (endpoints from OSM from=/to= tags or "
            "an A–B route title — use these exact labels in proposed_waypoints)"
        )
        for start, end, via in lookup.route_pairs:
            lines.append(f"{start}->{end}|via:{via}")

    lines.append(
        "dropoffs=name|elev_m|from_town (taxi-reachable path∩road junctions / "
        "trailheads / parkings. Start AND end MUST be from dropoffs= or "
        "route_pairs=/hiking_routes=; different ends OK for one-way)"
    )
    for point in lookup.points:
        via = f"{point.drive_min:.0f}min" if point.drive_min is not None else "taxi"
        lines.append(f"{point.name}|{point.elevation_m:.0f}|{via}")

    if lookup.far_highs:
        lines.append(
            "far_dropoffs=name|elev_m (higher/farther — only if hiker wants a "
            "higher start or a longer taxi)"
        )
        for point in lookup.far_highs:
            lines.append(f"{point.name}|{point.elevation_m:.0f}")

    pairs = one_way_dropoff_pairs(
        lookup.points, min_km=min_pair_km, max_km=max_pair_km
    )
    if pairs:
        lines.append(
            "access_pairs=start->end|crow_km (geometric fallback when no "
            "route_pairs= fit the day budget)"
        )
        for start, end, dist in pairs:
            lines.append(f"{start.name}->{end.name}|{dist:.1f}")

    return "\n".join(lines)


@dataclass(frozen=True)
class ApproachPreview:
    """Town-centre → parking drive line for the map + chat picker."""

    id: str
    label: str
    lat: float
    lon: float
    elevation_m: float
    drive_min: float | None
    color_key: str
    color_hex: str
    color_label: str
    path: list[tuple[float, float]]  # [lat, lon]


async def build_approach_options(
    origin: tuple[float, float],
    parkings: list[AccessPoint],
    *,
    base_url: str,
    client_id: str,
    limit: int = MAX_APPROACH_OPTIONS,
) -> list[ApproachPreview]:
    """Drive geometries from the named place centre to trailheads."""
    options: list[ApproachPreview] = []
    for index, parking in enumerate(parkings[:limit]):
        if index >= len(APPROACH_PALETTE):
            break
        color_key, color_hex, color_label = APPROACH_PALETTE[index]
        routed = await _drive_route(
            origin,
            (parking.lat, parking.lon),
            base_url=base_url,
            client_id=client_id,
        )
        if routed is None:
            # Still show the pin with a straight fallback so the picker isn't empty.
            path = [origin, (parking.lat, parking.lon)]
            drive_min = parking.drive_min
        else:
            drive_min, path = routed
        options.append(
            ApproachPreview(
                id=f"approach-{index + 1}",
                label=parking.name,
                lat=parking.lat,
                lon=parking.lon,
                elevation_m=parking.elevation_m,
                drive_min=drive_min,
                color_key=color_key,
                color_hex=color_hex,
                color_label=color_label,
                path=path,
            )
        )
    return options


def format_approach_choices(options: list[ApproachPreview], *, town: str | None) -> str:
    """Prompt + user-facing list of coloured entry points."""
    where = town or "town centre"
    lines = [
        f"approach_step=REQUIRED show these drive-to-parking options from {where}; "
        "leave proposed_waypoints EMPTY until the hiker picks one. In narrative, "
        "list each parking with its colour label so they match the map.",
    ]
    for opt in options:
        drive = f"{opt.drive_min:.0f} min" if opt.drive_min is not None else "? min"
        lines.append(
            f"{opt.id}|{opt.label}|{opt.color_label}|{opt.elevation_m:.0f}m|{drive}"
        )
    return "\n".join(lines)


def format_access_points(lookup: AccessLookup | list[AccessPoint]) -> str | None:
    if isinstance(lookup, list):
        lookup = AccessLookup(lookup, False, None, None, [])
    if not lookup.points and not lookup.far_highs:
        return None

    town = lookup.town_label or "the named town"
    lines: list[str] = []
    if lookup.needs_confirm:
        town_elev_bit = (
            f" (town ~{lookup.town_elevation_m:.0f} m)"
            if lookup.town_elevation_m is not None
            else ""
        )
        lines.append(
            f"note=confirm_parking: no clear mountain-side trailhead above {town}"
            f"{town_elev_bit}. ASK before using a down-valley or farther lot. "
            f"Prefer trailheads= that sit ABOVE the village toward the ridges."
        )

    lines.append(
        "trailheads=name|elev_m|drive_min_from_town (ranked: ABOVE the named town "
        "toward the mountain/ridges first, then shorter drive; never prefer a "
        "lower parking in a neighboring valley town. For a car overnight loop "
        "start+end MUST be the same parking; modest local trail loop from that lot)"
    )
    for point in lookup.points:
        drive = f"{point.drive_min:.0f}" if point.drive_min is not None else "?"
        lines.append(f"{point.name}|{point.elevation_m:.0f}|{drive}")

    if lookup.far_highs:
        lines.append(
            "far_trailheads=name|elev_m|drive_min (higher/farther — ONLY if hiker "
            "asks to start higher or confirms a longer drive)"
        )
        for point in lookup.far_highs:
            drive = f"{point.drive_min:.0f}" if point.drive_min is not None else "?"
            lines.append(f"{point.name}|{point.elevation_m:.0f}|{drive}")

    return "\n".join(lines)


def match_access_point(
    place_name: str,
    points: list[AccessPoint],
) -> AccessPoint | None:
    """Resolve a proposed place against OSM access candidates before Nominatim."""
    needle = " ".join(place_name.casefold().split())
    if not needle or not points:
        return None

    for point in points:
        hay = point.name.casefold()
        if needle == hay or needle in hay or hay in needle:
            return point

    stop = {"parking", "park", "car", "area", "the", "de", "del", "la", "el", "cim"}
    needle_tokens = {t for t in re.split(r"[^\wÀ-ÿ]+", needle) if t and t not in stop}
    if not needle_tokens:
        return None
    best: AccessPoint | None = None
    best_score = 0
    for point in points:
        hay_tokens = {
            t
            for t in re.split(r"[^\wÀ-ÿ]+", point.name.casefold())
            if t and t not in stop
        }
        score = len(needle_tokens & hay_tokens)
        if score > best_score:
            best_score = score
            best = point
    return best if best_score >= 1 else None
