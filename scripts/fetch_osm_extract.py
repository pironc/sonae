#!/usr/bin/env python3
"""Downloads Geofabrik OSM extracts, filters them to hiking-relevant ways with
osmium-tool, and loads the result into a local SQLite database with an RTREE
spatial index -- HANDOFF.MD Phase 1 (Spatial ETL Engine). Uses SQLite's built-in
RTREE virtual table instead of the SpatiaLite extension (see HANDOFF.MD sec. 2
for why: it avoids bundling libspatialite/GEOS/PROJ across container archs).

Also builds a regional vector-tile archive (pyrenees.mbtiles) from the same
bbox-clipped extract with Tilemaker, for the frontend's self-hosted MapLibre
basemap. The bbox-clipped extract (clipped.osm.pbf) is kept around rather than
deleted -- it doubles as the input openrouteservice needs for its routing graph.

Usage:
    python3 scripts/fetch_osm_extract.py

Configuration via environment variables:
    OSM_EXTRACT_URLS  Comma-separated Geofabrik .osm.pbf URLs. The default
                      covers the whole France-Spain border plus a ~100 km
                      buffer on every side, which spans several of Geofabrik's
                      regional extracts on both sides of the border (Geofabrik
                      splits France by its pre-2016 regions and Spain by
                      autonomous communities; there is no single "Pyrenees"
                      extract) plus Andorra, which is its own tiny extract and
                      would otherwise be a hole in the middle of the map. Each
                      extract is downloaded, clipped to OSM_BBOX, and the clips
                      are merged into one clipped.osm.pbf.
                      (OSM_EXTRACT_URL, singular, is still honored as an alias.)
    OSM_BBOX          "minlon,minlat,maxlon,maxlat" clip applied before
                      filtering (default: the France-Spain border envelope
                      plus ~100 km on every side)
    OSM_DATA_DIR      Working directory for downloaded/intermediate files
    OSM_DB_PATH       Output SQLite database path

Each output artifact (clipped.osm.pbf, trails.sqlite, pyrenees.mbtiles) is
produced independently and skipped if it already exists, so re-running after
only one of them is deleted regenerates just that one. A stamp file records
the bbox/URLs the artifacts were built from; if the configuration changes,
all derived artifacts are invalidated and rebuilt automatically (downloaded
raw extracts are kept -- they are clipped, not consumed).
"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import urllib.request
from pathlib import Path

# Every regional extract intersecting the default bbox below. France side uses
# Geofabrik's pre-2016 region names (no "Occitanie"/"Nouvelle-Aquitaine"
# extracts exist); Spain side uses autonomous communities; Andorra is separate.
DEFAULT_EXTRACT_URLS = [
    "https://download.geofabrik.de/europe/andorra-latest.osm.pbf",
    "https://download.geofabrik.de/europe/france/aquitaine-latest.osm.pbf",
    "https://download.geofabrik.de/europe/france/midi-pyrenees-latest.osm.pbf",
    "https://download.geofabrik.de/europe/france/languedoc-roussillon-latest.osm.pbf",
    "https://download.geofabrik.de/europe/spain/pais-vasco-latest.osm.pbf",
    "https://download.geofabrik.de/europe/spain/navarra-latest.osm.pbf",
    "https://download.geofabrik.de/europe/spain/la-rioja-latest.osm.pbf",
    "https://download.geofabrik.de/europe/spain/aragon-latest.osm.pbf",
    "https://download.geofabrik.de/europe/spain/cataluna-latest.osm.pbf",
    "https://download.geofabrik.de/europe/spain/castilla-y-leon-latest.osm.pbf",
]
# Envelope of the France-Spain border (Hendaye to Cerbere, lat ~42.33-43.38)
# padded by ~100 km: 100/111.32 ~= 0.9 degrees of latitude, and 100 km of
# longitude at lat 42.85 is 100/(111.32*cos(42.85 deg)) ~= 1.2 degrees.
DEFAULT_BBOX = "-3.0,41.4,4.4,44.3"
INCLUDED_TAGS = [
    "w/highway=path",
    "w/highway=track",
    "w/highway=footway",
    "w/highway=residential",
    "w/highway=tertiary",
    "w/highway=unclassified",
    "r/route=hiking",
]
# Our own config (backend/tilemaker-config.json, copied to /app by the
# Dockerfile): Tilemaker's stock OpenMapTiles config minus the 4 layers that
# source external Natural Earth shapefiles we don't bundle (tilemaker errors
# with "Can't read shapefiles unless a bounding box is provided" otherwise).
TILEMAKER_CONFIG = "/app/tilemaker-config.json"
# Debian's `tilemaker` package ships this OpenMapTiles-schema resource under
# /usr/share/doc rather than /usr/share -- confirmed against the package's
# file list, not the upstream repo layout (which differs).
TILEMAKER_PROCESS = "/usr/share/doc/tilemaker/examples/process-openmaptiles.lua"
# Geofabrik 302-redirects a bad/renamed extract path to its HTML index page
# rather than 404ing, and urllib follows redirects silently -- so a wrong URL
# downloads a few-KB HTML file that looks "successful" until osmium chokes on
# it three steps later. The smallest real Geofabrik extract we use (Andorra)
# is ~3 MB while the HTML error page is a few KB, so 1 MB cleanly separates
# the two.
MIN_VALID_PBF_BYTES = 1 * 1024 * 1024


def run(cmd: list[str]) -> None:
    print(f"+ {' '.join(cmd)}", file=sys.stderr)
    subprocess.run(cmd, check=True)


def download(url: str, dest: Path) -> None:
    if dest.exists():
        if dest.stat().st_size >= MIN_VALID_PBF_BYTES:
            print(f"Using cached extract at {dest}", file=sys.stderr)
            return
        print(f"{dest} exists but is too small to be a real extract -- redownloading", file=sys.stderr)
        dest.unlink()

    print(f"Downloading {url} -> {dest}", file=sys.stderr)
    urllib.request.urlretrieve(url, dest)  # noqa: S310 - trusted Geofabrik URL
    size = dest.stat().st_size
    if size < MIN_VALID_PBF_BYTES:
        dest.unlink()
        raise RuntimeError(
            f"Downloaded file from {url} is only {size} bytes -- Geofabrik almost "
            "certainly redirected to an error/index page instead of a real .osm.pbf"
        )


def load_into_sqlite(geojsonseq_path: Path, db_path: Path) -> None:
    # The input is GeoJSON Text Sequences (osmium export -f geojsonseq): one
    # feature per line, each prefixed with an RS (0x1e) control character.
    # Parsed line-by-line rather than as one document -- a plain json.load of
    # the whole-region export (1 GB+ of text, several times that as Python
    # objects) OOM-kills the ETL container.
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
    with open(geojsonseq_path) as f:
        for line in f:
            line = line.strip().lstrip("\x1e")
            if not line:
                continue
            feature = json.loads(line)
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


def slug_of(url: str) -> str:
    return url.rstrip("/").rsplit("/", 1)[-1].removesuffix(".osm.pbf").removesuffix("-latest")


def ensure_clipped_pbf(data_dir: Path, clipped_pbf: Path, extract_urls: list[str], bbox: str) -> None:
    if clipped_pbf.exists():
        print(f"Using cached clipped extract at {clipped_pbf}", file=sys.stderr)
        return
    clipped_parts: list[Path] = []
    for url in extract_urls:
        slug = slug_of(url)
        raw = data_dir / f"region-{slug}.osm.pbf"
        part = data_dir / f"clipped-{slug}.osm.pbf"
        download(url, raw)
        run(["osmium", "extract", "--bbox", bbox, str(raw), "-o", str(part), "--overwrite"])
        clipped_parts.append(part)

    if len(clipped_parts) == 1:
        clipped_parts[0].replace(clipped_pbf)
    else:
        # Geofabrik extracts overlap at region borders; `osmium merge` handles
        # that (identical objects appearing in several inputs are emitted once).
        run(["osmium", "merge", *map(str, clipped_parts), "-o", str(clipped_pbf), "--overwrite"])
        for part in clipped_parts:
            part.unlink()


def ensure_trails_sqlite(clipped_pbf: Path, filtered_pbf: Path, geojsonseq_path: Path, db_path: Path) -> None:
    if db_path.exists():
        print(
            f"{db_path} already exists -- skipping trail SQLite build. Delete it to force a rebuild.",
            file=sys.stderr,
        )
        return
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
    # geojsonseq (one feature per line), NOT geojson: see load_into_sqlite.
    run(["osmium", "export", str(filtered_pbf), "-o", str(geojsonseq_path), "-f", "geojsonseq", "--overwrite"])
    load_into_sqlite(geojsonseq_path, db_path)


def ensure_vector_tiles(clipped_pbf: Path, mbtiles_path: Path, bbox: str) -> None:
    if mbtiles_path.exists():
        print(f"{mbtiles_path} already exists -- skipping tile build. Delete it to force a rebuild.", file=sys.stderr)
        return
    store_dir = mbtiles_path.parent / "tilemaker-store"
    store_dir.mkdir(exist_ok=True)
    try:
        run(
            [
                "tilemaker",
                "--input",
                str(clipped_pbf),
                "--output",
                str(mbtiles_path),
                "--config",
                TILEMAKER_CONFIG,
                "--process",
                TILEMAKER_PROCESS,
                # osmium extract doesn't set a bbox header on its output, and
                # tilemaker writes zeroed-out mbtiles metadata bounds/center
                # without one -- which then makes MapLibre/Martin think the
                # tileset only covers a degenerate point at (0, 0) and skip
                # requesting any real tiles for the actual region.
                "--bbox",
                bbox,
                # Spill the node store to disk instead of RAM: the whole
                # border-region extract is ~1 GB of PBF, whose in-memory store
                # doesn't reliably fit alongside everything else in a default
                # Docker Desktop VM (the ETL was OOM-killed once already).
                "--store",
                str(store_dir),
            ]
        )
    finally:
        shutil.rmtree(store_dir, ignore_errors=True)


def invalidate_stale_artifacts(stamp_path: Path, config: dict, artifacts: list[Path]) -> None:
    """Delete derived artifacts when the bbox/extract-URL config has changed.

    Without this, someone editing OSM_BBOX in .env and re-running compose would
    silently keep serving tiles/trails/routes for the old region -- every
    ensure_* step short-circuits on its artifact already existing. Raw
    downloaded extracts are deliberately NOT deleted: they are clipped, not
    consumed, so a bbox change only needs a re-clip, not a re-download.
    """
    previous = None
    if stamp_path.exists():
        try:
            previous = json.loads(stamp_path.read_text())
        except json.JSONDecodeError:
            previous = None
    if previous == config:
        return
    if not any(artifact.exists() for artifact in artifacts):
        return
    # Also covers artifacts from before this stamp existed (previous is None
    # but artifacts are present): with no record of what built them, they
    # can't be trusted to match the current config.
    print(
        "OSM bbox/extract configuration changed (or predates config tracking) "
        "-- invalidating derived artifacts",
        file=sys.stderr,
    )
    for artifact in artifacts:
        if artifact.exists():
            print(f"  removing {artifact}", file=sys.stderr)
            artifact.unlink()


def main() -> None:
    # `or` (not `.get(key, default)`) so an empty-string env var -- e.g. an unset
    # docker-compose interpolation -- falls back to the default instead of "".
    # OSM_EXTRACT_URL (singular) kept as an alias from before multi-extract support.
    urls_raw = (
        os.environ.get("OSM_EXTRACT_URLS")
        or os.environ.get("OSM_EXTRACT_URL")
        or ",".join(DEFAULT_EXTRACT_URLS)
    )
    extract_urls = [u.strip() for u in urls_raw.split(",") if u.strip()]
    bbox = os.environ.get("OSM_BBOX") or DEFAULT_BBOX
    # "/data" is only meaningful inside the container (docker-compose.yml sets it
    # explicitly there); outside Docker this defaults to ./data so a bare local
    # invocation doesn't try to write to the filesystem root.
    data_dir = Path(os.environ.get("OSM_DATA_DIR") or "data")
    db_path = Path(os.environ.get("OSM_DB_PATH", str(data_dir / "trails.sqlite")))
    data_dir.mkdir(parents=True, exist_ok=True)

    clipped_pbf = data_dir / "clipped.osm.pbf"
    filtered_pbf = data_dir / "trails.osm.pbf"
    geojsonseq_path = data_dir / "trails.geojsonseq"
    mbtiles_path = data_dir / "pyrenees.mbtiles"
    stamp_path = data_dir / "etl-config.json"

    config = {"bbox": bbox, "extract_urls": extract_urls}
    invalidate_stale_artifacts(
        stamp_path,
        config,
        [clipped_pbf, filtered_pbf, geojsonseq_path, db_path, mbtiles_path],
    )
    # Stamp is written BEFORE building, right after invalidation: artifacts
    # present from here on match this config, so an interrupted run resumes
    # (per-artifact idempotency) instead of being invalidated all over again.
    stamp_path.write_text(json.dumps(config, indent=2))

    # Each step is independently idempotent (see module docstring) -- notably
    # clipped_pbf is regenerated here even on a volume that already has
    # trails.sqlite from before tiles/routing existed, since routing/tiles both
    # need clipped_pbf and neither of those artifacts existing implies this one
    # does too.
    ensure_clipped_pbf(data_dir, clipped_pbf, extract_urls, bbox)
    ensure_trails_sqlite(clipped_pbf, filtered_pbf, geojsonseq_path, db_path)
    ensure_vector_tiles(clipped_pbf, mbtiles_path, bbox)


if __name__ == "__main__":
    main()
