# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

Talos maps a hiker's drawn route + timeline to altitude-adjusted weather data and an
LLM-generated hazard assessment. The full product spec — data contracts, the
Douglas-Peucker/lapse-rate math, OSM tag-filtering rules — lives in `HANDOFF.MD`.
User-facing setup and deployment instructions live in `README.md`. Read those for the
"what"; this file is for the "how to work in the code".

## Commands

### One-click / full stack (Docker)
- `./deploy.sh` — first run only creates `.env` from `.env.example` and stops; run it
  again (or `docker compose up --build` directly) to actually start the stack
- `docker compose logs -f backend` (or `frontend`/`ollama`) — tail one service's logs
- `docker compose down -v` — tear down and wipe the `osm_data`/`ollama_models` volumes,
  forcing the OSM extract and local model to re-download on the next `up`

### Backend (Python/FastAPI) — from `backend/`
```
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload   # dev server on :8000
```
No test suite or linter is configured yet.

### Frontend (React/TS/Vite) — from `frontend/`
```
npm install
npm run dev      # dev server on :5173, proxies /api to localhost:8000 (vite.config.ts)
npm run build    # tsc -b && vite build -- this is the only type-check step
```
No test suite or separate lint script is configured yet.

### OSM trail data
`python3 scripts/fetch_osm_extract.py` — downloads the Geofabrik extracts covering the
France-Spain border ±100 km (several French/Spanish regions + Andorra), clips each to
`OSM_BBOX`, merges them, then derives three artifacts: `trails.sqlite` (osmium
tag-filter → SQLite), `pyrenees.mbtiles` (Tilemaker vector tiles for the MapLibre
basemap), and `clipped.osm.pbf` (kept — it is openrouteservice's routing-graph input).
Each artifact is independently idempotent (delete one to rebuild just it); an
`etl-config.json` stamp invalidates all of them when `OSM_BBOX`/`OSM_EXTRACT_URLS`
change — but openrouteservice's graph volume is NOT auto-invalidated, so a region
change needs `docker compose down -v`. Defaults to `./data` when run locally; the
Dockerized `etl` service overrides `OSM_DATA_DIR=/data` (container-internal, unrelated
to the host filesystem).

## Architecture

Talos is a three-stage pipeline, tied together by the single HTTP endpoint
`POST /api/route/analyze` (`backend/app/routers/routes.py`):

1. **`vectorization.downsample_to_checkpoints`** (`backend/app/services/vectorization.py`)
   — Douglas-Peucker-simplifies the raw drawn path to 10-15 points.
2. **`meteorology.fetch_elevations`** + **`vectorization.build_path_checkpoints`**
   (`backend/app/services/`) — batch Open-Meteo elevation lookup, then combines
   points/elevations into a timeline using Tobler's hiking function for travel time.
3. **`meteorology.fetch_checkpoint_metrics`** — one Open-Meteo forecast call per
   checkpoint (concurrent via `asyncio.gather`), with an explicit lapse-rate correction.
4. The result is assembled into a `RouteContext` (`backend/app/models/schemas.py`) and
   handed to whichever `InferenceProvider` is configured, with 3 retries on failure.

### Inference provider abstraction (`backend/app/inference/`)

`InferenceProvider` (`base.py`) is a single interface: `async def analyze(context) ->
SafetyAssessment`. Three implementations exist — Ollama (default), Anthropic, OpenAI —
selected at request time by `factory.get_inference_provider()` based on
`Settings.llm_provider` (`backend/app/config.py`, env var `LLM_PROVIDER`). All three
enforce the *same* schema: `SafetyAssessment.model_json_schema()` is passed as Ollama's
`format`, and the `SafetyAssessment` class itself is passed as `output_format` to
Anthropic's/OpenAI's `.parse()` calls — the Pydantic model in `models/schemas.py` is the
single source of truth for both the LLM's structured output and the FastAPI response
model. Adding a 4th provider means implementing `InferenceProvider` and adding one
branch to `factory.py`; nothing else changes.

Ollama is the default specifically so that switching between "local model on this
machine," "same machine via a native Ollama install," and "a bigger model on another
box on the LAN" is just an `OLLAMA_BASE_URL` change, not a code change.

### Docker Compose startup order (`docker-compose.yml`)

`ollama` (healthcheck: `ollama list`) → `ollama-init` (one-shot `ollama pull`, waits for
`ollama` healthy) → `etl` (one-shot OSM fetch/filter/load) → `backend` (waits for `etl`
and `ollama-init` to *complete*, not just start) → `frontend` (nginx, proxies `/api/*` to
`backend`). The `etl` and `backend` services both build from `backend/Dockerfile` (`etl`
just overrides the entrypoint) — that image has `osmium-tool` installed specifically for
the ETL script.

### Known non-obvious constraints

- `meteorology.py` deliberately does **not** pass `elevation=` to Open-Meteo's forecast
  endpoint. It fetches the model's native grid temperature/elevation and applies the
  lapse-rate formula itself — passing `elevation=` would make Open-Meteo downscale
  temperature internally too, double-adjusting it.
- SQLite's built-in `RTREE` virtual table stands in for the SpatiaLite extension (see
  `HANDOFF.MD` §2) to avoid bundling libspatialite/GEOS/PROJ across container
  architectures. Trail data is a plain SQLite file, not a full spatial DB.
- `anthropic` is pinned `>=0.116.0` in `requirements.txt` — older versions (e.g. 0.42.0)
  don't have `messages.parse()`/`output_format`, which `anthropic_provider.py` needs.
- Coordinate order differs by layer: Mapbox GL gives `[lng, lat]`; every backend schema
  and the frontend↔backend API contract uses `[lat, lon]` (matching `HANDOFF.MD`'s
  documented JSON shape). The conversion happens once, in `frontend/src/App.tsx`'s
  `handleAnalyze`.
- `VITE_MAPBOX_TOKEN` is baked in at Docker **build** time via a build arg
  (`frontend/Dockerfile`, `docker-compose.yml`'s `frontend.build.args`) — changing
  `MAPBOX_ACCESS_TOKEN` in `.env` requires `docker compose up --build`, not just a
  container restart.

## Reference docs

- `README.md` — features, one-click deploy and manual dev-setup instructions
- `HANDOFF.MD` — architecture spec: `RouteContext`/`SafetyAssessment` JSON contracts,
  the Douglas-Peucker/lapse-rate formulas, OSM tag-filtering rules
- `.env.example` — every configuration knob (`LLM_PROVIDER`, `OSM_BBOX`, etc.), commented
