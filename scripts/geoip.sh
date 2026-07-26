#!/usr/bin/env bash
# GeoIP access-log reports. Works on Debian with zero external downloads.
#
# One-time setup (once per VM):
#   sudo apt update && sudo apt install geoip-bin geoip-database
#
# Usage from inside the VM:
#   docker compose exec frontend cat /var/log/nginx/access.log | bash scripts/geoip.sh
#   docker compose exec frontend cat /var/log/nginx/access.log | bash scripts/geoip.sh detail 1.2.3.4
#
# Usage over SSH (needs -T because no TTY):
#   ssh vm 'docker compose exec -T frontend cat /var/log/nginx/access.log' | bash scripts/geoip.sh
#
# .bashrc aliases (-T needed here too):
#   alias geo='docker compose exec -T frontend cat /var/log/nginx/access.log | bash ~/sonae/scripts/geoip.sh'
#   alias geo-ip='docker compose exec -T frontend cat /var/log/nginx/access.log | bash ~/sonae/scripts/geoip.sh detail'

set -euo pipefail

if ! command -v geoiplookup &>/dev/null; then
  echo "geoiplookup not found. Run: sudo apt install geoip-bin geoip-database"
  exit 1
fi

country_for() {
  geoiplookup "$1" 2>/dev/null | awk -F': ' '{print $2}' | awk -F',' '{print $1}'
}

# Pull the effective IP: prefer the forwarded= field, fall back to $remote_addr.
eff_ip() {
  local line="$1"
  local fwd
  fwd=$(echo "$line" | grep -o 'forwarded="[^"]*"' | head -1 | sed 's/forwarded="//;s/"//')
  if [ -n "$fwd" ] && [ "$fwd" != "-" ]; then
    echo "$fwd" | awk -F', ' '{print $1}'
  else
    echo "$line" | awk '{print $1}'
  fi
}

cmd="${1:-countries}"

case "$cmd" in
  countries)
    printf "%-40s %8s\n" "Country" "Requests"
    printf "%-40s %8s\n" "-------" "--------"
    declare -A counts
    while IFS= read -r line; do
      ip=$(eff_ip "$line")
      c=$(country_for "$ip")
      counts["${c:-Unknown}"]=$((${counts["${c:-Unknown}"]:-0} + 1))
    done
    for country in "${!counts[@]}"; do
      printf "%-40s %8d\n" "$country" "${counts[$country]}"
    done | sort -k2 -nr
    ;;

  detail)
    target="${2:-}"
    if [ -z "$target" ]; then
      echo "Usage: $0 detail <ip>"
      exit 1
    fi
    echo "IP: $target  |  Country: $(country_for "$target")"
    echo "---"
    { grep -F "$target" || true; } | while IFS= read -r line; do
      ts=$(echo "$line" | awk -F'[][]' '{print $2}' | cut -d' ' -f1)
      method=$(echo "$line" | awk '{print $6}' | tr -d '"')
      path=$(echo "$line" | awk '{print $7}')
      status=$(echo "$line" | awk '{print $9}')
      echo "[$ts] $method $path → $status"
    done
    ;;

  *)
    echo "Usage: cat access.log | $0 [countries|detail <ip>]"
    ;;
esac
