#!/usr/bin/env bash
# One-shot installer for a Hostinger VPS (Ubuntu 22.04/24.04, ideally the "Ubuntu with Docker" template).
# Run from deploy/hostinger:   sudo ./install.sh
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo ./install.sh)"

if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker Engine"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "docker compose plugin missing (apt-get install docker-compose-plugin)"

if [ ! -f .env ]; then
  say "Creating .env"
  read -rp "Domain for RelayDock (e.g. relaydock.example.com): " DOMAIN
  [ -n "$DOMAIN" ] || die "domain is required"
  cp .env.example .env
  sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
  sed -i "s|^RELAYDOCK_MASTER_KEY=.*|RELAYDOCK_MASTER_KEY=$(openssl rand -base64 32)|" .env
  sed -i "s|^RD_GATEWAY_SECRET=.*|RD_GATEWAY_SECRET=$(openssl rand -hex 32)|" .env
  chmod 600 .env
fi
set -a; . ./.env; set +a

say "Checking DNS for ${DOMAIN}"
PUBLIC_IP=$(curl -fsS4 https://api.ipify.org || true)
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)
if [ -n "$PUBLIC_IP" ] && [ "$DNS_IP" != "$PUBLIC_IP" ]; then
  echo "  ${DOMAIN} resolves to '${DNS_IP:-nothing}', this VPS is ${PUBLIC_IP}."
  echo "  Add an A record in Hostinger DNS, otherwise HTTPS certificates will fail."
  read -rp "  Continue anyway? [y/N] " a; [ "$a" = "y" ] || exit 1
fi

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  say "Opening ports 80/443 in ufw"
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
fi

say "Building images and starting containers (first build takes a few minutes)"
docker compose up -d --build

say "Waiting for the web app"
for _ in $(seq 1 60); do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' relaydock-web-1 2>/dev/null)" = "healthy" ]; then break; fi
  sleep 3
done
docker compose ps

cat <<MSG

RelayDock is starting at https://${DOMAIN}

1. Open it in Safari on your iPhone, create the owner account, then Share > Add to Home Screen.
2. Settings > VPS environment gateways > Add:
     URL:            http://env-gateway:8787
     Shared secret:  ${RD_GATEWAY_SECRET}
3. Add a model provider (Anthropic key or OpenAI-compatible URL/key/model), GitHub and MCP as needed.

Back up deploy/hostinger/.env (it holds RELAYDOCK_MASTER_KEY). Update later with: ./update.sh
MSG
