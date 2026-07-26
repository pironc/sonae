#!/usr/bin/env bash
# Live traffic monitoring for sonae.io. Run anywhere (VM, laptop) —
# pulls the access log from the proxy Docker container.
#
# Usage:
#   bash scripts/monitor-traffic.sh           # live tail
#   bash scripts/monitor-traffic.sh top       # top 10 IPs
#   bash scripts/monitor-traffic.sh geo       # countries (needs geoip-bin)
set -euo pipefail

LOGS_CMD="docker compose exec -T proxy cat /var/log/nginx/access.log"
TAIL_CMD="docker compose logs -f proxy"

cmd="${1:-live}"

case "$cmd" in
  live)
    echo "Live access log — Ctrl+C to stop"
    $TAIL_CMD
    ;;

  top)
    echo "Top 10 IPs by request count:"
    $LOGS_CMD | awk '{print $1}' | sort | uniq -c | sort -nr | head -n 10
    ;;

  geo)
    if command -v geoiplookup &>/dev/null; then
      echo "Countries by unique IP:"
      $LOGS_CMD | awk '{print $1}' | sort -u | while read -r ip; do
        geoiplookup "$ip" 2>/dev/null | awk -F': ' '{print $2}' | cut -d',' -f1
      done | sort | uniq -c | sort -nr
    else
      echo "Install geoip-bin: sudo apt install geoip-bin geoip-database"
    fi
    ;;

  *)
    echo "Usage: $0 [live|top|geo]"
    ;;
esac
