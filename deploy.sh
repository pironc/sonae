#!/usr/bin/env bash
# Production deploy for sonae.io. Safe to run repeatedly — every step is
# idempotent. Run from the repo root:  bash deploy.sh
set -euo pipefail

echo "=== Deploy sonae.io ==="

# 1. Free port 80/443 if host nginx is squatting (one-time).
if systemctl is-active --quiet nginx 2>/dev/null; then
  echo "Stopping host nginx (Docker proxy takes over 80/443)..."
  sudo systemctl stop nginx
  sudo systemctl disable nginx
fi

# 2. Latest code. If a GITHUB_TOKEN is available, use HTTPS to pull (CI).
#    Otherwise use the default git remote (your SSH key on the VM).
echo "Pulling latest..."
REMOTE="origin"
if [ -n "${GITHUB_TOKEN:-}" ]; then
  REMOTE="https://x-access-token:${GITHUB_TOKEN}@github.com/pironc/sonae"
fi
git pull "$REMOTE" "$(git branch --show-current)"

# 3. Pull pre-built images from GHCR, fall back to local build.
echo "Pulling images..."
if docker compose pull 2>/dev/null; then
  echo "Pulled from GHCR."
else
  echo "Pull failed — building locally (slow, but works)..."
  docker compose build
fi
docker compose up -d

# 4. DB migrations (no-op if already at head).
echo "Running migrations..."
docker compose exec -T backend alembic upgrade head || echo "  (backend not ready yet — retry in a moment)"

# 5. Cleanup.
docker image prune -f

# 6. Quick status.
echo ""
echo "=== Done ==="
docker compose ps --format "table {{.Name}}\t{{.Status}}\t{{.Ports}}"
echo ""
echo "Access:  https://sonae.io"
echo "Logs:    docker compose logs -f proxy"
echo "Top IPs: bash scripts/monitor-traffic.sh top"
