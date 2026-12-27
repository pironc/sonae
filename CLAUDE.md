# Sonae

Mountain route planner: drawn/auto-routed paths → altitude-adjusted weather → LLM hazard chat. Spec & contracts: `HANDOFF.MD`. Setup: `README.md`.

## 1. Core Stack & Architecture

- **Frontend:** React 18 + TypeScript + Vite + MapLibre (MapTiler Outdoor v2). Entry: `frontend/src/main.tsx` → `AppShell` (Map / Routes / Profile panes stay mounted).
- **Backend:** Python **3.11+** FastAPI (`backend/app/main.py`). Postgres + Alembic. Providers: `routing/` (Valhalla default / ORS), `inference/` (Ollama / Anthropic / OpenAI / Gemini).
- **Pipeline:** `POST /api/route/plan` (snap waypoints) · `POST /api/route/chat` (downsample → Open-Meteo → `RouteContext` → `InferenceProvider.respond` → `ChatTurn`). Empty `path` triggers place-name planning via OSM (`services/access.py`, `candidates.py`) — never hard-coded trails.
- **Auth / saved routes:** Session cookies (`/api/auth/*`); routes at `/api/routes` (`saved_routes.py`). Product host is `app.*` (`frontend/src/hosts.ts`).

## 2. Essential Commands

- **Local dev (prefer):** `./dev.sh` — bind-mount + reload (`docker-compose.dev.yml`). Frontend at `http://localhost:8080`, backend at `:8000`, DB at `:5432`. Google OAuth redirect URI is auto-derived (no config needed; register `http://localhost:8080/api/auth/google/callback` in Google Cloud Console).
- **Prod-style local:** `docker compose up --build` — baked images, nginx proxy. Keep `COOKIE_DOMAIN` and cert paths commented out.
- **Backend local (no Docker):** `cd backend && source .venv/bin/activate && uvicorn app.main:app --reload` (port 8000). Frontend: `cd frontend && npm run dev` (5173, proxies `/api`).
- **TypeScript:** `cd frontend && npm run build` (`tsc -b && vite build` — **only** typecheck; no separate lint/test scripts).
- **Python:** `cd backend && source .venv/bin/activate && ruff check app/`.
- **Deploy:** the live demo is closed and its server is off (`LIVE_DEMO` in `frontend/src/siteInfo.ts`, how to bring it back: top of `DEPLOY.md`). Push to `master` and Vercel auto-deploys the frontend. The backend deploys to Fly.io only when the Deploy workflow is run by hand (`flyctl deploy --remote-only`). Migrations run automatically in `entrypoint.sh` on container start.
- **Fly.io CLI:** `fly status`, `fly logs`, `fly secrets list`, `fly deploy`.

## 3. Strict Development Rules (Do Not Violate)

- **Python 3.11+ only** — `X | None` + `from __future__ import annotations`; will not import on 3.9/3.10.
- **FastAPI 204:** never annotate handlers with `-> None` (PEP 563 → FastAPI treats it as a body → import AssertionError). Leave un-annotated (see `delete_route`).
- **Access denial = 404, never 403** for saved routes (hash existence) and `/api/admin/*` for non-admins.
- **Coords:** MapLibre `[lng, lat]`; API + schemas `[lat, lon]`. Convert at the boundary only.
- **Open-Meteo:** one batched forecast call for all checkpoints — **no** per-checkpoint `asyncio.gather`. Do **not** pass `elevation=` (double lapse-rate). Campsites = **checkpoint indices**, never raw lat/lon from the LLM.
- **UI work:** load `.claude/skills/sonae-design/SKILL.md` first. Tokens in `styles.css` `:root` only — no hardcoded hexes, no native `<select>`. Keep design skill under `.claude/skills/` (do not move to repo root).

## 4. Code Style & Conventions

- `ChatTurn` / `RouteContext` in `backend/app/models/schemas.py` are the single schema source for LLM structured output and API responses. Feed the model via `compact_route_context()`, not verbose `model_dump_json()`.
- Routing is always foot / trail-biased; only `surface_preference` + `elevation_preference` are knobs. Import shared controls from `frontend/src/controls.tsx`, not `App.tsx`.
- Forms/modals: `AuthField`, `FormErrorBanner`, `WipeCopy`, `.confirm-dialog` + `useConfirmEnter`. Never `disabled={busy}` on `.confirm-backdrop`. `StreamingText` uses `setInterval`, **not** `rAF` (hidden tabs freeze rAF).
- Do not remount AppShell map panes on tab switch (MapLibre state). Chat planning: OSM geometry discovery only — no massif gazetteers in prompts/code.

## 5. Off-Limits / Protected Files

Ask before editing or committing:

- `.env`, `frontend/.env.local` (secrets; gitignored) — never commit.
- `VITE_MAPTILER_API_KEY` is a **Docker build arg**; changing `MAPTILER_API_KEY` needs `docker compose up --build`, not a restart alone.
- `HANDOFF.MD` — product/API contract; treat as authoritative; don’t casually rewrite contracts.
- `backend/alembic/versions/*` — additive migrations only; don’t rewrite applied revisions.
- `data/`, `sprites/`, `fonts/` — binary/asset pipelines; don’t “clean up” without intent.
- `.claude/skills/sonae-design/` — operative UI guide; don’t duplicate at repo root.

## 6. Logging

- **Fly.io:** `fly logs` — streams app logs. Add `-a sonae-api` if running from outside the repo.
- **Vercel:** Dashboard → Logs for request/error visibility.

## 7. Production Stack

The live demo is closed, only the landing is online. The production app ran on three managed platforms — no VPS, no Docker to maintain:

| Layer | Platform | What it does |
|---|---|---|
| Frontend | **Vercel** | Static SPA (+ rewrites `/api/*` → Fly.io with the demo open). Auto-deploys on Git push. |
| Backend | **Fly.io** | FastAPI container (256 MB, Paris). Deploys by hand from GitHub Actions. |
| Database | **Supabase** | Managed Postgres. Automatic daily backups + point-in-time recovery. |

- **SSL / CDN** is automatic on both Vercel and Fly.io (Let’s Encrypt, global edge).
- **Session cookies** are `Secure; HttpOnly; SameSite=Lax; Domain=.sonae.io` in production, set by the backend through Vercel’s rewrite proxy (same-origin from the browser’s perspective).
- **Migrations** run automatically in `backend/entrypoint.sh` on every Fly.io deploy.
- **Config** is managed via `fly secrets` (never committed). See `scripts/fly-setup.sh` for the full list.

## 8. Deployment Pipeline

- **Vercel:** connected to the GitHub repo. Push to `master` → auto-builds `frontend/` → live in ~15s. `frontend/vercel.json` redirects `app.sonae.io` to `sonae.io` while the demo is closed (open, it proxies `/api/*` to `sonae-api.fly.dev`).
- **Fly.io** (`.github/workflows/deploy.yml`, run by hand): `flyctl deploy --remote-only`. Builds from `backend/Dockerfile` in Fly.io’s cloud builder, pushes the image, replaces the running VM. ~2 min.
- **Required GitHub Secret:** `FLY_API_TOKEN` (from `fly auth token`).
- **Feconfig:** edit `fly.toml` (VM size, region, health checks) or `frontend/vercel.json` (rewrite target). Commit and push — no manual SSH.
