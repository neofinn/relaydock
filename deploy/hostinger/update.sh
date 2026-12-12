#!/usr/bin/env bash
# Pull the latest code and rebuild/restart the containers. Data volumes are kept.
set -euo pipefail
cd "$(dirname "$0")"
git -C ../.. pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
