# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

Talos maps a hiker's drawn or auto-routed path + timeline to altitude-adjusted weather data and an
LLM-generated hazard assessment. Chat can also **plan** a trip from place names (OSM access
discovery + propose/measure/revise) before any path is drawn. The full product spec — data
contracts, the Douglas-Peucker/lapse-rate math — lives in `HANDOFF.MD`.
User-facing setup and deployment instructions live in `README.md`. Read those for the
"what"; this file is for the "how to work in the code".

## Commands

### One-click / full stack (Docker)
- `./deploy.sh` — first run only creates `.env` from `.env.example` and stops; run it
  again (or `docker compose up --build` directly) to actually start the stack.
  Production-style: code is baked into images — rebuild to pick up edits.
- `./dev.sh` — same stack with bind-mounted source + uvicorn `--reload` / Vite HMR
  (`docker-compose.dev.yml`). Prefer this while iterating on backend/frontend.
- `docker compose logs -f backend` (or `frontend`/`ollama`) — tail one service's logs
- `docker compose --profile ollama up` — also start the bundled Ollama services
  (needed only when `LLM_PROVIDER=ollama`; or set `COMPOSE_PROFILES=ollama` in `.env`)
- `docker compose down -v` — tear down and wipe volumes (including `ollama_models`
  if that profile was used), forcing a local model re-download on the next
  ollama-profile `up`

### Backend (Python/FastAPI) — from `backend/`
```
python3.11 -m venv .venv && source .venv/bin/activate   # Python 3.11+ required
pip install -r requirements.txt
uvicorn app.main:app --reload   # dev server on :8000
```
**Python 3.11+ is required** (Docker uses `python:3.11-slim`). The code uses `X | None`
union syntax with `from __future__ import annotations` throughout, so it will not even
import on 3.9/3.10. No test suite or linter is configured yet.

### Frontend (React/TS/Vite) — from `frontend/`
```
npm install
npm run dev      # dev server on :5173, proxies /api to localhost:8000 (vite.config.ts)
npm run build    # tsc -b && vite build -- this is the only type-check step
```
No test suite or separate lint script is configured yet.

## Architecture

Talos has two primary backend endpoints (`backend/app/routers/routes.py`):

- **`POST /api/route/plan`** — snaps waypoints into a route via whichever
  `RoutingProvider` is configured (`backend/app/routing/`), shaped by two routing
  preferences (surface, elevation — see below; routing is always foot-based and
  trail-biased, so there is no sport or path selector); returns GeoJSON geometry, a
  `[lat, lon]` path ready for analysis, per-waypoint snapped positions + path indices
  (for marker placement and recompute-free undo), and best-effort
  `elevation_gain_m`/`elevation_loss_m` (a single batched Open-Meteo elevation sampling
  of ≤100 route points — one Open-Meteo call, capped at `ELEVATION_BATCH_SIZE` — fetched
  *outside* the routing try/except so its failure nulls the stats instead of failing the
  route). The plan also returns an `elevation_profile` (per-sample distance/elevation +
  trail/road `surface` attribution) that feeds the frontend terrain profile. Global
  coverage, no local routing graph either way.
- **`POST /api/route/chat`** — the weather/inference pipeline below, framed as a
  conversation rather than a one-shot report.

The chat pipeline:

1. **`vectorization.downsample_to_checkpoints`** (`backend/app/services/vectorization.py`)
   — Douglas-Peucker-simplifies the raw drawn path to 10-15 points.
2. **`meteorology.fetch_elevations`** + **`vectorization.build_path_checkpoints`**
   (`backend/app/services/`) — batch Open-Meteo elevation lookup, then combines
   points/elevations into a timeline using Tobler's hiking function for travel time,
   scaled for an overnight pack (~5–8 kg; tent / sleeping-bag class). Map
   `duration_hours` from `/route/plan` uses the same packed-Tobler model on the
   elevation profile (falls back to Valhalla/ORS pedestrian time × the same
   pack factor if elevation lookup fails).
3. **`meteorology.fetch_checkpoint_metrics`** — a *single* batched Open-Meteo forecast
   call for all checkpoints at once (comma-separated coords → per-location array, the
   same multi-location pattern `fetch_elevations` uses), with an explicit lapse-rate
   correction and an optional `start_offset_hours` so the forecast is anchored to a real
   planned start time instead of always assuming the hike begins right now (see below).
   It's deliberately one request, not one-per-checkpoint via `asyncio.gather`: firing
   10-15 concurrent requests reliably tripped Open-Meteo's free-tier rate limit (429).
4. The result is assembled into a `RouteContext` (`backend/app/models/schemas.py`) and
   handed to whichever `InferenceProvider` is configured, with up to 3 attempts on
   failure (`INFERENCE_RETRY_ATTEMPTS = 3` — i.e. 2 retries after the first try).
   *Every* turn calls the single `provider.respond(context, messages) -> ChatTurn`
   method (structured output, full message history). `ChatTurn` carries a
   conversational `narrative` plus optional `route_title` (an arrow-joined place-name
   summary for the "title" bubble), a `SafetyAssessment` (populated on the first turn),
   and `campsites`. The model returns campsites as **checkpoint indices, never raw
   coordinates** (LLMs get coordinates wrong); `routes.py` clamps each index into range
   and resolves it to the real on-route coordinate + ETA (`ResolvedCampsite`). Both
   `planned_start` and `planned_end` (the trip's day range from the frontend date
   picker) are threaded into the context; `feels_like_c` (NWS wind-chill) is computed in
   `meteorology.py` so the model cites a consistent perceived temperature.

### Chat planning from place names (empty `path`)

Chat can also **propose** a route before any path is on the map — triggered when
`RouteChatRequest.path` is empty (no route drawn yet). Intake gating in
`routes.py` (`_planning_intake`) collects duration, times, access, sleep style, and
loop vs one-way (taxi / flexible end → `return_shape=one_way_ok`). When intake is
ready and a base place is known, the model fills `proposed_waypoints` (place names
only); the backend geocodes them, previews via Valhalla, and may quietly revise.

**OSM access discovery — no curated place list** (`backend/app/services/access.py`):

- **Car** → `find_access_points`: named `amenity=parking`, ranked by elevation above
  the town then Valhalla *auto* drive time. Coloured town→parking approaches
  (`build_approach_options` / `ApproachOption`) are shown for the hiker to pick
  before a loop is proposed. Ctx key: `trailheads=`.
- **Taxi / flexible end** → `find_trail_dropoffs`: fetches OSM
  `relation[route=hiking]` corridors **with full member-way geometry** (two
  bounded Overpass queries — relation bodies, then a capped set of member-way
  geometries stitched into polylines; a one-shot `out geom;` 504s in dense
  massifs) plus named trailheads/parkings/huts. Ctx keys: `dropoffs=`,
  `hiking_routes=`, `route_pairs=` (legacy fallback) and, primarily,
  `candidates=`. (The old path∩road "junction" query was dropped: heaviest
  lookup, only anonymous low road-ends.)
- **Geometry-first candidates** (`backend/app/services/candidates.py`): the
  backend turns corridor geometry into concrete `RouteCandidate`s — sampled,
  elevation-profiled (Open-Meteo), windowed to the highest ~budget-length
  stretch, oriented so the taxi drop is the road-reachable end, and confirmed by
  a bounded Valhalla auto drive check (≤6 calls, real taxi minutes). The LLM
  **selects** one via `ChatTurn.chosen_route_id` (`format_candidates` →
  `candidates=` ctx) instead of inventing place names; `routes.py`
  (`_plan_from_candidates`) resolves the pick straight to `suggested_waypoints`
  (several vias along the real trail so the frontend's `/route/plan` redraw hugs
  it) — no geocoding round-trip. The name-proposal + geocode loop remains only as
  a fallback when no corridor candidate could be built.
- **Overpass reliability** (`_overpass`): hits the reference instance
  (`overpass-api.de`) first with mirror fail-over, serializes with light spacing
  + one slot-cooldown retry (the public instance has only 2 fair-use slots), and
  returns `None` (not `[]`) on failure so a transient throttle is never cached as
  "no data" for the 3 h TTL.
- Never hard-code massif-specific trail names OR region gazetteers in prompts or
  code — only OSM structure for the user's base region. `geocoding.py` scoring is
  purely structural (OSM feature kind + distance to the anchor), so the same
  logic resolves any base town worldwide. Guidepost destination-board "names" are
  filtered out.

**Propose → measure → revise** (up to `PLAN_REFINEMENT_ATTEMPTS`): geocode with
access-point matching first; reject collapsed / too-far pins; measure distance,
gain, and **trail vs road share** (`ValhallaProvider.surface_stats`); reject
stubs that are too short for multi-day, epics that are too long, or routes with
low trail share (`_road_hug_critique`, need ≳65% trail). Soft-fail with OSM
access names rather than dumping a 200 km draft. Accepted titles are rebuilt from
the pins that actually routed.

Geocoding (`geocoding.py`) is anchored to the base place with a local radius —
no unbounded Nominatim fallback when `near` is set.

### Routing provider abstraction (`backend/app/routing/`)

`RoutingProvider` (`base.py`) is a single interface: `async def plan(waypoints,
surface_preference, elevation_preference) -> RoutePlanResponse`. Two
implementations exist — Valhalla (default), ORS — selected by
`factory.get_routing_provider()` based on `Settings.routing_provider` (env var
`ROUTING_PROVIDER`).

Routing is always foot-based and trail-biased (the only mode the UI exposes — there
is no sport or path picker). Two preferences remain, deliberately honest about what
Valhalla can and can't actually do:
- Trail-biased routing always uses Valhalla's `shortest` (distance) costing with
  `max_hiking_difficulty=5`, `use_tracks=1`, and `use_hills=1` (when elevation is
  `any`). Time/cost mode is deliberately *not* used for hiking: it applies large
  `sac_scale` penalties and does not weight `highway=path`, so flat valley roads
  beat mountain trails. This is *not* real crowd-sourced usage data (Valhalla has
  none — that's Strava's proprietary heatmap).
- **`surface_preference`** (`any` / `dirt` / `paved`) is a best-effort proxy via
  `use_tracks`/`walkway_factor` — Valhalla's pedestrian costing has no real OSM
  surface-tag filtering (unlike its bicycle costing, which has `avoid_bad_surfaces`).
  Factors are weak under distance mode; dirt still bumps `use_tracks`.
- **`elevation_preference`** (`any` / `maximize` / `minimize`) maps to `use_hills` — a
  general hilliness-aversion dial, not a literal min/max-elevation-gain optimizer
  (Valhalla has no such thing). Under distance mode its effect is limited.

Valhalla is the default because it's routed to FOSSGIS's free public instance
(`https://valhalla1.openstreetmap.de`) — no signup/API key, and a fair-use rate limit
(1 call/user/sec, 100 calls/sec total) far more generous than ORS's hosted free tier
(40 requests/min shared across *every visitor*, since it's one server-side API key).
The trade-off: it's volunteer/donation-run community infrastructure with no formal SLA,
unlike ORS's commercial hosted API. `VALHALLA_CLIENT_ID` is sent as `X-Client-Id`
purely as a courtesy identifying this app to the server operators, not an auth
credential. ORS is the secondary/self-hosted-fallback provider and maps routing more
crudely (always the foot-hiking profile with green/quiet weightings;
`surface_preference` and `elevation_preference` are unmapped no-ops there — only
Valhalla honours them).

### Map basemap (`frontend/src/mapConfig.ts`)

The map uses [MapTiler Cloud Outdoor v2](https://www.maptiler.com/) — not self-hosted
tiles. `MAPTILER_API_KEY` in `.env` is passed as a Docker build arg and baked into the
frontend bundle as `VITE_MAPTILER_API_KEY`, and is also passed to the **backend** for
baking My Routes thumbnails (stitches free-tier outdoor-v2 **raster tiles** + route
line — MapTiler Static Maps needs a paid plan and is not used). There is no Martin/tiles
service, no mbtiles ETL step, and no local terrain-tile pipeline. For the Vite dev
server (which doesn't read the root `.env`), the key lives in `frontend/.env.local`
(gitignored) as `VITE_MAPTILER_API_KEY=…`; `.claude/launch.json` defines the
`frontend-dev` config that runs it.

### Frontend layout & UI system (`frontend/src/`)

Authenticated product chrome lives in **`AppShell`** (`AppShell.tsx`): persistent
`AppNav` (logo + **Map** / **Routes** / **Profile** tabs + avatar) over crossfading
panes so the MapLibre map stays mounted when switching to My Routes or Profile
(route state/tiles survive). Map covers `/` and `/route/{hash}/edit`; route **view**
is `/route/{hash}`; My Routes is `/routes`. Prefer `http://app.talos.localhost:8080`
with `./dev.sh` (see auth notes below).

**Map tab** (`App.tsx` + `styles.css`) — full-bleed map under product nav:

- **Floating toolbar** (top of map): MapTiler place search, **Create Route** (opens
  the composer; map clicks place waypoints only while composing), **My Routes** →
  `/routes`. No Segments / Heatmaps.
- **Map controls** (left): locate-me (browser geolocation), zoom ±, reset north,
  3D pitch toggle.
- **Route composer** (floating left panel when composing / editing): waypoint list
  with per-role dots, undo/redo, clear; Collapse/Expand once ≥7 waypoints;
  Preferences (`Dropdown`s for surface and elevation; routing is always
  trail-biased, so there is no path/sport control); Ask Talos dates + button.
  Units are account-wide
  (Profile → Settings), not on the map.
- **Map canvas**: route/waypoint/campsite layers, optional coloured approach lines,
  route detail bar below (Save → view page `/route/{hash}`; Share + Export once
  saved; Show terrain). Interactive terrain profile as before. Chat bubble
  bottom-right.

**Route view** (`/route/{hash}`, `RouteDetailPage.tsx`) — read-only detail: large
breadcrumb title (My Routes / name), Edit + overflow sidebar, map + elevation with
favourite star on the graph. **Edit** opens `/route/{hash}/edit`.

**My Routes tab** (`/routes`, `MyRoutesPage.tsx`) — Strava-like card grid of saved
routes (baked MapTiler terrain thumbnail when available, else SVG path; date, title,
distance/time/gain). Create New Route clears the map editor; opening a card goes to
the **view** page `/route/{hash}`. List fetch shows a **spinner beside the title**
(refresh icon when idle).

**Profile tab** (`/account`, `auth/AccountPage.tsx`) — wide Strava-like shell
(~1120px max, side breathing room) with a left sub-nav:

- **Profile** — display name, email, avatar initial (identity only).
- **Settings** — units (metric/imperial), password set/change, Google
  connect/disconnect (`?section=settings`). Units persist on `profiles.units_pref`
  via `PATCH /api/auth/units` and drive formatting everywhere (`useUnits`).
- **Sign out** — danger-colored; opens `ConfirmDialog` before clearing the session.

Sub-section switches animate (fade/slide); Map ↔ Routes ↔ Profile crossfade via
`AppShell` panes. Login/register share `AuthPage.tsx` (unified card). Landing vs
app host split is in `hosts.ts` (root domain → marketing `Landing`; `app.*` →
gated product).

Visual language is the **DESIGN-airtable** light editorial system — tokens live in
`styles.css` `:root`. The operative guide is the project skill
`.claude/skills/talos-design/SKILL.md` (load it before any styling / form / dialog
work). It covers tokens **and** the required form/error/modal motion rules
(`AuthField`, `FormErrorBanner`, `WipeCopy`, confirm overlays). Keep the skill
there — do not move it to the repo root (agent discovery expects
`.claude/skills/`). Never hardcode hexes or use native `<select>`s. Destructive
actions use `--danger` (e.g. Sign out); blue (`--link`) stays for links only.

### UI motion & form errors (summary — full rules in the design skill)

State changes **morph**, they don't pop. Canonical detail (button hierarchy, how
each morph appears/timing, form/error/modal rules) lives in
`.claude/skills/talos-design/SKILL.md`. In short:

- Changing text → `WipeCopy` (`animateInitial={false}` for status known on load).
- Fields → `AuthField`; errors → `FormErrorBanner` **above** the fields; account
  modals copy **`EmailDialog`** (all fields in one client-side pass; own
  busy/error inside the dialog; never clear `error` to `null` mid-submit; skip
  busy/spinner when a banner is already open).
- Modals share `.confirm-dialog` + `useConfirmEnter`. **Never animate**
  `.confirm-backdrop`, and **never `disabled={busy}` it** — global
  `button:disabled { opacity: 0.4 }` fades the gray during the API check then
  snaps it back (“Current password is incorrect” blink). Dismiss with
  `if (!busy) onClose()`.
- Honor `@media (prefers-reduced-motion: reduce)`. Other morphs to match:
  `.account-section` cross-fade, auth login↔register wipe, chat `StreamingText`
  (interval-driven, not rAF — see constraints below).

### Auth (`backend/app/auth/`, `frontend/src/auth/`)

Session cookies (not JWTs) via Postgres-backed users. Router prefix `/api/auth`:
`register` / `login` / `logout` / `me`, `units` (PATCH metric/imperial on the
profile), `password` (set or change), `email` +
`email/verify` (email change, below), Google OAuth (`google/login`,
`google/callback`, `google/finish`, `google/link/start`, `google/unlink`). `/me` (and
login/register) expose `units_pref`, `google_linked`, `has_password`,
`google_oauth_enabled`.
Frontend gate: `RequireAuth` + `AuthProvider`; avatar in `AppNav` → `/account`.
Display units are read via `useUnits()` from the session user — not local toggles
on the map or My Routes.

**Google linking is popup-based with password step-up** (it does *not* redirect the
account page). Flow: `PasswordConfirmDialog` collects the password; `POST
/google/link/start` re-verifies it and mints a short-lived signed token
(`_sign_link_intent`) **before** any OAuth window opens — a wrong password only
shows the dialog error (red field + banner), never a Google popup. On success the
frontend opens `google/login?link=<token>&return_to=<origin>/oauth/callback` (if
`window.open` is blocked after the await, fall back to a full-page redirect); the
popup runs OAuth and lands on the public `/oauth/callback` route
(`OAuthPopupCallback`), which `postMessage`s the outcome (same-origin checked) to
the opener and closes; `AccountPage` refreshes to show "Connected" live. Linking
**requires** that token — `google/login` no longer auto-mints a link-intent from a bare
session, so a live session alone can't attach an identity (step-up). Linking **adopts
Google's verified email** as the account email (`link_google_to_user` updates `User.email`
+ the password identity's `provider_subject`); if another Talos user already owns that
address the link fails with `email_taken`. Safety = verified Google email +
`google_taken` / `email_taken` guards + the password step-up. Unlinking is also
step-up'd: `POST /google/unlink` takes the current password (`PasswordConfirmDialog`),
and requires the account to keep a password so it's never OAuth-only with no recovery.
`_safe_return_to` allows localhost/*.localhost **and the app's own host** so the popup
return works in prod too.

**Email change** is **verification-link based** and only allowed when Google is
**not** linked (a linked Google login pins the email to Google's verified address —
the UI grays the row with a hover reason, and `service.validate_email_change`
enforces it server-side so a direct API call can't bypass it). `POST /email`
re-auths with the current password, validates, then emails a signed, expiring HMAC
confirmation link (`_sign_email_change`, stateless, reuses `_oauth_ticket_secret()`)
to the **new** address; nothing is mutated yet. `POST /email/verify` (no session — the
token carries `user_id`+`new_email`, so it works on any device) applies it via
`apply_email_change`. Email goes out through `mailer.py` (aiosmtplib → **Brevo SMTP
relay**; config `SMTP_*` / `BREVO_API_KEY` / `APP_BASE_URL` in `config.py`); when SMTP
is unconfigured or a send fails the mailer **logs the link instead** (dev fallback).
Link base is `APP_BASE_URL` (must be the *app* host, not the landing host), falling
back to the origin derived from `GOOGLE_REDIRECT_URI`. Frontend: `EmailDialog`
closes on success and flashes “Link sent” on the Settings email row (same
pattern as password “Updated”); `/verify-email` → `VerifyEmailPage` completes
the change.

### Admin wipe (`backend/app/routers/admin.py`, `frontend/src/AdminPage.tsx`)

Gated by env `ADMIN_EMAILS` (comma-separated; empty disables everything). Matching
accounts get `is_admin` on `/api/auth/me`, an **Admin** nav tab, and `/admin`.
Non-admins hitting `/api/admin/*` get **404** (not 403).

- `GET /api/admin/stats` — row counts for users, routes, permissions, sessions,
  activities, follows, photos.
- `POST /api/admin/wipe` — password step-up. Deletes
  **all** routes (including the admin's) and every user **except** the caller;
  also clears activities/follows/photos/route_permissions. Keeps the admin's
  profile + auth identities so they can keep signed in.

### Saved routes & sharing (`backend/app/routers/saved_routes.py`, `frontend/src/`)

A planned route can be **saved** to the user's account, revisited from **My Routes**,
and **shared**. This wires the pre-existing `routes` + `route_permissions` tables
(the geo/social foundation from migration `0002`) to the UI — it is *not* a new
schema. The saved entity is called a **"Route"** in the UI (Talos has no GPS
recording, so nothing is a Strava-style recorded "activity"; the `activities`
table stays schema-only).

Router mounted at `/api/routes` (session-cookie auth, like `/api/auth`):
- `POST /api/routes` — persist the current route (from `SaveRouteDialog`: title,
  description, visibility, favourite). The full render payload (path,
  geometry, elevation profile, waypoints, planned dates) goes into `routes.meta`
  (JSONB); `title`/`description`/`is_favourite`/`distance_m`/`elevation_gain_m`
  are mirrored to scalar columns for cheap list queries. Mints a 12-char
  `public_hash`. Best-effort **bakes a terrain thumbnail** by stitching MapTiler
  outdoor-v2 raster tiles and drawing the route line into `routes.thumbnail` /
  `thumbnail_content_type`; soft-fails if the key is missing or tile fetch fails.
- `GET /api/routes` — the caller's saved routes (summaries), newest first. Each
  summary includes `duration_hours`, a downsampled `path` (≤80 pts, SVG fallback),
  and `has_thumbnail` — no per-row detail fetch; thumbnail bytes stay deferred.
- `GET /api/routes/{hash}/thumbnail` — baked image bytes; same visibility gate as
  get (404 when denied or missing). `Cache-Control` public for public routes.
- `GET /api/routes/{hash}` — **optional-auth, visibility-gated**: `private` → owner
  only; `public` → anyone (no session needed — this is what the `/r/{hash}` page hits);
  `shared` → owner + `route_permissions` viewers. Denied always returns **404, never
  403**, so a hash never leaks existence. Response carries `is_owner` and a `members`
  list that is **masked (empty) for non-owners**.
- `PATCH /api/routes/{hash}` — owner-only; update `title`, `description`,
  `visibility`, and/or `is_favourite` (does **not** rebake the thumbnail).
  Favourites sort first on `GET /api/routes`.
- `POST /api/routes/{hash}/share` — owner-only; add a member **by email** (must be an
  existing Talos user → `user_not_found`; self → `cannot_share_with_self`). Sharing a
  `private` route auto-promotes it to `shared` so the member can actually see it.
- `DELETE /api/routes/{hash}/share?email=` — owner-only; remove a member.
- `DELETE /api/routes/{hash}` — owner-only.

Migration `0003_route_visibility` adds the `route_visibility` enum
(`private`/`public`/`shared`) column to `routes` (default `private`). Migration
`0004_route_thumbnail` adds `thumbnail` (BYTEA, deferred) + `thumbnail_content_type`.
Migration `0005_route_description_favourite` adds `description` (TEXT) +
`is_favourite` (bool).

Frontend URL model (Strava-style):
- **`/routes`** — **My Routes** grid (`MyRoutesPage.tsx` + `RouteCard` /
  `RouteThumb`): search, Create New Route, card menu (share/delete). Cards prefer
  the baked thumbnail image; SVG path fallback when `has_thumbnail` is false.
  Favourites sort first. Nav tab **Routes**; sidebar on the map has a **View My
  Routes** link (the old inline "Saved routes" list is gone).
- **`/route/{hash}`** — **view** page (`RouteDetailPage.tsx`): large breadcrumb
  title (My Routes / name), meta sidebar (Edit + overflow, stats, creator),
  read-only map + elevation with favourite star over the graph. **Saving** from
  the map opens `SaveRouteDialog` then leaves the editor for this view. While
  the route fetch **or** map settle is in flight, the page shows a **static
  layout skeleton** plus the **topo map cover**; the cover lifts only when the
  route is loaded **and** MapLibre is idle (no min delay, no traveler animation).
- **`/route/{hash}/edit`** — map **editor** with that saved route loaded (same
  `App.tsx` as `/`). Edit CTA on the view page; Create New Route clears and goes
  to `/`.
- **GPX export** (`frontend/src/gpx.ts`) — self-contained GPX 1.1 builder (track with
  per-point elevation interpolated from the terrain profile + `<wpt>` markers).
  **Export is gated on the route being saved** in the editor (`isRouteSaved`); the
  view page always allows export. Share lives on the view overflow menu + My Routes
  cards + editor detail bar.
- Public read-only page **`/r/:hash`** (`PublicRoutePage.tsx`, registered in `main.tsx`
  *outside* `RequireAuth`): simpler share landing for public links; 404s to a friendly
  "not available" for private/unknown hashes. Loading uses the same pattern
  (static chrome bones + topo cover until route loaded and map idle; brand mark
  stays real).
- `Dropdown`/`SegmentedControl`/`InfoTip` were extracted from `App.tsx` into
  `frontend/src/controls.tsx` so `ShareDialog`/`PublicRoutePage`/`MyRoutesPage` can
  reuse them without a circular import — import controls from there, not from `App.tsx`.
- **AppShell** keeps Map + route view + My Routes + Profile mounted after first visit
  so MapLibre isn't torn down when switching tabs.

### Inference provider abstraction (`backend/app/inference/`)

`InferenceProvider` (`base.py`) is a single-method interface: `async def respond(context,
messages) -> ChatTurn`, used for *every* chat turn. Four implementations exist — Ollama
(default), Anthropic, OpenAI, Gemini — selected at request time by
`factory.get_inference_provider()` based on `Settings.llm_provider`
(`backend/app/config.py`, env var `LLM_PROVIDER`).

`respond()` enforces the *same* schema across all four: `ChatTurn.model_json_schema()`
is passed as Ollama's `format`; the `ChatTurn` class is passed as `output_format` to
Anthropic's `.parse()` and as `response_format` to OpenAI's `.parse()`; Gemini gets
`ChatTurn.model_json_schema()` as `response_json_schema` (a JSON-schema dict, not the
class) and is parsed manually — the Pydantic model in `models/schemas.py` is the single source
of truth for both the LLM's structured output and (via `RouteChatResponse`) the FastAPI
response model. The model decides from the message history which `ChatTurn` fields to
populate (first turn → `route_title` + `assessment`; overnight turns → `campsites`).
`base.py`'s `build_message_history()` reconstructs the full conversation as
`{role, content}` turns with the route context folded into the first user turn, since
the frontend only ever sends bare user/assistant text plus the route path, not the
context JSON, on every turn. Gemini is the one SDK that calls the assistant's own turns
`"model"` instead of `"assistant"` — translated at the `GeminiProvider.respond()` call
site.

The context is **not** dumped as verbose Pydantic JSON. `compact_route_context()`
serializes it as a short header + pipe table (`i|h|elev|lat|lon|T|feel|wind|cloud|rain`)
with rounded numbers — typically ~75% fewer tokens than `model_dump_json()` for a
12-checkpoint route, without dropping the facts the model needs (checkpoint indices
for campsite grounding, weather, elevation, schedule). The system prompt documents
that column layout once. Do not switch the model to Chinese (or any other language)
as a "token trick": for Claude/GPT/Gemini English is efficient, and translate→reason→
translate-back costs more tokens and hurts accuracy.

The system prompt (`TRIP_ASSISTANT_SYSTEM_PROMPT`) stays terse: no greetings, no
restating the user, lead with the answer, cite only context numbers. Adding another
provider means implementing `respond()` and adding one branch to `factory.py`.

Gemini is the one provider here with an actual perpetual free tier (Google AI Studio,
not Vertex AI) rather than just trial credits — worth it if you want a hosted model
with zero ongoing cost instead of running Ollama locally.

Ollama is the default specifically so that switching between "local model on this
machine," "same machine via a native Ollama install," and "a bigger model on another
box on the LAN" is just an `OLLAMA_BASE_URL` change, not a code change.

### Docker Compose startup order (`docker-compose.yml`)

`db` (Postgres, healthcheck) → `backend` (waits for `db` healthy) → `frontend`
(nginx on :8080, proxies `/api/*` to `backend`). The bundled `ollama` +
`ollama-init` services are behind Compose profile `ollama` and only run when
that profile is enabled (`LLM_PROVIDER=ollama`); otherwise the backend does not
wait on them. Both routing (hosted Valhalla/ORS) and the map basemap (MapTiler)
are external, so there's no local OSM/routing-graph pipeline blocking startup —
first `up` is fast (aside from an optional Ollama model pull when that profile
is on, and a cold Postgres volume).

Frontend nginx resolves `backend` at request time (`resolver 127.0.0.11` in
`frontend/nginx.conf`) so it can start before the backend is healthy.

### Known non-obvious constraints

- A FastAPI route with `status_code=204` must **not** carry a `-> None` return
  annotation in any router module that has `from __future__ import annotations` (they
  all do). Under PEP 563 the annotation becomes the string `"None"`, which FastAPI reads
  as a declared response body and rejects at import time with `AssertionError: Status
  code 204 must not have a response body`. Leave 204 handlers un-annotated (see
  `delete_route` in `saved_routes.py`).
- Saved-route access control returns **404 for denied**, never 403 — a valid `public_hash`
  must not be distinguishable from a missing one. `GET /api/routes/{hash}` uses
  `get_current_user_optional` (public routes need no session); the `members` list is
  omitted for non-owners. Keep it that way (`saved_routes.py`).
- `meteorology.py` deliberately does **not** pass `elevation=` to Open-Meteo's forecast
  endpoint. It fetches the model's native grid temperature/elevation and applies the
  lapse-rate formula itself — passing `elevation=` would make Open-Meteo downscale
  temperature internally too, double-adjusting it.
- `fetch_checkpoint_metrics` fetches **all** checkpoints in one batched Open-Meteo call
  (comma-separated coords → per-location array), NOT one call per checkpoint. This is a
  correctness constraint, not just an optimization: the old per-checkpoint
  `asyncio.gather` fan-out fired 10-15 *concurrent* requests per analysis, which trips
  Open-Meteo's free-tier rate limit (429) under normal use. Keep it a single request.
  `forecast_days` is sized to the *latest* checkpoint's `start_offset_hours +
  elapsed_hours` (capped at Open-Meteo's 16-day free-tier horizon) so the whole trip
  fits one fetched window; each checkpoint then indexes its own hour into its own
  location's array.
- `start_offset_hours` (hours between now and the hiker's `planned_start`, computed in
  `routes.py`) is what makes "I'm leaving Saturday at 8am" actually change the weather
  instead of every analysis silently assuming the hike starts the moment the request is
  made — `0` reproduces the old "starts right now" behavior.
- Campsite suggestions from the LLM are **checkpoint indices, not coordinates** —
  `ChatTurn.campsites[].checkpoint_index`. LLMs reliably get lat/lon wrong, so
  `routes.py::_resolve_campsites` clamps the index into range and maps it to that
  timeline checkpoint's real coordinate + `elapsed_hours` ETA (→ `ResolvedCampsite`).
  It then nudges the pin onto pitchable ground via `find_camp_spot_near`
  (`services/camping.py`): a ~7×7 DEM grid sampled around the checkpoint, scored by
  slope, moved off crests/cols onto flatter nearby terrain, and the campsite `reason`
  is rewritten to describe the pitch (e.g. "wild pitch on ~8° ground, off the crest").
  Never let the model emit raw coordinates.
- Multi-day (`planned_start`/`planned_end`) weather is **approximate**: the timeline
  assumes *continuous* hiking, so a checkpoint actually reached on day 2 is anchored to
  day-1 elapsed hours, not re-anchored across the overnight stop. The date range mainly
  drives the UI and gives the model the trip span; true overnight-aware re-anchoring is
  a deliberate follow-up, not implemented.
- `anthropic` is pinned `==0.116.0` in `requirements.txt` — versions older than 0.116.0
  (e.g. 0.42.0) don't have `messages.parse()`/`output_format`, which
  `anthropic_provider.py` needs.
- Coordinate order differs by layer: MapLibre GL gives `[lng, lat]`; every backend schema
  and the frontend↔backend API contract uses `[lat, lon]` (matching `HANDOFF.MD`'s
  documented JSON shape). The conversion happens in `frontend/src/App.tsx` and each
  provider in `backend/app/routing/`.
- `VITE_MAPTILER_API_KEY` is baked in at Docker **build** time via a build arg
  (`frontend/Dockerfile`, `docker-compose.yml`'s `frontend.build.args`) — changing
  `MAPTILER_API_KEY` in `.env` requires `docker compose up --build`, not just a
  container restart.
- Nginx `proxy_pass` with a variable upstream drops the URI path suffix unless
  `$request_uri` is appended — `frontend/nginx.conf` uses
  `proxy_pass http://$backend_upstream$request_uri` so `/api/route/plan` reaches the
  backend intact.
- Both map tiles (MapTiler) and routing (Valhalla/ORS, both hosted) are global — there
  is no OSM-extract bounding box limiting where routes can be planned. This is a
  deliberate tradeoff: self-hosting routing for the whole planet needs a 64-128GB+ RAM
  server for the graph build, which is why this project uses hosted routing instead.
- `StreamingText` (the chat's word-by-word reveal) is driven by an elapsed-time
  `setInterval`, **not** `requestAnimationFrame`: rAF stops entirely in hidden/
  backgrounded tabs, which permanently froze the reveal mid-message (discovered in the
  embedded browser, where `document.visibilityState` is `"hidden"`). The interval
  keeps firing when hidden (clamped to ~1s ticks) and the elapsed-based word count
  always catches up in one tick — don't "optimize" it back to rAF.
- Chat errors are mapped to human copy in `App.tsx::friendlyChatError` (raw error →
  `console.error`); the transcript keeps the user's message on failure so Retry can
  re-deliver the same `messages` array without duplicating it.
- Chat planning access is **geometric OSM discovery** (`access.py`), never a hard-coded
  list of famous trails. Car uses Valhalla auto for parking drive times; taxi must
  **not** fan out dozens of auto routes (≤6 reachability checks). Overpass guidepost
  `name` tags are often destination boards — filter them. Reject measured drafts with
  &lt;~65% trail share or absurd km for the pack/day budget; soft-fail instead of
  narrating rejected epics.
- Gemini structured output uses `response_json_schema` + manual parse; silence
  `google_genai.types` thought-signature warnings; keep HTTP timeouts generous
  (~90s) for planning turns that also hit Overpass/Nominatim/Valhalla.
- **Hosts / cookies:** landing is the apex domain; the product is `app.*`
  (`frontend/src/hosts.ts`). Session cookies need a shared parent
  (`COOKIE_DOMAIN=.talos.localhost` with `./dev.sh`). Prefer
  `http://app.talos.localhost:8080` — plain `app.localhost` won't share that domain.
- **Google OAuth:** Google only allows `http` redirects for literal `localhost` (not
  custom `*.localhost`). The backend may bounce OAuth start onto the registered
  callback host so the CSRF cookie sticks, then return to the app host via
  `google/finish`. Vite's `/api` proxy must preserve the public `Host`
  (`changeOrigin: false` + `X-Forwarded-Host` in `vite.config.ts`); nginx uses
  `$http_host`. Leaving `GOOGLE_CLIENT_*` blank disables the button (503).
- **AppShell panes:** Map (editor), route view, My Routes, and Profile stay mounted
  after first visit so MapLibre isn't torn down on tab switch. Don't "simplify"
  back to separate route remounts without an intentional map-state persistence plan.

## Reference docs

- `README.md` — features, one-click deploy and manual dev-setup instructions
- `HANDOFF.MD` — architecture spec: the `ChatTurn`/`RouteContext` JSON contracts,
  the Douglas-Peucker/lapse-rate formulas, routing + chat-planning design, auth
- `.env.example` — the configuration knobs (`MAPTILER_API_KEY`, `LLM_PROVIDER`,
  `ORS_API_KEY`, `GOOGLE_CLIENT_*`, `COOKIE_DOMAIN`, etc.), commented; see
  `backend/app/config.py` for the full `Settings` list and defaults
- `.claude/skills/talos-design/SKILL.md` — frontend design system (tokens, **button
  hierarchy**, morph appearance timings, form/error/modal rules). Load before UI
  work. `DESIGN-airtable.md` next to it is the Airtable extraction; Talos product
  UI rules live in the SKILL, not at repo root.
