#!/usr/bin/env bash
# One-shot installer for an Ubuntu 22.04/24.04 VPS (XiteNodes, Hostinger, or any other provider).
# Run from deploy/hostinger:   sudo ./install.sh
#
# Unattended:  sudo ./install.sh --domain relay.example.com --yes
#   --domain D   use D instead of asking (only used when .env doesn't exist yet)
#   --yes        don't ask questions: continue past DNS warnings, add swap on small VPSes,
#                and add the site to an existing Caddy (backed up, validated, rolled back on error)
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m  %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }
port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

ARG_DOMAIN=""; YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) ARG_DOMAIN="${2:-}"; shift 2 ;;
    --domain=*) ARG_DOMAIN="${1#*=}"; shift ;;
    -y|--yes) YES=1; shift ;;
    *) die "unknown option: $1" ;;
  esac
done
confirm() { [ "$YES" = 1 ] && return 0; read -rp "  $1 [y/N] " a; [ "$a" = "y" ]; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo ./install.sh)"

if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker Engine"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || die "docker compose plugin missing (apt-get install docker-compose-plugin)"

# Small plans (KVM 1) get swap so builds and environments don't get OOM-killed.
MEM_MB=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
SWAP_MB=$(awk '/SwapTotal/{print int($2/1024)}' /proc/meminfo)
if [ "$MEM_MB" -lt 6000 ] && [ "$SWAP_MB" -lt 1024 ] && [ ! -e /swapfile ]; then
  if confirm "This VPS has ${MEM_MB} MB of memory and no swap. Add a 2 GB swap file?"; then
    say "Adding a 2 GB swap file"
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

if [ ! -f .env ]; then
  say "Creating .env"
  DOMAIN="$ARG_DOMAIN"
  [ -n "$DOMAIN" ] || read -rp "Domain for RelayDock (e.g. relaydock.example.com): " DOMAIN
  [ -n "$DOMAIN" ] || die "domain is required"
  cp .env.example .env
  chmod 600 .env
  sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
  sed -i "s|^RELAYDOCK_MASTER_KEY=.*|RELAYDOCK_MASTER_KEY=$(openssl rand -base64 32)|" .env
  sed -i "s|^RD_GATEWAY_SECRET=.*|RD_GATEWAY_SECRET=$(openssl rand -hex 32)|" .env
  sed -i "s|^RD_TECHNICIAN_TOKEN=.*|RD_TECHNICIAN_TOKEN=$(openssl rand -hex 32)|" .env
  # Something else already serving 80/443 (Caddy, nginx, Traefik, ...)? Then run behind it.
  if port_in_use 80 || port_in_use 443; then
    say "Ports 80/443 are already in use: RelayDock will run behind your existing web server"
    sed -i "s|^COMPOSE_PROFILES=.*|COMPOSE_PROFILES=|" .env
  fi
fi
# Installs from before the AI technician: give technician.sh its token.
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
set -a; . ./.env; set +a
BUNDLED=0; case ",${COMPOSE_PROFILES:-}," in *,bundled-proxy,*) BUNDLED=1 ;; esac
WEB_PORT=${WEB_PORT:-3100}

say "Checking DNS for ${DOMAIN}"
PUBLIC_IP=$(curl -fsS4 -m 10 https://api.ipify.org || true)
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)
if [ -n "$PUBLIC_IP" ] && [ "$DNS_IP" != "$PUBLIC_IP" ]; then
  warn "${DOMAIN} resolves to '${DNS_IP:-nothing}', this VPS is ${PUBLIC_IP}."
  warn "Point an A record for ${DOMAIN} at ${PUBLIC_IP} in your DNS, otherwise HTTPS certificates will fail."
  confirm "Continue anyway?" || exit 1
fi

if [ "$BUNDLED" = 1 ] && command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  say "Opening ports 80/443 in ufw"
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
fi

. ./images.sh
if from_source; then
  say "Building images and starting containers (first build takes a few minutes)"
  compose up -d --build
else
  say "Downloading RelayDock (ready-built images) and starting containers"
  # shellcheck disable=SC2046
  pull_images web env-gateway workspace team-bot $(profile_images)
  compose up -d
fi

say "Waiting for the web app"
for _ in $(seq 1 60); do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' relaydock-web-1 2>/dev/null)" = "healthy" ]; then break; fi
  sleep 3
done
docker compose ps

# The technician: a systemd timer that runs technician.sh every 5 minutes (restarts, HTTPS, disk, backups).
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  say "Installing the RelayDock technician (every 5 minutes)"
  cat > /etc/systemd/system/relaydock-technician.service <<UNIT
[Unit]
Description=RelayDock technician (health checks, restarts, backups)
After=docker.service
[Service]
Type=oneshot
ExecStart=$(pwd)/technician.sh
UNIT
  cat > /etc/systemd/system/relaydock-technician.timer <<UNIT
[Unit]
Description=Run the RelayDock technician every 5 minutes
[Timer]
OnBootSec=3min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload && systemctl enable --now relaydock-technician.timer >/dev/null 2>&1 \
    && echo "  Enabled. See what it did with: ./technician.sh status"
fi

# ---------------------------------------------------------------------------------------------
# Behind an existing web server: route ${DOMAIN} to RelayDock.
# ---------------------------------------------------------------------------------------------
PROXY_DONE=0
if [ "$BUNDLED" = 0 ]; then
  PROXY_CT=$(docker ps --filter publish=443 --format '{{.Names}}' | grep -v '^relaydock-' | head -1 || true)
  # Caddy with network_mode: host publishes nothing; find it by image instead.
  [ -n "$PROXY_CT" ] || PROXY_CT=$(docker ps --format '{{.Names}} {{.Image}}' | awk '$1 !~ /^relaydock-/ && $2 ~ /caddy/ {print $1; exit}')
  UPSTREAM="127.0.0.1:${WEB_PORT}"
  if [ -n "$PROXY_CT" ] && [ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$PROXY_CT")" != "host" ]; then
    # A proxy in a container can't see the host's 127.0.0.1: put it on RelayDock's edge network.
    docker network connect relaydock_edge "$PROXY_CT" 2>/dev/null || true
    UPSTREAM="relaydock-web-1:3000"
    echo "  Connected proxy container '${PROXY_CT}' to the relaydock_edge network."
  fi
  BLOCK=$(printf '\n# RelayDock (added by deploy/hostinger/install.sh)\n%s {\n\tencode zstd gzip\n\treverse_proxy %s {\n\t\tflush_interval -1\n\t}\n}\n' "$DOMAIN" "$UPSTREAM")

  # Locate a Caddyfile we can edit: Caddy in a container (bind-mounted file or /etc/caddy dir), or on the host.
  CADDYFILE=""; CADDY_RUN=""
  if [ -n "$PROXY_CT" ] && docker exec "$PROXY_CT" caddy version >/dev/null 2>&1; then
    SRC=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}' "$PROXY_CT")
    [ -n "$SRC" ] || { D=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy"}}{{.Source}}{{end}}{{end}}' "$PROXY_CT"); [ -n "$D" ] && SRC="$D/Caddyfile"; }
    if [ -n "$SRC" ] && [ -f "$SRC" ]; then CADDYFILE="$SRC"; CADDY_RUN="docker exec $PROXY_CT caddy"; fi
  elif [ -z "$PROXY_CT" ] && command -v caddy >/dev/null 2>&1 && [ -f /etc/caddy/Caddyfile ]; then
    CADDYFILE=/etc/caddy/Caddyfile; CADDY_RUN="caddy"
  fi

  if [ -n "$CADDYFILE" ] && grep -qE "^[[:space:]]*(https?://)?${DOMAIN//./\\.}([[:space:]:,{]|$)" "$CADDYFILE"; then
    echo "  ${CADDYFILE} already has a site for ${DOMAIN}; leaving it as is."
    PROXY_DONE=1
  elif [ -n "$CADDYFILE" ] && confirm "Add ${DOMAIN} to your existing Caddy (${CADDYFILE})?"; then
    say "Adding ${DOMAIN} to ${CADDYFILE}"
    BACKUP="${CADDYFILE}.bak.$(date +%Y%m%d%H%M%S)"
    cp -p "$CADDYFILE" "$BACKUP"
    # Append in place (keeps the inode, so single-file bind mounts see the change).
    printf '%s\n' "$BLOCK" >> "$CADDYFILE"
    if $CADDY_RUN validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 \
       && $CADDY_RUN reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
      echo "  Done. Previous Caddyfile saved as ${BACKUP}"
      PROXY_DONE=1
    else
      cat "$BACKUP" > "$CADDYFILE"
      warn "Caddy rejected the new config; restored the original Caddyfile. Nothing changed."
    fi
  fi

  if [ "$PROXY_DONE" = 0 ]; then
    cat <<MSG

Your existing web server must forward ${DOMAIN} to RelayDock. For Caddy, add this site block
and reload it:
${BLOCK}
For nginx: proxy_pass http://${UPSTREAM}; with proxy_buffering off; (chat uses streaming responses).
MSG
  else
    say "Checking https://${DOMAIN}"
    UP=0
    for _ in $(seq 1 20); do
      if curl -fsS -m 10 -o /dev/null "https://${DOMAIN}/api/auth/state" 2>/dev/null; then UP=1; break; fi
      sleep 3
    done
    if [ "$UP" = 1 ]; then echo "  https://${DOMAIN} is up."; else warn "Not reachable yet (the certificate may still be issuing). Check: docker logs ${PROXY_CT:-caddy}"; fi
  fi
fi

cat <<MSG

RelayDock is starting at https://${DOMAIN}

1. Open it in Safari on your iPhone, create the owner account, then Share > Add to Home Screen.
2. The VPS environment gateway ("This VPS") is added to the owner account automatically.
3. Add a model provider (Anthropic key or OpenAI-compatible URL/key/model), GitHub and MCP as needed.

Back up deploy/hostinger/.env (it holds RELAYDOCK_MASTER_KEY). Update later with: ./update.sh
MSG
