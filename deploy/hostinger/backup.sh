#!/usr/bin/env bash
# Dump the database to ./backups (keep .env safe separately: it holds the encryption key).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p backups
f="backups/relaydock-$(date +%Y%m%d-%H%M%S).sql.gz"
docker compose exec -T db pg_dump -U relaydock relaydock | gzip > "$f"
chmod 600 "$f"
echo "wrote $f"
