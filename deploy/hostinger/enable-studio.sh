#!/usr/bin/env bash
# Turn on the video & marketing studio: builds the "studio" environment image (ffmpeg, Chromium, bun, uv,
# HyperFrames, reanimate, the marketing skills and Agent Reach; ~3 GB, 5-10 minutes the first time). Projects can then pick
# "relaydock/workspace-studio:latest" as their image. Run again to turn it off: ./enable-studio.sh --off
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "Run install.sh first" >&2; exit 1; }
grep -q '^COMPOSE_PROFILES=' .env || printf '\nCOMPOSE_PROFILES=\n' >> .env
cur=$(grep '^COMPOSE_PROFILES=' .env | tail -1 | cut -d= -f2-)
others=$(echo "$cur" | tr ',' '\n' | grep -vx 'studio' | grep -v '^$' | paste -sd, - || true)
if [ "${1:-}" = "--off" ]; then
  sed -i "s|^COMPOSE_PROFILES=.*|COMPOSE_PROFILES=${others}|" .env
  docker image rm relaydock/workspace-studio:latest 2>/dev/null || true
  echo "Studio image turned off."
  exit 0
fi
avail=$(df -Pk /var/lib/docker 2>/dev/null | awk 'NR==2{print int($4/1048576)}')
if [ "${avail:-99}" -lt 6 ]; then echo "Only ${avail} GB free; the studio image needs about 6 GB while building." >&2; exit 1; fi
sed -i "s|^COMPOSE_PROFILES=.*|COMPOSE_PROFILES=${others:+$others,}studio|" .env
# Let projects use the image (older .env files list only the default image).
if grep -q '^RD_ALLOWED_IMAGES=' .env; then
  grep '^RD_ALLOWED_IMAGES=' .env | grep -q 'relaydock/workspace-studio' \
    || sed -i 's|^RD_ALLOWED_IMAGES=\(.*\)|RD_ALLOWED_IMAGES=\1,relaydock/workspace-studio:latest|' .env
fi
echo "Building the studio environment image (this takes a while the first time)…"
docker compose build workspace-studio-image
docker compose up -d
echo "Done. In RelayDock: Projects → New project → Kind of project: Video & marketing studio"
