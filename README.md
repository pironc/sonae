<p align="center">
  <img src="assets/logo.svg" alt="Sonae Logo" width="216">
</p>

<p align="center">
  <strong>A mountain route planner mapping trail geometries to high-resolution microclimates.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> •
  <a href="docs/README.es.md">Spanish</a> •
  <a href="docs/README.zh.md">简体中文</a> •
  <a href="docs/README.ru.md">Русский</a> •
  <a href="docs/README.fr.md">Français</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue?style=flat-square" alt="License"></a>
  <a href="https://github.com/pironc/sonae"><img src="https://img.shields.io/github/stars/pironc/sonae?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/pironc/sonae/issues"><img src="https://img.shields.io/github/issues/pironc/sonae?style=flat-square&color=orange" alt="Issues"></a>
</p>

# Sonae

**The live demo is closed.** You can still [run Sonae on your own computer](#local-development) with Docker.

A mountain route planner that maps geographic trail paths to altitude-adjusted weather metrics using LLM data structures. Sonae processes raw spatial networks and pairs them with high-resolution atmospheric grids to evaluate microclimates along a specific route timeline.

<p align="center">
  <img src="assets/sonae.jpg" alt="Sonae — mountain route planner" width="820">
  <br><sub>Map © MapTiler © OpenStreetMap contributors</sub>
</p>

## Features

* **Auto-Route Planning:** Snaps start/end waypoints (and optional via points) to routes shaped by three preferences — path directness, surface, and elevation — via a pluggable routing provider (Valhalla by default, openrouteservice as an alternative), with global coverage. Hiking-focused (the UI pins hiking; the API also accepts trail running). A Strava-style detail bar under the map shows distance, elevation gain/loss, and estimated moving time, in metric or imperial. The elevation profile distinguishes trail (dotted) vs road (solid) when surface attribution is available.
* **Floating Chat Assistant:** Sonae lives in a compact chat panel in the bottom-right of the map — open it from the launcher bubble or the "Ask Sonae" button. You can plan a trip from place names before drawing a path, or analyse a route already on the map. Replies stream in word by word with an animated "Thinking…" indicator; Enter sends, Shift+Enter adds a line, and failures show a plain-language error with a one-click Retry.
* **Conversational Trip Planning:** Pick trip days on the calendar strip, describe access (car / taxi), overnight style, and timing. For car trips, Sonae can show coloured drive-in approaches to mountain parkings for you to pick. For taxi / flexible ends, it discovers trail access from OpenStreetMap (trailheads, parkings, huts, and mapped `route=hiking` corridors) — not a hard-coded trail list — then proposes and measures a trail-first itinerary. When you mention camping on an existing route, Sonae drops suggested campsite markers (with ETAs) and flies the map to them.
* **Spatio-Temporal Forecasting:** Evaluates weather metrics — including a wind-chill "feels like" temperature — dynamically along a moving timeline, anchored to your actual planned trip dates rather than assuming the hike starts the moment you ask.
* **Altitude-Adjusted Core Metrics:** Calculates local temperature shifts by applying atmospheric lapse rates directly to the route's exact elevation nodes.
* **Atmospheric Layer Parsing:** Extracts low-level and mid-level cloud fractions to predict cloud inversion levels, trail fog, and visibility windows.
* **Geometric Downsampling:** Implements path compression to optimize spatial coordinate payloads and minimize third-party API rate limits.
* **Structured Payload Enforcement:** Every chat turn is schema-bound (`ChatTurn`): a conversational narrative plus optional route title, hazard assessment, proposed waypoints, and campsite suggestions the model fills as the conversation warrants.
* **My Routes, Sharing & GPX Export:** Save a planned route from the map editor — you land on the **view** page at `/route/{hash}` (stats, map, elevation, share). **Edit** opens `/route/{hash}/edit`. Browse everything from **My Routes** at `/routes`. Export as **GPX** for offline navigation in Gaia GPS, OsmAnd, Garmin, or Komoot. Each route has a shareable link with three visibility levels — private, shared with specific people by email, or public — and public links also open a lighter read-only view at `/r/{hash}` with no sign-in required.
* **Accounts:** Email/password sign-in (optional Google) with a Profile tab for identity and Settings for **units** (metric/imperial), password, and Google link/unlink. Units apply everywhere once set. Linking Google adopts Google's verified email as the account address; email change (verification link) is only allowed when Google is not linked. Auth and account dialogs share one validation pattern: red field borders + an error banner that morphs in above the fields (no overlay blink, password kept on failure). The product uses a top Map / Routes / Profile nav; the map stays live when you switch tabs.

## System Architecture

The application isolates data processing into distinct, decoupled stages:

```mermaid
flowchart TD
    %% Basemap & routing inputs
    MapTiler[MapTiler Outdoor v2] --> Map[Frontend MapLibre Map]
    Waypoints[Map Waypoints] -->|POST /api/route/plan| Router[Routing Provider: Valhalla / ORS]
    Router --> Route[Snapped Route Path]

    %% Analysis pipeline
    Route -->|Douglas-Peucker| Matrix[Spatio-Temporal Matrix]
    Meteo[Open-Meteo API] --> Matrix
    Matrix --> Context[Structured JSON Context]
    Context -->|LLM Inference| Render[Frontend UI Render]
```

### 1. Global Routing & Basemap
Both the map basemap and the routing engine are hosted, third-party services — there is
no local OSM extract, routing-graph build, or tile server to run. The basemap comes from
[MapTiler Cloud](https://www.maptiler.com/) (Outdoor v2 style, configured in
`frontend/src/mapConfig.ts`); routing goes through a pluggable `RoutingProvider`
(`backend/app/routing/`) — by default [Valhalla](https://valhalla.github.io/valhalla/)
via FOSSGIS's free public instance (no signup, generous fair-use rate limit), with
[openrouteservice](https://openrouteservice.org/) available as an alternative. Both give
full planet coverage without running your own multi-hundred-GB routing graph.

### 2. Spatio-Temporal Vectorization
When a path is generated on the interface, the backend calculates estimated travel times across the elevation profile. The raw coordinate array is downsampled to compress thousands of coordinates into a highly efficient sequence of critical topographic checkpoints.

### 3. Meteorological Aggregation
The backend queries localized atmospheric data for each checkpoint using its precise elevation value. This step isolates:
* Ground-level temperature adjusted to the specific terrain height.
* Low-level cloud cover (0 to 3,000 meters) to identify valley fog and ridge-line whiteouts.
* Wind gusts at 10 meters to evaluate exposed ridge safety.

---

## Data Structures

### Route Plan Response (`POST /api/route/plan`)
Auto-routing returns a GeoJSON line for the map plus a `[lat, lon]` path ready for analysis:

```json
{
  "geometry": { "type": "Feature", "geometry": { "type": "LineString", "coordinates": [[-0.11, 42.69], [0.12, 42.82]] } },
  "path": [[42.69, -0.11], [42.82, 0.12]],
  "distance_km": 14.2,
  "duration_hours": 3.5,
  "elevation_gain_m": 743.0,
  "elevation_loss_m": 733.0,
  "waypoints": [[42.69, -0.11], [42.82, 0.12]],
  "waypoint_path_indices": [0, 155]
}
```

Elevation gain/loss are best-effort (a single batched Open-Meteo elevation sampling of
the route) and come back `null` if that lookup fails — routing itself never depends on
them. `waypoints`/`waypoint_path_indices` are the inputs snapped onto the returned path
plus their segment indices, which the frontend uses for marker placement and for
recompute-free undo of trailing waypoints. See `HANDOFF.MD` for the full contract.

### Input Payload to Inference Model
The pipeline structures the raw spatial and meteorological data into a uniform temporal matrix before passing it to the evaluation layer:

```json
{
  "route_metadata": {
    "total_distance_km": 14.2,
    "elevation_gain_m": 1150,
    "elevation_loss_m": 420
  },
  "timeline_checkpoints": [
    {
      "elapsed_hours": 0.0,
      "coordinate": [42.3812, 2.1145],
      "elevation_m": 1200,
      "metrics": {
        "temperature_c": 14.5,
        "feels_like_c": 14.5,
        "wind_speed_kmh": 12,
        "low_cloud_fraction_pct": 10,
        "precipitation_probability_pct": 5
      }
    },
    {
      "elapsed_hours": 3.5,
      "coordinate": [42.3956, 2.1312],
      "elevation_m": 2850,
      "metrics": {
        "temperature_c": 2.1,
        "feels_like_c": -4.8,
        "wind_speed_kmh": 45,
        "low_cloud_fraction_pct": 95,
        "precipitation_probability_pct": 40
      }
    }
  ]
}
```

### Expected Structured Output
The model is constrained to return a predictable JSON schema that the frontend application can parse natively without specialized string manipulation:

```json
{
  "safety_status": "WARNING",
  "hazard_zones": [
    {
      "checkpoint_index": 1,
      "risk_factor": "SEVERE_WHITEOUT",
      "description": "Trail segment intersects directly with a dense low cloud deck at 2,850m. High risk of immediate spatial disorientation."
    }
  ],
  "thermal_assessment": {
    "peak_chill_c": -4.5,
    "exposure_risk": "MODERATE"
  }
}
```

# Getting Started

Full deployment guide (Vercel, Fly.io, Supabase, pricing, custom domains): **[DEPLOY.md](DEPLOY.md)**.

## Production

The live demo is closed and its server is off. It ran on three managed platforms: **Vercel** (frontend), **Fly.io** (backend), and **Supabase** (Postgres).

- **Vercel** — Auto-deploys on Git push. With the demo open, `frontend/vercel.json` also rewrites `/api/*` → Fly.io backend. Env vars: `VITE_MAPTILER_API_KEY` (MapTiler basemap key).
- **Fly.io** — `fly.toml` + `backend/Dockerfile`. 256 MB VM, Tokyo region, deployed by hand from GitHub Actions (the Deploy workflow). All runtime config is set via `fly secrets`. Migrations run automatically on container start.
- **Supabase** — Managed Postgres. Backend connects via `DATABASE_URL` (set as a Fly.io secret). Automatic daily backups.

See `.env.example` for the full environment variable list. The landing page is still at **[sonae.io](https://sonae.io)**.

## Local development

Run the full stack locally with Docker Compose — no Vercel/Fly.io account needed:

**Prerequisites:** [Docker](https://docs.docker.com/get-docker/) with Compose v2.

```bash
git clone https://github.com/pironc/sonae.git
cd sonae

# Hot-reload dev mode (preferred for daily work):
./dev.sh

# Production-style static build (without the HTTPS proxy, which needs certificates):
docker compose up --build frontend
```

The first `./dev.sh` run copies `.env.example` → `.env` and stops. Add your [MapTiler API key](https://cloud.maptiler.com/account/keys/) (free) and, for the chat, a [Gemini API key](https://aistudio.google.com/apikey) (`GEMINI_API_KEY`, free tier), then run again.

Open [http://localhost:8080](http://localhost:8080) once it's up. For Google OAuth in dev, register `http://localhost:8080/api/auth/google/callback` in Google Cloud Console — the backend auto-derives the redirect URI from your request origin.

Use `./dev.sh` for hot reload — it bind-mounts source and runs uvicorn `--reload` + Vite.

### Environment variables

See `.env.example` for the full list. The essentials:

| Variable | Purpose |
| --- | --- |
| `MAPTILER_API_KEY` | MapTiler basemap (required). Baked into the frontend at build time. |
| `LLM_PROVIDER` | `gemini` (default), `anthropic`, `openai`, or `ollama`. |
| `GEMINI_API_KEY` | Google AI Studio key (free tier). Only when `LLM_PROVIDER=gemini`. |
| `ROUTING_PROVIDER` | `valhalla` (default, free public instance) or `ors`. |
| `GOOGLE_CLIENT_ID` / `SECRET` / `REDIRECT_URI` | Optional Sign in with Google. In production set `GOOGLE_REDIRECT_URI=https://app.sonae.io/api/auth/google/callback` on Fly.io. In local dev the backend derives it automatically. |
| `DATABASE_URL` | Postgres connection string. Set on Fly.io via `fly secrets` (points to Supabase). |
| `COOKIE_DOMAIN` / `COOKIE_SECURE` | Session cookie scope. Production: `.sonae.io` / `true`. |

### Troubleshooting

**Route planning fails with 429 (using ORS)**

You've hit the free tier's rate limit. Switch `ROUTING_PROVIDER` back to `valhalla` (the default) or upgrade your ORS plan.

**Map shows blank tiles**

Set `MAPTILER_API_KEY` in `.env` (local) or `VITE_MAPTILER_API_KEY` on Vercel, then rebuild the frontend.

**Google OAuth fails locally**

Make sure `http://localhost:8080/api/auth/google/callback` is registered in Google Cloud Console → Credentials → Authorized redirect URIs. No `.env` change needed — the backend auto-detects localhost.

## Manual / local development setup

Running the pieces natively (without Docker) is also supported, e.g. for iterating
on backend or frontend code with hot reload.

### Prerequisites
- **macOS or Linux environment** (Optimized for Apple Silicon)
- **Python 3.11+** for the backend, **Node.js v20+** for the frontend
- **[Ollama](https://ollama.com)** installed locally (or an Anthropic / OpenAI / Gemini API key)
- **Postgres** (with PostGIS) if you are not using the Compose `db` service — required for accounts/sessions

### Clone the repository:

```Bash
git clone https://github.com/pironc/sonae.git
cd sonae
```

### Backend:

```Bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example .env  # settings load ./.env relative to backend/, so copy it here
# Running Ollama natively (no Docker)? The default OLLAMA_BASE_URL points at the
# Docker `ollama` service hostname, which won't resolve here — set it to localhost:
echo "OLLAMA_BASE_URL=http://localhost:11434" >> .env
uvicorn app.main:app --reload
```

### Frontend:

```Bash
cd frontend
npm install
echo "VITE_MAPTILER_API_KEY=your-key" > .env.local  # gitignored; read by Vite
npm run dev
```

Map tiles are served by [MapTiler](https://www.maptiler.com/) (Outdoor v2 style).
Get a free API key at https://cloud.maptiler.com/account/keys/. (The Docker build
takes the same key from the root `.env` as `MAPTILER_API_KEY` instead; the Vite dev
server only reads `frontend/.env.local` or an inline env var.)

Routing defaults to [Valhalla](https://valhalla.github.io/valhalla/)'s free public
instance — no signup, no key needed. Set `ROUTING_PROVIDER=ors` plus `ORS_API_KEY`
(free signup at https://openrouteservice.org/dev/#/signup) to use openrouteservice
instead. No local routing data or graph build needed either way.

## Frontend design (for contributors)

Visual language and **buttons / morphs / form errors / modals** are documented for
agents and humans in
[`.claude/skills/sonae-design/SKILL.md`](.claude/skills/sonae-design/SKILL.md)
(tokens, button hierarchy, how each morph appears, `AuthField` /
`FormErrorBanner` / `WipeCopy`, confirm overlays). That folder is the home for
the design system — keep it under `.claude/skills/` so tooling can load it as a
skill; don't duplicate a second design root at the repo top level. Engineering
context for the same UI lives in `CLAUDE.md`.

## License

Sonae is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE).
You may use, modify, and deploy it for personal and other noncommercial purposes.
Commercial use — including selling the software or offering it as a paid product
or service — is not permitted under this license.

The fonts, the map pictures and one design note come from other people and keep
their own licences: see [THIRD-PARTY.md](THIRD-PARTY.md).
