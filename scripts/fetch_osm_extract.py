#!/usr/bin/env python3
"""Downloads a Geofabrik OSM extract, filters it to hiking-relevant ways with
osmium-tool, and loads the result into a local SQLite database with an RTREE
spatial index -- HANDOFF.MD Phase 1 (Spatial ETL Engine). Uses SQLite's built-in
RTREE virtual table instead of the SpatiaLite extension (see HANDOFF.MD sec. 2
for why: it avoids bundling libspatialite/GEOS/PROJ across container archs).

Usage:
    python3 scripts/fetch_osm_extract.py

Configuration via environment variables:
    OSM_EXTRACT_URL   Geofabrik .osm.pbf URL to download (default: Occitanie
                      region, which covers the French side of the Pyrenees)
    OSM_BBOX          "minlon,minlat,maxlon,maxlat" clip applied before
                      filtering (default: central French Pyrenees)
    OSM_DATA_DIR      Working directory for downloaded/intermediate files
    OSM_DB_PATH       Output SQLite database path
"""
import json
import os
import sqlite3
import subprocess
import sys
import urllib.request
from pathlib import Path

DEFAULT_EXTRACT_URL = "https://download.geofabrik.de/europe/france/occitanie-latest.osm.pbf"
DEFAULT_BBOX = "-0.5,42.6,2.0,43.1"
INCLUDED_TAGS = [
    "w/highway=path",
    "w/highway=track",
    "w/highway=footway",
    "w/highway=residential",
    "w/highway=tertiary",
    "w/highway=unclassified",
    "r/route=hiking",
]


def run(cmd: list[str]) -> None:
    print(f"+ {' '.join(cmd)}", file=sys.stderr)
    subprocess.run(cmd, check=True)


def download(url: str, dest: Path) -> None:
    if dest.exists():
        print(f"Using cached extract at {dest}", file=sys.stderr)
        return
    print(f"Downloading {url} -> {dest}", file=sys.stderr)
    urllib.request.urlretrieve(url, dest)  # noqa: S310 - trusted Geofabrik URL


def load_into_sqlite(geojson_path: Path, db_path: Path) -> None:
    with open(geojson_path) as f:
        data = json.load(f)

    conn = sqlite3.connect(db_path)
    conn.execute("DROP TABLE IF EXISTS trails")
    conn.execute("DROP TABLE IF EXISTS trails_rtree")
    conn.execute(
        """
        CREATE TABLE trails (
            id INTEGER PRIMARY KEY,
            highway TEXT,
            name TEXT,
            geometry TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE VIRTUAL TABLE trails_rtree USING rtree(id, min_lat, max_lat, min_lon, max_lon)"
    )

    count = 0
    for feature in data.get("features", []):
        geometry = feature.get("geometry")
        if not geometry or geometry.get("type") not in ("LineString", "MultiLineString"):
            continue
        coords = geometry["coordinates"]
        points = (
            coords if geometry["type"] == "LineString" else [p for line in coords for p in line]
        )
        if not points:
            continue
        lons = [p[0] for p in points]
        lats = [p[1] for p in points]
        props = feature.get("properties", {})

        cursor = conn.execute(
            "INSERT INTO trails (highway, name, geometry) VALUES (?, ?, ?)",
            (props.get("highway"), props.get("name"), json.dumps(geometry)),
        )
        conn.execute(
            "INSERT INTO trails_rtree VALUES (?, ?, ?, ?, ?)",
            (cursor.lastrowid, min(lats), max(lats), min(lons), max(lons)),
        )
        count += 1

    conn.commit()
    conn.close()
    print(f"Loaded {count} trail segments into {db_path}", file=sys.stderr)


def main() -> None:
    # `or` (not `.get(key, default)`) so an empty-string env var -- e.g. an unset
    # docker-compose interpolation -- falls back to the default instead of "".
    extract_url = os.environ.get("OSM_EXTRACT_URL") or DEFAULT_EXTRACT_URL
    bbox = os.environ.get("OSM_BBOX") or DEFAULT_BBOX
    # "/data" is only meaningful inside the container (docker-compose.yml sets it
    # explicitly there); outside Docker this defaults to ./data so a bare local
    # invocation doesn't try to write to the filesystem root.
    data_dir = Path(os.environ.get("OSM_DATA_DIR") or "data")
    db_path = Path(os.environ.get("OSM_DB_PATH", str(data_dir / "trails.sqlite")))
    data_dir.mkdir(parents=True, exist_ok=True)

    if db_path.exists():
        print(
            f"{db_path} already exists -- skipping ETL. Delete it to force a rebuild.",
            file=sys.stderr,
        )
        return

    raw_pbf = data_dir / "region.osm.pbf"
    clipped_pbf = data_dir / "clipped.osm.pbf"
    filtered_pbf = data_dir / "trails.osm.pbf"
    geojson_path = data_dir / "trails.geojson"

    download(extract_url, raw_pbf)
    run(["osmium", "extract", "--bbox", bbox, str(raw_pbf), "-o", str(clipped_pbf), "--overwrite"])
    run(
        [
            "osmium",
            "tags-filter",
            str(clipped_pbf),
            *INCLUDED_TAGS,
            "-o",
            str(filtered_pbf),
            "--overwrite",
        ]
    )
    run(["osmium", "export", str(filtered_pbf), "-o", str(geojson_path), "-f", "geojson", "--overwrite"])
    load_into_sqlite(geojson_path, db_path)


if __name__ == "__main__":
    main()
