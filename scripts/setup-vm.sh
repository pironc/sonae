#!/usr/bin/env bash
# First-run bootstrap for a fresh Debian 13 VM. Idempotent — safe to re-run.
#   curl -sS https://raw.githubusercontent.com/<user>/<repo>/main/scripts/setup-vm.sh | bash
set -euo pipefail

echo "=== Sonae VM Setup ==="

# ----- System packages -----
export DEBIAN_FRONTEND=noninteractive
sudo apt update

# Docker
if ! command -v docker &>/dev/null; then
  echo "Installing Docker..."
  sudo apt install -y docker.io docker-compose-v2
  sudo usermod -aG docker "$USER"
fi

# Nginx (host level — not used long-term; proxy container takes over 80/443.
# Installed for the initial certbot HTTP challenge before Docker is up.)
# if ! command -v nginx &>/dev/null; then
#   echo "Installing nginx (for initial certbot challenge)..."
#   sudo apt install -y nginx
# fi

# GeoIP for traffic monitoring
if ! command -v geoiplookup &>/dev/null; then
  echo "Installing GeoIP..."
  sudo apt install -y geoip-bin geoip-database
fi

# Certbot for SSL certs
if ! command -v certbot &>/dev/null; then
  echo "Installing certbot..."
  sudo apt install -y certbot
fi

# ----- Swap (2 GB, needed for 1 GB VMs) -----
SWAPFILE=/swapfile
if [ ! -f "$SWAPFILE" ]; then
  echo "Creating 2 GB swap..."
  sudo fallocate -l 2G "$SWAPFILE"
  sudo chmod 600 "$SWAPFILE"
  sudo mkswap "$SWAPFILE"
  sudo swapon "$SWAPFILE"
  echo "$SWAPFILE none swap sw 0 0" | sudo tee -a /etc/fstab
fi

echo ""
echo "=== Done ==="
echo "Next:  git clone <repo> && cd sonae && bash deploy.sh"
