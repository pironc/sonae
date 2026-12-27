"""Huts, shelters and water sources near a saved route (OSM via Overpass).

One bounded query per route; results are cached for the Overpass TTL. A
throttled / failed query returns None (unknown) and is never cached.
"""

from __future__ import annotations

from app.models.schemas import RoutePoi
from app.services.access import _bbox_from_points, _cache_get, _cache_set, _overpass
from app.services.vectorization import snap_to_path
from app.utils.geo import downsample_even, haversine_km

# How far off the line a place still counts as "on the way".
MAX_OFF_ROUTE_M = {"hut": 1000, "shelter": 1000, "water": 300}
# Segment-distance checks run against a thinned line; plenty for these radii.
_PATH_POINTS = 400


def _kind(tags: dict) -> str | None:
    if tags.get("tourism") in ("alpine_hut", "wilderness_hut"):
        return "hut"
    if tags.get("amenity") == "shelter":
        # Bus stops are tagged as shelters too.
        return None if tags.get("shelter_type") == "public_transport" else "shelter"
    if tags.get("natural") == "spring" or tags.get("amenity") == "drinking_water":
        return "water"
    return None


# amenity=shelter covers everything from cabins to wind walls; only these
# shelter_type values mean a roof to sleep under.
_ROOFED_SHELTER_TYPES = {"basic_hut", "lean_to", "weather_shelter"}


def _roofed(kind: str, tags: dict) -> bool:
    if kind == "hut":
        return True
    return kind == "shelter" and tags.get("shelter_type") in _ROOFED_SHELTER_TYPES


# OSM often maps one hut twice (a node and its building outline).
_SAME_PLACE_KM = 0.1


def _dedupe(pois: list[RoutePoi]) -> list[RoutePoi]:
    """Drop huts / shelters within 100 m of one already kept; named ones win."""
    kept: list[RoutePoi] = []
    for poi in sorted(pois, key=lambda p: p.name is None):  # stable: named first
        if poi.kind != "water" and any(
            other.kind != "water"
            and haversine_km((poi.lat, poi.lon), (other.lat, other.lon)) < _SAME_PLACE_KM
            for other in kept
        ):
            continue
        kept.append(poi)
    return sorted(kept, key=lambda p: p.off_route_m)


async def find_route_pois(
    path: list[tuple[float, float]], cache_key: object
) -> list[RoutePoi] | None:
    cached = _cache_get(("route_pois", cache_key))
    if isinstance(cached, list):
        return list(cached)

    south, west, north, east = _bbox_from_points(path, pad_km=1.0)
    box = f"({south:.5f},{west:.5f},{north:.5f},{east:.5f})"
    payload = await _overpass(
        f"""
        [out:json][timeout:25];
        (
          nwr["tourism"~"^(alpine_hut|wilderness_hut)$"]{box};
          nwr["amenity"="shelter"]{box};
          node["natural"="spring"]{box};
          node["amenity"="drinking_water"]{box};
        );
        out center tags;
        """,
        # The public instance often queues for 20-30 s before answering.
        timeout=40.0,
    )
    if payload is None:
        return None

    line = downsample_even(path, _PATH_POINTS)
    pois: list[RoutePoi] = []
    for element in payload["elements"]:
        tags = element.get("tags") or {}
        kind = _kind(tags)
        position = element if element.get("type") == "node" else element.get("center") or {}
        try:
            point = (float(position["lat"]), float(position["lon"]))
        except (KeyError, TypeError, ValueError):
            continue
        if kind is None:
            continue
        snapped, _ = snap_to_path(point, line)
        off_route_m = round(haversine_km(point, snapped) * 1000)
        if off_route_m > MAX_OFF_ROUTE_M[kind]:
            continue
        pois.append(
            RoutePoi(
                kind=kind,
                name=(tags.get("name") or "").strip()[:120] or None,
                lat=point[0],
                lon=point[1],
                off_route_m=off_route_m,
                roofed=_roofed(kind, tags),
            )
        )
    pois.sort(key=lambda poi: poi.off_route_m)
    pois = _dedupe(pois)
    _cache_set(("route_pois", cache_key), pois)
    return pois


def _self_check() -> None:
    assert _kind({"tourism": "alpine_hut"}) == "hut"
    assert _kind({"amenity": "shelter"}) == "shelter"
    assert _kind({"amenity": "shelter", "shelter_type": "public_transport"}) is None
    assert _kind({"natural": "spring"}) == "water"
    assert _kind({"amenity": "parking"}) is None
    hut = RoutePoi(kind="hut", name="Refuge", lat=42.0, lon=2.0, off_route_m=40)
    twin = hut.model_copy(
        update={"kind": "shelter", "name": None, "lat": 42.0002, "off_route_m": 20}
    )
    far = twin.model_copy(update={"lat": 42.01})
    tap = twin.model_copy(update={"kind": "water"})
    assert _dedupe([twin, hut, far, tap]) == [far, tap, hut]
    assert _roofed("hut", {}) and _roofed("shelter", {"shelter_type": "basic_hut"})
    assert not _roofed("shelter", {}) and not _roofed("shelter", {"shelter_type": "rock_shelter"})


if __name__ == "__main__":
    _self_check()
    print("ok")
