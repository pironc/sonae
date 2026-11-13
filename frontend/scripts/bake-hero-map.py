#!/usr/bin/env python3
"""Bake landing basemap + Valhalla trail demos.

Usage:
  python3 scripts/bake-hero-map.py              # all routes
  python3 scripts/bake-hero-map.py noria        # Núria hero only
  python3 scripts/bake-hero-map.py almaty       # Terra glade → Big Almaty Peak

Writes into public/landing and src/assets/landing:
  {name}-map.jpg
  {name}-map.json  — viewport, waypoints (px), path (px), elevation_profile,
                     leg breaks, numeric stats (same formatters as the app)
"""

from __future__ import annotations

import json
import math
import sys
import urllib.request
from io import BytesIO
from pathlib import Path
from typing import Any

try:
    from PIL import Image
except ImportError:
    import subprocess

    subprocess.check_call([sys.executable, "-m", "pip", "install", "pillow", "-q"])
    from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "frontend" / "public" / "landing"
ASSETS_DIR = ROOT / "frontend" / "src" / "assets" / "landing"
OUT_DIR.mkdir(parents=True, exist_ok=True)
ASSETS_DIR.mkdir(parents=True, exist_ok=True)

TILE = 512
MAP_ID = "outdoor-v2"
# Hi-DPI bake so the hero window stays sharp when the card is large.
OUT_W, OUT_H = 1920, 1200
OUT_ASPECT = OUT_W / OUT_H
PAD = 0.14
# Extra room under the route for footer + terrain without clipping the end.
PAD_BOTTOM = 0.38
MAX_TILES = 64
PATH_MAX = 220
VALHALLA = "https://valhalla1.openstreetmap.de/route"

# Same overnight-pack Tobler as backend/app/services/vectorization.py
OVERNIGHT_PACK_SPEED_FACTOR = 0.80

Route = dict[str, Any]

ROUTES: dict[str, Route] = {
    # Kept as "hero" filename for the main landing window.
    "noria": {
        "slug": "hero",
        "label": "Núria → Puigmal → Queralbs",
        "waypoints": [
            {
                "lat": 42.3972,
                "lon": 2.1535,
                "kind": "start",
                "label": "Vall de Núria",
            },
            {
                "lat": 42.3833,
                "lon": 2.1167,
                "kind": "via",
                "label": "Puigmal",
            },
            {
                "lat": 42.3495,
                "lon": 2.1633,
                "kind": "end",
                "label": "Queralbs",
            },
        ],
    },
    # Feature-row card (~520 css px wide): a short route baked at a fixed
    # zoom so map labels read at roughly app scale next to the UI chrome.
    "almaty": {
        "slug": "almaty",
        "label": "Prokhodnoe gorge: Terra glade camp → Big Almaty Peak",
        "zoom": 14,
        # Extra room above/below sets the framing (~4 x 2.5 km) and keeps the
        # start pin clear of the card's top toolbar; BAO stays out of frame.
        "pad_top": 0.5,
        "pad_bottom": 0.3,
        "waypoints": [
            {
                "lat": 43.0460,
                "lon": 76.9133,
                "kind": "start",
                "label": "Terra glade",
            },
            {
                "lat": 43.0454,
                "lon": 76.9302,
                "kind": "via",
                "label": "Ridge",
            },
            {
                "lat": 43.0553,
                "lon": 76.9336,
                "kind": "end",
                "label": "Big Almaty Peak",
            },
        ],
    },
}


def load_key() -> str:
    for p in [ROOT / ".env", ROOT / "frontend" / ".env.local"]:
        if not p.exists():
            continue
        for line in p.read_text().splitlines():
            if line.startswith("MAPTILER_API_KEY=") or line.startswith(
                "VITE_MAPTILER_API_KEY="
            ):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit("no MAPTILER_API_KEY / VITE_MAPTILER_API_KEY found")


def latlon_to_world(lat: float, lon: float, zoom: int) -> tuple[float, float]:
    scale = TILE * (2**zoom)
    x = (lon + 180.0) / 360.0 * scale
    siny = min(max(math.sin(math.radians(lat)), -0.9999), 0.9999)
    y = (0.5 - math.log((1.0 + siny) / (1.0 - siny)) / (4.0 * math.pi)) * scale
    return x, y


def world_to_latlon(x: float, y: float, zoom: int) -> tuple[float, float]:
    scale = TILE * (2**zoom)
    lon = x / scale * 360.0 - 180.0
    n = math.pi - 2.0 * math.pi * y / scale
    lat = math.degrees(math.atan(math.sinh(n)))
    return lat, lon


def decode_polyline6(encoded: str) -> list[tuple[float, float]]:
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


def plan_route(
    waypoints: list[dict[str, Any]],
) -> tuple[list[tuple[float, float]], list[int], float, float, list[float], list[float]]:
    """Valhalla pedestrian route. Returns path, leg-ends, km, hours, per-leg km/h."""
    body = {
        "locations": [
            {"lat": w["lat"], "lon": w["lon"], "radius": 5000} for w in waypoints
        ],
        "costing": "pedestrian",
        "costing_options": {
            "pedestrian": {
                "max_hiking_difficulty": 5,
                "shortest": True,
                "use_tracks": 1.0,
                "walkway_factor": 0.4,
                "use_hills": 1.0,
                "step_penalty": 0,
            }
        },
        "units": "kilometers",
    }
    req = urllib.request.Request(
        VALHALLA,
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            "X-Client-Id": "sonae-hero-bake",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        trip = json.load(r)["trip"]

    path: list[tuple[float, float]] = []
    leg_ends: list[int] = []
    leg_km: list[float] = []
    leg_h: list[float] = []
    for leg in trip["legs"]:
        leg_path = decode_polyline6(leg["shape"])
        path.extend(leg_path[1:] if path else leg_path)
        leg_ends.append(len(path) - 1)
        summary = leg["summary"]
        leg_km.append(float(summary["length"]))
        leg_h.append(float(summary["time"]) / 3600.0)

    km = float(trip["summary"]["length"])
    hours = float(trip["summary"]["time"]) / 3600.0
    return path, leg_ends, km, hours, leg_km, leg_h


def downsample(points: list[tuple[float, float]], max_n: int) -> list[tuple[float, float]]:
    if len(points) <= max_n:
        return points
    step = (len(points) - 1) / (max_n - 1)
    out = [points[int(round(i * step))] for i in range(max_n - 1)]
    out.append(points[-1])
    return out


def remap_index(old_i: int, old_n: int, new_n: int) -> int:
    if old_n <= 1:
        return 0
    return int(round(old_i / (old_n - 1) * (new_n - 1)))


def padded_box(
    min_lat: float,
    max_lat: float,
    min_lon: float,
    max_lon: float,
    zoom: int,
    pad_top: float = PAD,
    pad_bottom: float = PAD + PAD_BOTTOM,
) -> tuple[float, float, float, float]:
    x_nw, y_nw = latlon_to_world(max_lat, min_lon, zoom)
    x_se, y_se = latlon_to_world(min_lat, max_lon, zoom)
    left, right = min(x_nw, x_se), max(x_nw, x_se)
    top, bottom = min(y_nw, y_se), max(y_nw, y_se)
    w, h = max(right - left, 1.0), max(bottom - top, 1.0)
    left -= w * PAD
    right += w * PAD
    top -= h * pad_top
    bottom += h * pad_bottom
    w, h = right - left, bottom - top
    if w / h < OUT_ASPECT:
        extra = (h * OUT_ASPECT - w) / 2
        left -= extra
        right += extra
    else:
        extra = (w / OUT_ASPECT - h) / 2
        top -= extra
        bottom += extra
    return left, right, top, bottom


def choose_zoom(min_lat: float, max_lat: float, min_lon: float, max_lon: float) -> int:
    for z in range(15, 9, -1):
        left, right, top, bottom = padded_box(min_lat, max_lat, min_lon, max_lon, z)
        tiles = math.ceil((right - left) / TILE) * math.ceil((bottom - top) / TILE)
        if tiles <= MAX_TILES:
            return z
    return 10


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371.0
    lat1, lon1 = math.radians(a[0]), math.radians(a[1])
    lat2, lon2 = math.radians(b[0]), math.radians(b[1])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    )
    return 2 * r * math.asin(min(1.0, math.sqrt(h)))


def fetch_elevation_profile(
    path: list[tuple[float, float]],
) -> tuple[list[dict], float, float]:
    """Open-Meteo elev along path → ElevationSample[] + gain/loss (m)."""
    sample = downsample(path, 100)
    elevs: list[float] = []
    batch = 40
    for i in range(0, len(sample), batch):
        chunk = sample[i : i + batch]
        la = ",".join(f"{p[0]:.5f}" for p in chunk)
        lo = ",".join(f"{p[1]:.5f}" for p in chunk)
        url = f"https://api.open-meteo.com/v1/elevation?latitude={la}&longitude={lo}"
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                data = json.load(r)
            elevs.extend(
                float(v) if v is not None else (elevs[-1] if elevs else 0.0)
                for v in data["elevation"]
            )
        except Exception as exc:  # noqa: BLE001
            print("elevation soft-fail:", exc)
            return [], 0.0, 0.0

    profile: list[dict] = []
    dist = 0.0
    gain = loss = 0.0
    for i, (lat, lon) in enumerate(sample):
        if i > 0:
            dist += haversine_km(sample[i - 1], (lat, lon))
            d = elevs[i] - elevs[i - 1]
            if d > 0:
                gain += d
            else:
                loss -= d
        profile.append(
            {
                "distance_km": round(dist, 3),
                "elevation_m": round(elevs[i], 1),
            }
        )
    return profile, gain, loss


def scale_profile_distances(profile: list[dict], target_km: float) -> None:
    if not profile or profile[-1]["distance_km"] <= 0 or target_km <= 0:
        return
    scale = target_km / profile[-1]["distance_km"]
    for s in profile:
        s["distance_km"] = round(s["distance_km"] * scale, 3)


def gain_loss_until(profile: list[dict], max_km: float) -> tuple[float, float]:
    gain = loss = 0.0
    prev = None
    for s in profile:
        if s["distance_km"] > max_km + 1e-6:
            break
        if prev is not None:
            d = s["elevation_m"] - prev
            if d > 0:
                gain += d
            else:
                loss -= d
        prev = s["elevation_m"]
    return gain, loss


def hiking_duration_hours(profile: list[dict], max_km: float | None = None) -> float:
    """Overnight-pack Tobler along a distance/elevation profile."""
    if len(profile) < 2:
        return 0.0
    elapsed = 0.0
    for i in range(1, len(profile)):
        if max_km is not None and profile[i - 1]["distance_km"] >= max_km - 1e-9:
            break
        a, b = profile[i - 1], profile[i]
        end_km = b["distance_km"]
        elev_b = b["elevation_m"]
        if max_km is not None and end_km > max_km:
            t = (max_km - a["distance_km"]) / (b["distance_km"] - a["distance_km"] or 1)
            end_km = max_km
            elev_b = a["elevation_m"] + t * (b["elevation_m"] - a["elevation_m"])
        seg = end_km - a["distance_km"]
        if seg <= 0:
            continue
        slope = ((elev_b - a["elevation_m"]) / 1000.0) / seg
        speed = 6.0 * math.exp(-3.5 * abs(slope + 0.05)) * OVERNIGHT_PACK_SPEED_FACTOR
        elapsed += seg / max(speed, 0.05)
    return round(elapsed, 2)


def stats_block(
    distance_km: float, gain_m: float, loss_m: float, duration_hours: float
) -> dict:
    return {
        "distance_km": round(distance_km, 2),
        "elevation_gain_m": int(round(gain_m)),
        "elevation_loss_m": int(round(loss_m)),
        "duration_hours": duration_hours,
    }


def bake_route(key: str, route_key: str, route: Route) -> None:
    slug = route["slug"]
    waypoints_ll: list[dict[str, Any]] = route["waypoints"]
    print(f"planning {route['label']} via Valhalla…")
    path_ll, leg_ends, km, hours, trip_leg_km, trip_leg_h = plan_route(waypoints_ll)
    print(f"  {len(path_ll)} pts, {km:.1f} km, {hours:.2f} h")

    lats = [p[0] for p in path_ll]
    lons = [p[1] for p in path_ll]
    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)
    zoom = route.get("zoom") or choose_zoom(min_lat, max_lat, min_lon, max_lon)
    pads = {k: route[k] for k in ("pad_top", "pad_bottom") if k in route}
    left, right, top, bottom = padded_box(min_lat, max_lat, min_lon, max_lon, zoom, **pads)

    world_w = right - left
    world_h = bottom - top
    scale_x = OUT_W / world_w
    scale_y = OUT_H / world_h

    def to_px(lat: float, lon: float) -> tuple[float, float]:
        wx, wy = latlon_to_world(lat, lon, zoom)
        return (wx - left) * scale_x, (wy - top) * scale_y

    crop_w = int(math.ceil(world_w))
    crop_h = int(math.ceil(world_h))
    tx0 = int(math.floor(left / TILE))
    ty0 = int(math.floor(top / TILE))
    tx1 = int(math.floor((left + world_w - 1e-6) / TILE))
    ty1 = int(math.floor((top + world_h - 1e-6) / TILE))

    stitch = Image.new("RGB", (crop_w, crop_h), (243, 241, 236))
    print(f"fetching tiles z{zoom} x{tx0}-{tx1} y{ty0}-{ty1}")
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            url = f"https://api.maptiler.com/maps/{MAP_ID}/{zoom}/{tx}/{ty}.png?key={key}"
            try:
                with urllib.request.urlopen(url, timeout=30) as r:
                    tile = Image.open(BytesIO(r.read())).convert("RGB")
            except Exception as exc:  # noqa: BLE001
                print("fail", tx, ty, exc)
                continue
            stitch.paste(tile, (int(tx * TILE - left), int(ty * TILE - top)))

    canvas = stitch.resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)

    out_jpg = OUT_DIR / f"{slug}-map.jpg"
    canvas.save(out_jpg, "JPEG", quality=82, optimize=True)
    canvas.save(ASSETS_DIR / f"{slug}-map.jpg", "JPEG", quality=82, optimize=True)

    path_ds = downsample(path_ll, PATH_MAX)
    path_px = [
        [round(x, 2), round(y, 2)]
        for x, y in (to_px(lat, lon) for lat, lon in path_ds)
    ]
    leg_ends_ds = [remap_index(i, len(path_ll), len(path_ds)) for i in leg_ends]

    waypoints = []
    for w in waypoints_ll:
        x, y = to_px(w["lat"], w["lon"])
        waypoints.append({**w, "x": round(x, 2), "y": round(y, 2)})

    # Snap waypoint markers onto the routed path ends / via for visual alignment.
    if path_px:
        waypoints[0]["x"], waypoints[0]["y"] = path_px[0]
        waypoints[-1]["x"], waypoints[-1]["y"] = path_px[-1]
        if len(leg_ends_ds) >= 1 and len(waypoints) >= 2:
            mid = leg_ends_ds[0]
            waypoints[1]["x"], waypoints[1]["y"] = path_px[mid]

    profile, gain, loss = fetch_elevation_profile(path_ll)
    scale_profile_distances(profile, km)
    if profile:
        gain, loss = gain_loss_until(profile, profile[-1]["distance_km"])
    print(f"  elev +{gain:.0f} / -{loss:.0f} m  ({len(profile)} profile pts)")

    leg0_km = float(trip_leg_km[0]) if trip_leg_km else (km * 0.33)
    leg0_gain, leg0_loss = (
        gain_loss_until(profile, leg0_km) if profile else (0.0, 0.0)
    )
    hours_full = (
        hiking_duration_hours(profile)
        if profile
        else round(hours / OVERNIGHT_PACK_SPEED_FACTOR, 2)
    )
    hours_leg1 = (
        hiking_duration_hours(profile, leg0_km)
        if profile
        else round(
            (trip_leg_h[0] if trip_leg_h else hours * 0.45) / OVERNIGHT_PACK_SPEED_FACTOR,
            2,
        )
    )
    print(f"  Tobler {hours_full:.2f} h (leg1 {hours_leg1:.2f} h)")

    nw = world_to_latlon(left, top, zoom)
    se = world_to_latlon(right, bottom, zoom)
    meta = {
        "width": OUT_W,
        "height": OUT_H,
        "zoom": zoom,
        "center": {
            "lat": (min_lat + max_lat) / 2,
            "lon": (min_lon + max_lon) / 2,
        },
        "bbox": {"north": nw[0], "west": nw[1], "south": se[0], "east": se[1]},
        "waypoints": waypoints,
        "path": path_px,
        "leg_ends": leg_ends_ds,
        "leg1_km": round(leg0_km, 3),
        "elevation_profile": profile,
        "stats": stats_block(km, gain, loss, hours_full),
        "stats_leg1": stats_block(leg0_km, leg0_gain, leg0_loss, hours_leg1),
        "image": f"/landing/{slug}-map.jpg",
        "route_key": route_key,
    }

    raw = json.dumps(meta, indent=2) + "\n"
    (OUT_DIR / f"{slug}-map.json").write_text(raw)
    (ASSETS_DIR / f"{slug}-map.json").write_text(raw)
    print(f"wrote {out_jpg} ({out_jpg.stat().st_size // 1024} KB)")
    print("waypoints:", [(w["label"], w["x"], w["y"]) for w in waypoints])
    print("leg_ends:", leg_ends_ds, "path pts:", len(path_px))


def main() -> None:
    wanted = sys.argv[1:] or list(ROUTES.keys())
    unknown = [k for k in wanted if k not in ROUTES]
    if unknown:
        raise SystemExit(
            f"unknown route(s): {', '.join(unknown)}; "
            f"choose from {', '.join(ROUTES)}"
        )
    key = load_key()
    for route_key in wanted:
        bake_route(key, route_key, ROUTES[route_key])
        print()


if __name__ == "__main__":
    main()
