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

# 2. Latest code (CI already pulled before calling this script, so a
#    failure here on the VM is not fatal).
echo "Pulling latest..."
git pull origin "$(git branch --show-current)" || echo "  (pull skipped — continuing with current code)"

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
