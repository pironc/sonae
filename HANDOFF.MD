# Project Architecture Specification: Talos

This document serves as the complete technical handoff specification for the implementation of Project Talos. It contains the system architecture, data constraints, mathematical formulas, and pipeline workflows required to construct the initial engineering scaffolding.

---

## 1. Project Overview

Talos is a specialized mountain routing engine and spatio-temporal microclimate analyzer optimized for local execution on Apple Silicon (macOS, M3, 24GB RAM).

Instead of relying on regional city-level weather reports, which average atmospheric data across broad horizontal grids and flat altitudes, Talos maps a hiker's moving timeline to exact geographic coordinates and elevation coordinates ($X, Y, Z$). The system downsamples spatial arrays, fetches altitude-adjusted atmospheric metrics, and passes structured contexts to a Large Language Model (LLM) to perform deterministic safety dispatching and risk evaluations.

---

## 2. Technical Stack

* **Runtime Environment:** Python 3.11+ (FastAPI; Docker uses `python:3.11-slim`).
* **Routing Engine:** Pluggable `RoutingProvider` (`backend/app/routing/`) — [Valhalla](https://valhalla.github.io/valhalla/) by default via FOSSGIS's free public instance (foot/bicycle costing with sac_scale-based hiking-difficulty awareness, no signup, a fair-use rate limit far more generous than commercial free tiers), with [openrouteservice](https://openrouteservice.org/) available as an alternative. Both are global coverage, no local OSM data or routing-graph build. Self-hosting the equivalent for the whole planet needs a 64-128GB+ RAM server just for the one-time graph build, which is why this project uses hosted routing instead.
* **Mapping Interface:** React, TypeScript, and MapLibre GL JS with a [MapTiler Cloud Outdoor v2](https://www.maptiler.com/) basemap (`frontend/src/mapConfig.ts`). No self-hosted vector tiles, Martin, or local terrain-tile pipeline.
* **Primary Data Sources:** The configured routing provider (built from OpenStreetMap data on their end), Open-Meteo for elevation/weather, MapTiler Cloud for map rendering, plus Overpass + Nominatim for chat-time OSM access discovery and place geocoding (no curated trail gazetteer).
* **Inference Layer:** Provider-agnostic. A local model served via [Ollama](https://ollama.com) is the default (runs on the same machine, or on a separate box on the local network by pointing `OLLAMA_BASE_URL` at it). Anthropic Claude, OpenAI, and Gemini are supported as drop-in alternatives behind the same interface, selected via `LLM_PROVIDER`.
* **Auth:** Session-cookie accounts (Postgres) under `/api/auth` — email/password register & login, optional Google OAuth link/unlink, password set/change. Landing host vs `app.*` product host (`frontend/src/hosts.ts`); product chrome is `AppShell` (persistent Map / Profile tabs; map pane stays mounted across switches).

---

## 3. Data Pipeline Architecture

The application isolates execution into three independent, decoupled processing pipelines. Routing and the map basemap are both hosted third-party services — there is no local OSM data pipeline.

```text
+---------------------------------------------------------------------------------+
| 1. ROUTE PLANNING (optional)                                                    |
| Map Waypoints + Sport/Routing Preferences -> POST /api/route/plan               |
| -> Routing Provider -> Snapped Route Path                                       |
+---------------------------------------------------------------------------------+
                                       |
                                       v
+---------------------------------------------------------------------------------+
| 2. SPATIO-TEMPORAL VECTORIZATION ENGINE                                         |
| Route Path [lat, lon] -> Douglas-Peucker Downsampler -> Checkpoint Timeline      |
+---------------------------------------------------------------------------------+
                                       |
                                       v
+---------------------------------------------------------------------------------+
| 3. METEOROLOGICAL INTEGRATION & CONVERSATIONAL INFERENCE                        |
| Checkpoint List + Planned Start + Chat Messages -> Open-Meteo API -> LLM        |
+---------------------------------------------------------------------------------+

```

### Phase 1: Route Planning

When the user places waypoints on the map, the frontend calls `POST /api/route/plan` with a sport type (`hiking` or `trail_running` — both foot-based; there is no cycling support) and three routing preferences: path (`most_direct`/`most_popular`), surface (`any`/`dirt`/`paved`), and elevation (`any`/`maximize`/`minimize`). These replace what used to be a single "terrain difficulty" selector. The backend proxies to whichever routing provider is configured (Valhalla by default) and returns:

* A GeoJSON `LineString` feature for map rendering.
* A `[lat, lon]` path array ready to pass unchanged to `/api/route/chat`.

Note that Valhalla can't literally guarantee "most popular" / trail preference (no
crowd-sourced usage data exists in OSM/Valhalla; `highway=path` isn't preferentially
weighted either), pedestrian surface preference (no such costing option for foot
profiles), or true min/max elevation optimization (`use_hills` only biases hilliness
aversion) — these are best-effort proxies. Both path preferences use Valhalla's
*distance* mode: its time/cost mode penalizes `sac_scale` trails so heavily that
valley roads beat mountain trails. `most_popular` raises the hiking-difficulty ceiling and
track willingness instead. See `backend/app/routing/valhalla_provider.py` for the
exact mapping.

### Phase 1b: Chat-proposed routes (no path on the map yet)

`POST /api/route/chat` with an empty / short path runs **planning dialogue**. Intake
collects constraints; when ready, the model emits `proposed_waypoints` (names only).
The backend discovers OSM access geometrically (`backend/app/services/access.py`) —
never a hard-coded trail gazetteer:

| Access | Discovery | Ctx keys |
|--------|-----------|----------|
| Car | Named parkings + drive time from town; coloured approach picker | `trailheads=` |
| Taxi / flexible end | Trailheads, parkings, huts, `route=hiking` relation corridors (full member-way geometry) → geometry-first `RouteCandidate`s | `candidates=` (primary), `dropoffs=`, `hiking_routes=`, `route_pairs=` (legacy fallback) |

Measured drafts are critiqued for distance/gain budgets and **trail vs road share**
(Valhalla `trace_attributes`). Low trail share or absurd length → quiet revise or
soft-fail. See `CLAUDE.md` (“Chat planning from place names”) for the working notes.

### Phase 2: Spatio-Temporal Vectorization Engine

When the frontend registers a route path (from auto-routing or manual drawing), the backend translates the static coordinates into a moving timeline matrix.

* **Velocity Function:** The backend computes travel times along the elevation profile using distance and vertical accumulation (Tobler's hiking function).
* **Downsampling Pipeline:** Raw paths often contain thousands of coordinates, which triggers rate limiting when queried against external APIs. The backend must implement a path compression routine to select 10 to 15 critical topographic checkpoints while preserving elevation accuracy.

### Phase 3: Meteorological Integration & Conversational Inference

The application maps the downsampled checkpoints to high-resolution weather models, then hands the result to a chat-style inference layer rather than a single fire-and-forget report.

* **Elevation Mapping:** For every checkpoint coordinate, the backend fetches elevation from Open-Meteo's elevation API and applies an explicit lapse-rate correction to forecast temperature. It deliberately does **not** pass `elevation=` to the forecast endpoint — doing so would make Open-Meteo downscale temperature internally and double-adjust.
* **Planned-Start Anchoring:** If the hiker gives a `planned_start` (an actual future date/time, not just "now"), every checkpoint's weather lookup is anchored to that real calendar moment via an hours-offset into Open-Meteo's hourly forecast array (capped at its 16-day free-tier horizon), instead of assuming the hike starts the instant the request is made.
* **Inversion Layer Analysis:** The code isolates the `cloud_cover_low` metric (tracking clouds from sea level up to 3,000 meters) and evaluates it against the checkpoint's height node to calculate fog exposure.
* **Context Serialization:** The compiled matrix is converted into a strict JSON context payload.
* **Conversational Turn-Taking:** Every message is answered by the single `InferenceProvider.respond()` call with the same schema-constrained `ChatTurn` shape (a conversational `narrative` plus optional `route_title`, `assessment`, and `campsites`). The model decides from the message history what to fill: the first turn gets the route title and structured hazard assessment; overnight turns get campsite suggestions; ordinary follow-ups (gear suitability, alternate days, timing) just get a narrative — all grounded in the same route/weather context.

---

## 4. Core Algorithms & Mathematical Logic

### Path Compression (Douglas-Peucker Algorithm)

The coordinate array is recursively simplified by calculating the perpendicular distance of intermediate points from a baseline vector. Intermediate points that fall below a specified distance threshold ($\epsilon$) are discarded, retaining only the dominant vector vertices along the mountain profile.

### Atmospheric Thermodynamic Adjustments

High-altitude temperature degradation is estimated by calculating localized atmospheric lapse rates. When parsing meteorological models, the target node temperature is calculated using the following thermodynamic baseline:

$$T_{\text{target}} = T_{\text{base}} - \left( \frac{6.5}{1000} \right) \cdot (H_{\text{target}} - H_{\text{base}})$$

Where $T$ is the temperature in degrees Celsius and $H$ is the absolute height elevation in meters.

---

## 5. Strict Data Structures

### Route Plan Request (`POST /api/route/plan`)

```json
{
  "waypoints": [
    { "lat": 42.69, "lon": -0.11 },
    { "lat": 42.82, "lon": 0.12 }
  ],
  "sport": "hiking",
  "path_preference": "most_popular",
  "surface_preference": "any",
  "elevation_preference": "any"
}
```

`sport` is one of `hiking`, `trail_running` (the current UI has no activity picker
and always sends `hiking`; `trail_running` remains valid at the API level).
`path_preference` is one of `most_direct`, `most_popular`.
`surface_preference` is one of `any`, `dirt`, `paved`.
`elevation_preference` is one of `any`, `maximize`, `minimize`.

### Route Plan Response

```json
{
  "geometry": {
    "type": "Feature",
    "geometry": { "type": "LineString", "coordinates": [[-0.11, 42.69], [0.12, 42.82]] },
    "properties": {}
  },
  "path": [[42.69, -0.11], [42.82, 0.12]],
  "distance_km": 14.2,
  "duration_hours": 3.5,
  "elevation_gain_m": 743.0,
  "elevation_loss_m": 733.0,
  "waypoints": [[42.69, -0.11], [42.82, 0.12]],
  "waypoint_path_indices": [0, 155],
  "elevation_profile": [
    { "distance_km": 0.0, "elevation_m": 1120.0, "surface": "trail" },
    { "distance_km": 14.2, "elevation_m": 1130.0, "surface": "road" }
  ]
}
```

`geometry` uses GeoJSON `[lon, lat]` coordinates; `path` uses the app's `[lat, lon]`
convention for `/api/route/chat`. `elevation_gain_m`/`elevation_loss_m` are a
best-effort Open-Meteo elevation sampling of the route (≤100 evenly-spaced points, one
batched call) and come back `null` if that lookup fails — elevation never fails the
routing itself. `elevation_profile` is the per-sample distance/elevation series (with
trail/road `surface` attribution from Valhalla edge data) that backs the frontend
terrain profile. `waypoints` are the input waypoints snapped onto the returned path
(for marker placement), and `waypoint_path_indices` give each snapped waypoint's
segment index into `path` so the client can truncate the route locally when trailing
waypoints are removed (undo) without a recompute.

### Route Chat Request (`POST /api/route/chat`)

```json
{
  "path": [[42.69, -0.11], [42.82, 0.12]],
  "sport": "hiking",
  "planned_start": "2026-07-18T08:00:00Z",
  "planned_end": "2026-07-19T08:00:00Z",
  "messages": [
    { "role": "user", "content": "Leaving Saturday morning, staying overnight at a refuge. Any concerns?" }
  ]
}
```

Minimum two `[lat, lon]` pairs in `path`. `planned_start` is optional (an ISO 8601
datetime; if omitted, weather is fetched as if the hike starts right now) and, if
given, must be in the future and no more than 16 days out (Open-Meteo's free-tier
forecast horizon). `planned_end` is the optional last day of a multi-day trip (from the
frontend date-range picker). `messages` needs at least one entry — a single `user`
message opens the analysis; more messages (including the assistant's own prior replies)
continue the conversation. Every turn is answered with the same structured shape.

### Route Chat Response

```json
{
  "message": { "role": "assistant", "content": "..." },
  "route_title": "Planoles -> Puigmal -> Vall de Nuria -> Ribes de Freser",
  "assessment": {
    "safety_status": "CLEAR",
    "hazard_zones": [],
    "thermal_assessment": { "peak_chill_c": 2.1, "exposure_risk": "MODERATE" }
  },
  "campsites": [
    {
      "lat": 42.30, "lon": 2.16,
      "label": "Collet de les Barraques",
      "reason": "Sheltered grassy col that breaks up the climb before the exposed ridge.",
      "arrival_hours": 3.2,
      "arrival_iso": "2026-07-18T11:12:00Z"
    }
  ],
  "suggested_waypoints": [[42.32, 2.10], [42.40, 2.16]],
  "approach_options": []
}
```

`suggested_waypoints` are place-name/candidate-derived `[lat, lon]` vias returned by a
chat-planning turn so the frontend can redraw a real route via `/route/plan` (they
become a fresh undo baseline); `approach_options` are the coloured car town→parking
approaches offered before a loop is proposed. Both are absent/empty on a plain
route-analysis turn.

`message.content` is the assistant's narrative (the main chat bubble). `route_title`
(the arrow-joined "title" bubble) and `assessment` are populated on the first turn and
`null` afterward. `campsites` appear on any turn the model recommends an overnight camp:
the model returns a `checkpoint_index` into the timeline (never raw coordinates — LLMs
get those wrong), which the backend clamps and resolves to the real on-route `lat`/`lon`
plus `arrival_hours` (continuous-pace ETA) and `arrival_iso` (wall-clock when
`planned_start` was given).

### Input Context Schema to LLM

The backend wraps all spatial, temporal, and atmospheric vectors into a rigid,
non-nested matrix block, plus the optional planned start time, to populate the
internal `RouteContext` shape (built in `routes.py`). For the LLM this is
serialized by `compact_route_context()` into a dense pipe table, not this JSON —
see `backend/app/inference/base.py`. The logical fields are:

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
  ],
  "planned_start": "2026-07-18T08:00:00Z",
  "planned_end": "2026-07-19T08:00:00Z"
}

```

### JSON Schema Output Enforcement (`ChatTurn`, every turn)

The model is strictly bounded via Pydantic output schemas (`ChatTurn`) on **every** turn,
eliminating unvalidated regex/string-splitting. `narrative` is the only always-present
field; `route_title`, `assessment`, `proposed_waypoints`, `chosen_route_id`, and
`campsites` are optional and populated by the model as the conversation warrants (see
`backend/app/models/schemas.py`).
Campsites are emitted as `checkpoint_index` references — the backend resolves them to real
coordinates (`ResolvedCampsite`) before returning; the model never emits lat/lon.
Proposed waypoints are place names only; the backend geocodes and may snap to OSM access
points discovered for the trip. `chosen_route_id` is the alternative to name-proposal for
taxi/flexible-end planning: instead of inventing place names, the model **selects** one of
the geometry-first `RouteCandidate`s offered in the `candidates=` context, and the backend
resolves the pick straight to `suggested_waypoints` (no geocode round-trip).

```json
{
  "type": "object",
  "properties": {
    "narrative": {
      "type": "string",
      "description": "The assistant's conversational reply -- the main chat bubble."
    },
    "route_title": {
      "type": ["string", "null"],
      "description": "Arrow-joined route summary for the 'title' bubble (first turn)."
    },
    "proposed_waypoints": {
      "type": ["array", "null"],
      "items": { "type": "string" },
      "description": "Place names only (no coordinates) for a planning turn; backend geocodes + snaps to OSM access points."
    },
    "chosen_route_id": {
      "type": ["string", "null"],
      "description": "Id of a candidate from the `candidates=` context the model selected instead of naming waypoints (taxi/flexible-end planning)."
    },
    "campsites": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "checkpoint_index": { "type": "integer" },
          "label": { "type": "string" },
          "reason": { "type": "string" }
        },
        "required": ["checkpoint_index", "label", "reason"]
      }
    },
    "assessment": {
      "type": ["object", "null"],
      "properties": {
        "safety_status": { "type": "string", "enum": ["CLEAR", "WARNING", "CRITICAL"] },
        "hazard_zones": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "checkpoint_index": { "type": "integer" },
              "risk_factor": { "type": "string" },
              "description": { "type": "string" }
            },
            "required": ["checkpoint_index", "risk_factor", "description"]
          }
        },
        "thermal_assessment": {
          "type": "object",
          "properties": {
            "peak_chill_c": { "type": "number" },
            "exposure_risk": { "type": "string" }
          },
          "required": ["peak_chill_c", "exposure_risk"]
        }
      },
      "required": ["safety_status", "hazard_zones", "thermal_assessment"]
    }
  },
  "required": ["narrative"]
}

```

---

## 5b. Auth & product chrome

Accounts are **session cookies** (not JWTs), stored against Postgres users
(`backend/app/auth/`). Primary routes under `/api/auth`:

| Route | Role |
| --- | --- |
| `POST /register`, `POST /login`, `POST /logout`, `GET /me` | Session lifecycle |
| `POST /password` | Set (Google-only users) or change password |
| `POST /email` | Start email change — re-auths with current password, emails a signed expiring confirmation link to the *new* address (nothing mutated yet). Blocked when Google is linked. |
| `POST /email/verify` | Apply the email change from the signed token (no session — token carries `user_id`+`new_email`, works on any device) |
| `GET /google/login`, `/google/callback`, `/google/finish` | OAuth (optional; disabled if `GOOGLE_CLIENT_*` blank) |
| `POST /google/link/start` | Password step-up: re-verifies current password and mints a short-lived signed link-intent token *before* any OAuth window opens (frontend `PasswordConfirmDialog` → centered popup via `openCenteredPopup`) |
| `POST /google/unlink` | Disconnect Google — requires `has_password` **and** a correct current-password step-up |

Linking Google **adopts Google's verified email** as `User.email` (and syncs the
password identity's `provider_subject`). If another Talos user already owns that
address, the link fails with `email_taken`. Email *change* stays blocked while
Google is linked (UI: locked Edit + “managed by Google”).

`UserOut` includes `google_linked`, `has_password`, `google_oauth_enabled`, and
`is_admin` (true when the email is in `ADMIN_EMAILS`). Campsite-style
rule for OAuth: never trust client-invented identity; the server resolves Google subject
→ user row.

Frontend:

* Root domain → static `Landing`; `app.*` → `AuthProvider` + `RequireAuth` + `AppShell`.
* `AppNav`: Map (`/`), Routes, Profile (`/account`), and **Admin** (only when
  `user.is_admin`). Profile page splits **Profile**
  (identity) vs **Settings** (units, password + Google) via `?section=`; Sign out is
  danger-styled and confirm-gated (`ConfirmDialog`).
* Dual panes in `AppShell` crossfade Map↔Profile without remounting MapLibre.
* **UI design** (buttons, morphs, form/error banners, modal overlays): operative
  guide is `.claude/skills/talos-design/SKILL.md` — `AuthField` + `FormErrorBanner`
  above fields, `WipeCopy` for changing text, `EmailDialog` as the account-modal
  reference, static confirm backdrop (never `disabled={busy}` on it).

See `.env.example` for `COOKIE_*`, `SESSION_TTL_DAYS`, and `GOOGLE_*`. Local OAuth
prefers `app.talos.localhost` + `COOKIE_DOMAIN=.talos.localhost` (see `CLAUDE.md`).

---

## 5c. Admin wipe

Env `ADMIN_EMAILS` (comma-separated). Empty → no Admin tab / API. Matching users
get `is_admin` on `/me`. Router: `backend/app/routers/admin.py` (`/api/admin`).

| Endpoint | Notes |
|---|---|
| `GET /api/admin/stats` | Collection counts. Non-admin → **404**. |
| `POST /api/admin/wipe` | `{ password }`. Deletes all routes + every user except the caller. Password step-up required. |

UI: `/admin` (`AdminPage.tsx`), nav tab only when `user.is_admin`.

---

## 5d. Saved routes & sharing

A planned route can be saved to the user's account, revisited from **My Routes**,
exported as GPX, and shared. This wires the existing `routes` + `route_permissions`
tables (migration `0002`) to the UI; migration `0003` adds a `route_visibility` enum
column (`private`/`public`/`shared`, default `private`). The saved entity is a
**"Route"** — Talos has no GPS recording, so the `activities` table remains
schema-only. Router: `backend/app/routers/saved_routes.py`, mounted `/api/routes`
(session-cookie auth).

| Route | Role |
| --- | --- |
| `POST /api/routes` | Save the current route (title, description, visibility, favourite from Save dialog). Full render payload → `routes.meta`; scalars mirrored. Mints `public_hash`. Best-effort terrain thumb bake → `routes.thumbnail`. |
| `GET /api/routes` | List the caller's saved routes (summaries), favourites first then newest. Summaries include `description`, `is_favourite`, `duration_hours`, downsampled `path`, `has_thumbnail`. |
| `GET /api/routes/{hash}/thumbnail` | Baked card image. Same visibility gate as get; 404 when denied/missing. |
| `GET /api/routes/{hash}` | **Optional-auth, visibility-gated.** `private` → owner only; `public` → anyone (no session); `shared` → owner + `route_permissions` viewers. Denied → **404, never 403**. |
| `PATCH /api/routes/{hash}` | Owner-only. Update `title`, `description`, `visibility`, and/or `is_favourite` (no thumbnail rebake). |
| `POST /api/routes/{hash}/share` | Owner-only. Add a member **by email** (`user_not_found` / `cannot_share_with_self`). A `private` route auto-promotes to `shared`. |
| `DELETE /api/routes/{hash}/share?email=` | Owner-only. Remove a member. |
| `DELETE /api/routes/{hash}` | Owner-only. 204. |

Frontend URL model (Strava-style My Routes):
- **`/routes`** — My Routes grid (`MyRoutesPage.tsx`, `RouteCard`, `RouteThumb`); nav tab **Routes**; map sidebar links here via **View My Routes**. List loading uses a centered spinner (no card skeleton). Cards use baked thumbnails when `has_thumbnail`, else SVG path (no waypoint markers).
- **`/route/{hash}`** — **view** page (`RouteDetailPage.tsx`): breadcrumb, meta sidebar (stats, creator, Saved/Edit), read-only map + elevation. Saving from the editor opens this view. Detail includes `owner_display_name`. Fetch/map loading uses a **static sidebar skeleton + topo cover + centered spinner** until the route is loaded and MapLibre is idle (no artificial min delay).
- **`/route/{hash}/edit`** — map **editor** with that route loaded. Create New Route clears the editor and goes to `/`. Loading a saved route re-shows the topo cover until replan + idle.
- GPX export (`frontend/src/gpx.ts`, GPX 1.1 with interpolated per-point elevation); Share on the view overflow menu + card menus + editor bar; `ShareDialog.tsx`.
- Public read-only page **`/r/:hash`** (`PublicRoutePage.tsx`, registered in `main.tsx` outside `RequireAuth`) — simpler share landing; same topo-cover-until-idle pattern.
- Reusable `Dropdown`/`SegmentedControl`/`InfoTip` live in `frontend/src/controls.tsx`.

---

## 6. Development Directives for Initial Implementation

When constructing the repository layers:

1. **Route through a hosted API, not a local graph:** `backend/app/routing/` implements each provider (Valhalla by default, ORS as an alternative) behind a common `RoutingProvider` interface — there is no local OSM extract, trail SQLite index, or vector-tile build to maintain.
2. **Enforce Absolute State Isolation:** Keep the frontend rendering loops completely clean of data transformations. The UI should strictly consume the structured GeoJSON outputs generated by the server.
3. **Implement Fallback Loops:** Write standard JSON parsing retry logic on the server to catch open API network drops, ensuring that model parameters are preserved if a recovery re-call is triggered.
