#!/usr/bin/env bash
# Hot-reload Docker stack for day-to-day coding. Source is bind-mounted;
# backend (uvicorn --reload) and frontend (Vite) pick up edits without
# rebuilding. Use `docker compose up --build` for production-style baked images.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if ! command -v docker >/dev/null 2>&1; then
    echo "Docker is required. Install it from https://docs.docker.com/get-docker/" >&2
    exit 1
fi

compose_cmd=()
if docker compose version >/dev/null 2>&1; then
    compose_cmd=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
    compose_cmd=(docker-compose)
else
    echo "Docker Compose is required. Install the Docker Compose plugin or the docker-compose package." >&2
    exit 1
fi

if [ ! -f .env ]; then
    cp .env.example .env
    echo "Created .env from .env.example -- add MAPTILER_API_KEY, then re-run ./dev.sh."
    exit 0
fi

echo "Starting Sonae in hot-reload mode (http://localhost:8080)."
echo "Edit backend/ or frontend/src — containers reload automatically."
"${compose_cmd[@]}" -p sonae -f docker-compose.yml -f docker-compose.dev.yml up --build
