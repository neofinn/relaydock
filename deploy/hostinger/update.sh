#!/usr/bin/env bash
# Update RelayDock: pull the latest ready-built images (or rebuild from source with RD_BUILD_FROM_SOURCE=1)
# and restart the containers. Data volumes are kept. Settings → Update app runs this too.
set -euo pipefail
cd "$(dirname "$0")"
. ./images.sh
# Installs from before COMPOSE_PROFILES existed always used the bundled Caddy: keep it that way.
grep -q '^COMPOSE_PROFILES=' .env || printf '\nCOMPOSE_PROFILES=bundled-proxy\n' >> .env
if ! grep -q '^RD_TECHNICIAN_TOKEN=.\+' .env; then
  sed -i '/^RD_TECHNICIAN_TOKEN=/d' .env
  printf '\nRD_TECHNICIAN_TOKEN=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^RD_TEAMBOT_SECRET=.\+' .env; then
  sed -i '/^RD_TEAMBOT_SECRET=/d' .env
  printf '\nRD_TEAMBOT_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env
fi
# The bundled OpenClaw: its Gateway token (the team bot uses it) and the key it calls RelayDock's model with.
for k in OPENCLAW_GATEWAY_TOKEN RD_OPENCLAW_SECRET; do
  if ! grep -q "^$k=.\+" .env; then
    sed -i "/^$k=/d" .env
    printf '\n%s=%s\n' "$k" "$(openssl rand -hex 32)" >> .env
  fi
done
if from_source; then
  git -C ../.. pull --ff-only
  compose up -d --build
else
  pull_images web
  # New deploy files (this script included) come with the new web image: switch to them first.
  if [ "${1:-}" != --kit-updated ] && refresh_kit; then
    echo "  deploy files updated"
    exec ./update.sh --kit-updated
  fi
  # shellcheck disable=SC2046
  pull_images env-gateway workspace team-bot $(profile_images)
  # OpenClaw comes from its own project's registry (about 4 GB the first time).
  compose pull -q openclaw >/dev/null 2>&1 || echo "  couldn't update OpenClaw's image; keeping the current one"
  compose up -d --remove-orphans
fi
docker image prune -f >/dev/null
compose ps
