#!/usr/bin/env bash
# Add 2 GB swapfile. Run once on the VM host — survives reboot.
# Required for 1 GB VMs running Docker, otherwise OOM killer picks off containers.
set -euo pipefail

SWAPFILE=/swapfile

if [ -f "$SWAPFILE" ]; then
  echo "$SWAPFILE already exists ($(du -h "$SWAPFILE" | cut -f1)). Skipping."
  exit 0
fi

echo "Creating 2 GB swapfile..."
sudo fallocate -l 2G "$SWAPFILE"
sudo chmod 600 "$SWAPFILE"
sudo mkswap "$SWAPFILE"
sudo swapon "$SWAPFILE"
echo "$SWAPFILE none swap sw 0 0" | sudo tee -a /etc/fstab

echo "Done. Verify:"
free -h
