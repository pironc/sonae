#!/usr/bin/env bash
# One-click deploy: docker compose up --build, with a couple of sanity checks
# and a friendlier first-run experience than typing the compose command by hand.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if ! command -v docker >/dev/null 2>&1; then
    echo "Docker is required. Install it from https://docs.docker.com/get-docker/" >&2
    exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
    echo "Docker Compose v2 is required (bundled with recent Docker Desktop / Docker Engine)." >&2
    exit 1
fi

if [ ! -f .env ]; then
    cp .env.example .env
    echo "Created .env from .env.example -- add a MapTiler API key (free at https://cloud.maptiler.com/account/keys/) and an openrouteservice API key (free at https://openrouteservice.org/dev/#/signup), then re-run this script."
    exit 0
fi

echo "Starting Talos. First run pulls a local LLM model -- this can take several minutes."
docker compose up --build
