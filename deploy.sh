#!/usr/bin/env bash
# One-click deploy: docker compose up --build, with a couple of sanity checks
# and a friendlier first-run experience than typing the compose command by hand.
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
    echo "Created .env from .env.example -- add a MapTiler API key (free at https://cloud.maptiler.com/account/keys/), the only required value, then re-run this script. (Routing defaults to the free public Valhalla instance -- no key needed.)"
    exit 0
fi

echo "Starting Sonae. First run pulls a local LLM model -- this can take several minutes."
"${compose_cmd[@]}" -p sonae up --build
