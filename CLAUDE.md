# Sonae

Mountain route planner: drawn/auto-routed paths → altitude-adjusted weather → LLM hazard chat. Spec & contracts: `HANDOFF.MD`. Setup: `README.md`.

## 1. Core Stack & Architecture

- **Frontend:** React 18 + TypeScript + Vite + MapLibre (MapTiler Outdoor v2). Entry: `frontend/src/main.tsx` → `AppShell` (Map / Routes / Profile panes stay mounted).
- **Backend:** Python **3.11+** FastAPI (`backend/app/main.py`). Postgres + Alembic. Providers: `routing/` (Valhalla default / ORS), `inference/` (Ollama / Anthropic / OpenAI / Gemini).
- **Pipeline:** `POST /api/route/plan` (snap waypoints) · `POST /api/route/chat` (downsample → Open-Meteo → `RouteContext` → `InferenceProvider.respond` → `ChatTurn`). Empty `path` triggers place-name planning via OSM (`services/access.py`, `candidates.py`) — never hard-coded trails.
- **Auth / saved routes:** Session cookies (`/api/auth/*`); routes at `/api/routes` (`saved_routes.py`). Product host is `app.*` (`frontend/src/hosts.ts`).

## 2. Essential Commands

- **Full stack (prefer):** `./dev.sh` — bind-mount + reload (`docker-compose.dev.yml`). Prod-style: `./deploy.sh` / `docker compose up --build` (code baked in; rebuild to pick up edits). First run of either only copies `.env.example` → `.env` and exits.
- **Build / typecheck (frontend):** `cd frontend && npm run build` (`tsc -b && vite build` — **only** typecheck; no separate lint/test scripts).
- **Backend local:** `cd backend && source .venv/bin/activate && uvicorn app.main:app --reload` (port 8000). Frontend: `npm run dev` (5173, proxies `/api`).
- **Migrations:** `alembic upgrade head` from `backend/` (also auto-run in `entrypoint.sh` on container start). New revisions under `backend/alembic/versions/`.
- **Ollama profile (optional):** `docker compose --profile ollama up` or `COMPOSE_PROFILES=ollama` when `LLM_PROVIDER=ollama`.
- **Logs:** `docker compose logs -f backend` (or `frontend`).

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

## 6. Logging & Visitor Monitoring

- **Nginx access logs** are in the `proxy` container at `/var/log/nginx/access.log` (`detailed_ip` format with `client_ip=` field). The `frontend` container has access logging off (only sees proxy’s internal IP).
- **Client IP chain:** internet → `proxy` (adds `X-Real-IP` + `X-Forwarded-For`) → `frontend:8080` (adds to `/api/` requests) → `backend:8000`. The backend reads `X-Forwarded-For` in `_client_ip()` (`auth/router.py`).
- **Traffic monitoring** (`scripts/monitor-traffic.sh`): `live` tails the proxy log, `top` shows top 10 IPs, `geo` breaks down by country. All read through Docker so no host tools needed.
- **GeoIP reporting** (`scripts/geoip.sh`): pipe the proxy log for per-country or per-IP detail. Needs `geoip-bin` + `geoip-database` on the host. `docker compose exec proxy cat /var/log/nginx/access.log | bash scripts/geoip.sh`.
- **Logs command:** `docker compose logs -f proxy` (access log), `docker compose logs -f backend` (app logs).

## 7. 1 GB VM Survival Guide

- **Swap is mandatory.** Run `sudo bash scripts/swap-1gb.sh` once — creates a 2 GB swapfile that survives reboots. Without it, Docker will OOM-kill containers randomly.
- **Memory limits** are set in `docker-compose.yml`: `db` 256 MB, `backend` 256 MB, `frontend` 64 MB, `ollama` 512 MB. Total without Ollama: ~600 MB — leaves ~400 MB for OS.
- **Postgres** is tuned for low memory: `shared_buffers=32MB`, `max_connections=20`, `work_mem=2MB`.
- **Don't enable the `ollama` profile** on a 1 GB VM; even the smallest model needs 2+ GB.
- **Build on a bigger machine then copy images** (`docker save`/`docker load`) or use a registry. Building on 1 GB will thrash swap and take hours.

## 8. Deployment Pipeline

- **Proxy** (`nginx/sonae.conf`): edge reverse proxy container (port 80/443 → `frontend:8080`). HTTP redirects to HTTPS. Covers `sonae.io`, `www.sonae.io`, `app.sonae.io`. Certificates are managed by certbot on the host and bind-mounted read-only (`/etc/letsencrypt:/etc/letsencrypt:ro`). Renew with `sudo certbot renew --quiet && docker compose restart proxy`. Config is bind-mounted; no rebuild needed for nginx changes.
- **CI/CD** (`.github/workflows/deploy.yml`): triggers on push to `main`. SSHes into the VM, `git pull`, `docker compose up -d --build`, runs migrations, prunes old images. No host-level nginx to manage — everything is Dockerized.
- **Required GitHub Secrets**: `SERVER_HOST`, `SERVER_USER`, `SERVER_SSH_KEY`.
- **Traffic monitor** (`scripts/monitor-traffic.sh`): `live` tails the proxy, `top` / `geo` read through Docker.
