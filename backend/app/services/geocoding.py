"""Place-name → coordinate lookup for chat-proposed routes.

Uses OpenStreetMap Nominatim (no API key). Be polite: identify the app and
serialize requests so we stay within their 1 req/sec usage policy.

Trip geography is pinned to a user-stated base place so later vias cannot
jump to a same-named feature hundreds of km away.
"""

from __future__ import annotations

import asyncio
import math
import re
import time

import httpx

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
_USER_AGENT = "SonaeHikingApp/0.1 (https://github.com/pironc/sonae; route chat geocoder)"
_geocode_lock = asyncio.Lock()
_last_geocode_at = 0.0

# Multi-day foot loops stay inside one local massif — not a 75 km crawl.
# Chat planning passes a tighter per-trip radius; this is the absolute ceiling.
DEFAULT_MAX_RADIUS_KM = 20.0

_FLUFF_WORDS = re.compile(
    r"\b(the|a|an|area|zone|spot|trailhead|car\s+park)\b",
    re.IGNORECASE,
)


def _query_variants(place_name: str) -> list[str]:
    """General Nominatim-friendly expansions of model-emitted place labels.

    LLMs often wrap real map names in English fluff ('X parking area',
    'Sanctuary of Y'). Those miss; shorter / reordered forms usually hit —
    anywhere, not for one region.
    """
    raw = " ".join(place_name.strip().split())
    if not raw:
        return []

    variants: list[str] = []

    def add(text: str) -> None:
        cleaned = " ".join(_FLUFF_WORDS.sub(" ", text).split()).strip(" ,.-")
        if cleaned and cleaned.casefold() not in {v.casefold() for v in variants}:
            variants.append(cleaned)

    add(raw)
    simplified = re.sub(r"\bparking area\b", "parking", raw, flags=re.IGNORECASE)
    simplified = re.sub(r"\bcar park\b", "parking", simplified, flags=re.IGNORECASE)
    add(simplified)

    # "Sanctuary of X" / "Refuge of X" → "Sanctuary X", bare "X"
    of_match = re.match(
        r"^(sanctuary|church|refuge|hut|chapel|monastery|abbey|castle|"
        r"pass|col|saddle|lake|peak)\s+of\s+(.+)$",
        simplified,
        flags=re.IGNORECASE,
    )
    if of_match:
        kind, place = of_match.group(1), of_match.group(2).strip()
        add(f"{kind} {place}")
        add(place)

    parking_suffix = re.match(r"^(.+?)\s+parking$", simplified, flags=re.IGNORECASE)
    if parking_suffix:
        place = parking_suffix.group(1).strip()
        add(f"Parking {place}")
        add(place)
    parking_prefix = re.match(r"^parking\s+(.+)$", simplified, flags=re.IGNORECASE)
    if parking_prefix:
        place = parking_prefix.group(1).strip()
        add(f"{place} parking")
        add(place)

    if "," in raw:
        add(raw.split(",", 1)[0])
    return variants


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def _viewbox(lat: float, lon: float, radius_km: float) -> str:
    dlat = radius_km / 111.0
    cos_lat = max(0.2, math.cos(math.radians(lat)))
    dlon = radius_km / (111.0 * cos_lat)
    return f"{lon - dlon},{lat + dlat},{lon + dlon},{lat - dlat}"


def _parse_hits(
    results: list[dict],
) -> list[tuple[float, float, str, str, str]]:
    """(lat, lon, osm_class, osm_type, display_name)."""
    out: list[tuple[float, float, str, str, str]] = []
    for row in results:
        try:
            out.append(
                (
                    float(row["lat"]),
                    float(row["lon"]),
                    str(row.get("class") or ""),
                    str(row.get("type") or ""),
                    str(row.get("display_name") or ""),
                )
            )
        except (KeyError, TypeError, ValueError):
            continue
    return out


def _score_candidate(
    lat: float,
    lon: float,
    osm_class: str,
    osm_type: str,
    display_name: str,
    near: tuple[float, float] | None,
    *,
    hiking_bias: bool,
) -> float:
    """Lower is better. Purely STRUCTURAL — OSM feature kind + distance to the
    trip anchor. No region gazetteer: nothing here favours one massif or country
    over another, so the same logic resolves a base town anywhere on Earth."""
    kind_penalty = 0.0
    if osm_class in {"highway", "railway"}:
        kind_penalty += 40.0
    elif osm_class == "place" or osm_type in {
        "peak",
        "saddle",
        "volcano",
        "alpine_hut",
        "wilderness_hut",
        "hamlet",
        "village",
        "town",
        "suburb",
        "administrative",
    }:
        kind_penalty -= 5.0
    elif osm_class in {"natural", "tourism", "boundary"}:
        kind_penalty -= 3.0

    if near is None:
        return kind_penalty
    return kind_penalty + haversine_km(near, (lat, lon))


async def _nominatim_search(params: dict) -> list[dict]:
    global _last_geocode_at
    async with _geocode_lock:
        wait = 1.05 - (time.monotonic() - _last_geocode_at)
        if wait > 0:
            await asyncio.sleep(wait)
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                response = await client.get(
                    NOMINATIM_SEARCH_URL,
                    params=params,
                    headers={"User-Agent": _USER_AGENT},
                )
                response.raise_for_status()
                data = response.json()
        except (httpx.HTTPError, ValueError, TypeError):
            return []
        finally:
            _last_geocode_at = time.monotonic()
    return data if isinstance(data, list) else []


async def geocode_place(
    place_name: str,
    *,
    near: tuple[float, float] | None = None,
    max_radius_km: float = DEFAULT_MAX_RADIUS_KM,
    hiking_bias: bool = False,
    disambiguate_with: str | None = None,
) -> tuple[float, float] | None:
    """Resolve a place name to (lat, lon), or None if nothing useful is found."""
    variants = _query_variants(place_name)
    if not variants:
        return None

    for query in variants:
        base = {"q": query, "format": "json", "limit": 5}
        attempts: list[dict] = []
        if disambiguate_with:
            attempts.append({**base, "q": f"{query}, {disambiguate_with}"})
        if near is not None:
            # Stay inside the trip radius — never fall back to a global Nominatim
            # search (that is how same-named cols hundreds of km away sneak in,
            # or how "local" drafts balloon into 200 km ridges).
            attempts.append(
                {
                    **base,
                    "viewbox": _viewbox(near[0], near[1], max_radius_km),
                    "bounded": 1,
                }
            )
            if max_radius_km < DEFAULT_MAX_RADIUS_KM:
                attempts.append(
                    {
                        **base,
                        "viewbox": _viewbox(near[0], near[1], DEFAULT_MAX_RADIUS_KM),
                        "bounded": 1,
                    }
                )
            attempts.append(
                {**base, "q": f"{query} near {near[0]:.3f},{near[1]:.3f}"}
            )
        else:
            attempts.append(base)

        best: tuple[float, float] | None = None
        best_score = float("inf")
        wants_parking = "parking" in query.casefold()
        for params in attempts:
            hits = _parse_hits(await _nominatim_search(params))
            for lat, lon, osm_class, osm_type, display_name in hits:
                if near is not None and haversine_km(near, (lat, lon)) > max_radius_km:
                    continue
                score = _score_candidate(
                    lat,
                    lon,
                    osm_class,
                    osm_type,
                    display_name,
                    near,
                    hiking_bias=hiking_bias,
                )
                if wants_parking and osm_type == "parking":
                    score -= 20.0
                if score < best_score:
                    best_score = score
                    best = (lat, lon)
            if best is not None:
                return best
    return None


async def resolve_trip_anchor(
    place_name: str,
) -> tuple[tuple[float, float] | None, bool, list[str]]:
    """Geocode the user-stated base town with a hiking-region bias.

    Returns (coord, ambiguous, region_labels). `ambiguous` is True when the
    top Nominatim hits lie in clearly different regions (>150 km apart) so the
    assistant should ask which one the hiker means.
    """
    query = place_name.strip()
    if not query:
        return None, False, []

    results = await _nominatim_search({"q": query, "format": "json", "limit": 5})
    hits = _parse_hits(results)
    if not hits:
        # Retry with mountain disambiguation.
        point = await geocode_place(query, hiking_bias=True)
        return point, False, []

    scored: list[tuple[float, float, float, str]] = []
    for lat, lon, osm_class, osm_type, display_name in hits:
        score = _score_candidate(
            lat, lon, osm_class, osm_type, display_name, None, hiking_bias=True
        )
        scored.append((score, lat, lon, display_name))
    scored.sort(key=lambda row: row[0])

    # Ambiguous if a competitive second hit is far from the best hiking-biased hit.
    best_score, best_lat, best_lon, best_label = scored[0]
    labels = [row[3].split(",")[0].strip() + " (" + ",".join(row[3].split(",")[1:3]).strip() + ")" for row in scored[:3]]
    ambiguous = False
    for score, lat, lon, _label in scored[1:3]:
        if score - best_score < 30 and haversine_km((best_lat, best_lon), (lat, lon)) > 150:
            ambiguous = True
            break

    # Prefer the hiking-biased winner even when ambiguous (still ask the user).
    refined = await geocode_place(query, hiking_bias=True)
    if refined is not None:
        return refined, ambiguous, labels
    return (best_lat, best_lon), ambiguous, labels


async def geocode_places(
    place_names: list[str],
    *,
    anchor: tuple[float, float] | None = None,
    anchor_label: str | None = None,
    max_radius_km: float = DEFAULT_MAX_RADIUS_KM,
    access_points: list | None = None,
) -> list[tuple[str, float, float]]:
    """Geocode vias relative to a fixed trip anchor (user's base town).

    Never lets the first proposed waypoint redefine the region — a same-named
    feature far away must not steal the trip.

    When `access_points` is provided (OSM access for this corridor), prefer
    those coordinates over Nominatim for matching names.
    """
    from app.services.access import AccessPoint, match_access_point

    candidates: list[AccessPoint] = list(access_points or [])
    resolved: list[tuple[str, float, float]] = []
    previous = anchor

    for index, name in enumerate(place_names):
        matched = match_access_point(name, candidates)
        if matched is not None:
            point = (matched.lat, matched.lon)
            label = matched.name
        else:
            point = await geocode_place(
                name,
                near=anchor,
                max_radius_km=max_radius_km,
                hiking_bias=anchor is None,
                disambiguate_with=anchor_label if anchor is not None else None,
            )
            label = name
            if point is None and previous is not None and previous != anchor:
                point = await geocode_place(
                    name,
                    near=previous,
                    max_radius_km=max_radius_km,
                    disambiguate_with=anchor_label,
                )
        if point is None:
            continue
        if anchor is not None and haversine_km(anchor, point) > max_radius_km:
            continue
        if (
            previous is not None
            and haversine_km(previous, point) < 0.15
            and index < len(place_names) - 1
        ):
            continue
        resolved.append((label, point[0], point[1]))
        previous = point
        if anchor is None:
            anchor = point

    return resolved
