---
name: openclaw
description: OpenClaw, the open-source personal AI agent with its own browser (MIT). RelayDock bundles it (the "openclaw" service, thinking with the owner's RelayDock model); use to check or fix that service, or to install a separate OpenClaw on another machine.
---
# OpenClaw: a personal AI agent with a real browser

- Repo: https://github.com/openclaw/openclaw. Docs: https://docs.openclaw.ai (Docker: /install/docker, HTTP API:
  /gateway/openai-http-api).
- A Gateway (one process, port 18789) runs the agent, its tools and a browser. The RelayDock Team's Scout sends it
  research tasks through the Gateway's OpenAI-compatible endpoint (`POST /v1/chat/completions`).

## Bundled with RelayDock (the normal case)
RelayDock on a server installed from deploy/hostinger runs OpenClaw itself: the `openclaw` service in
/opt/relaydock/docker-compose.yml. Don't install another copy there.
- It thinks with the owner's default RelayDock model (Settings → Models): its config, /opt/relaydock/openclaw.json
  (read-only, replaced by Update app), points it at `http://web:3000/api/openclaw/v1`. No model key is needed.
- The owner's Team uses it with no setup (Scout browsing, and "OpenClaw" in a team chat's Manager picker). Other
  members don't get it.
- Not published on the internet: only the team bot reaches it, on Docker's private network, with
  `OPENCLAW_GATEWAY_TOKEN` from /opt/relaydock/.env (never print it).
- Check: `cd /opt/relaydock && docker compose ps openclaw && docker compose logs --tail 40 openclaw`.
  Restart: `docker compose up -d openclaw`. Its memory and files are in the `relaydock_openclaw_data` volume.
- An older separate install in /opt/openclaw is no longer needed: `cd /opt/openclaw && docker compose down`
  (ask the owner first; it keeps its files).

## Install separately (another machine only, about 10 commands)
Do it in this order; don't survey the server first. Needs Docker with Compose v2. The prebuilt image needs no build.

```sh
# 1. Get the compose files and the setup script
git clone --depth 1 https://github.com/openclaw/openclaw.git /opt/openclaw && cd /opt/openclaw

# 2. Use the prebuilt image with Chromium (the Scout needs a browser); the setup script would otherwise build
#    locally (6 GB RAM). Keep it off the public internet and turn off its auto-update.
export OPENCLAW_IMAGE=ghcr.io/openclaw/openclaw:latest-browser
```
3. Write .env with a fresh Gateway token, then let the user add their model provider key themselves: server
   commands can't see the user's saved secrets, and the key must never pass through the chat. Ask which provider
   key they want to use (the commands below use an OpenAI key) and give them this to paste into the Terminal
   (Settings → Servers → Terminal); it asks for the key without showing it:
   `read -rs -p 'OpenAI API key: ' K && echo "OPENAI_API_KEY=$K" >> /opt/openclaw/.env && unset K && echo saved`
```sh
cd /opt/openclaw
# only when .env doesn't exist yet: rewriting it would drop the key and change the token
[ -f .env ] || printf 'OPENCLAW_IMAGE=%s\nOPENCLAW_GATEWAY_PORT=127.0.0.1:18789\nOPENCLAW_NO_AUTO_UPDATE=1\nOPENCLAW_GATEWAY_TOKEN=%s\n' \
  "$OPENCLAW_IMAGE" "$(openssl rand -hex 32)" > .env && chmod 600 .env
docker compose pull openclaw-gateway openclaw-cli
# after the user says the key is saved (check without printing it: grep -c '^OPENAI_API_KEY=.' .env):
docker compose run -T --rm --no-deps --entrypoint node openclaw-gateway dist/index.js onboard --non-interactive \
  --accept-risk --skip-health --mode local --auth-choice openai-api-key --secret-input-mode ref \
  --gateway-auth token --gateway-token-ref-env OPENCLAW_GATEWAY_TOKEN --skip-channels --no-install-daemon
```
4. Turn on the OpenAI-compatible endpoint (off by default), then start the Gateway:
```sh
docker compose run -T --rm --no-deps --entrypoint node openclaw-gateway dist/index.js config set --batch-json \
  '[{"path":"gateway.mode","value":"local"},{"path":"gateway.bind","value":"lan"},{"path":"gateway.http.endpoints.chatCompletions.enabled","value":true}]'
docker compose up -d openclaw-gateway
```
   If `config set` refuses the endpoint key, edit `~/.openclaw/openclaw.json` (the config dir is mounted at
   /home/node/.openclaw in the container) to contain `gateway.http.endpoints.chatCompletions.enabled: true`, then
   `docker compose up -d openclaw-gateway` again (`restart` doesn't pick up changes).
5. Check it (expect a JSON reply):
```sh
cd /opt/openclaw && set -a && . ./.env && set +a
curl -sS http://127.0.0.1:18789/v1/models -H "Authorization: Bearer $OPENCLAW_GATEWAY_TOKEN" | head -c 400
docker compose logs --tail 30 openclaw-gateway
```

## Publish it for the Team
The Team bot refuses private addresses, so the Gateway needs its own HTTPS subdomain (e.g. `claw.<domain>`):
- DNS: an A record for the subdomain pointing at the server (the user adds it; tell them which name).
- Reverse proxy: add a site for the subdomain that proxies to the Gateway, the same way the server publishes its
  other apps (check your notebook). Caddy on the host: `reverse_proxy 127.0.0.1:18789`. If Caddy runs in a
  container (RelayDock's own `caddy` service), 127.0.0.1 is the container itself: publish OpenClaw on the Docker
  bridge instead (`OPENCLAW_GATEWAY_PORT=172.17.0.1:18789` in .env, then `docker compose up -d openclaw-gateway`)
  and proxy to `172.17.0.1:18789`. Never publish 18789 on the public interface.
- Back up the Caddyfile before editing, validate, reload, and check `curl -sI https://claw.<domain>/`.

## Connect it to the Team
Tell the user to open Team → Bots → Scout (OpenClaw) and enter the Gateway URL `https://claw.<domain>` and the
token. Show them how to read the token themselves (`grep OPENCLAW_GATEWAY_TOKEN /opt/openclaw/.env` in the
Terminal) rather than printing it in the chat. The Team sends `model: "openclaw:main"`, which OpenClaw accepts.

## Keep it safe and current
- The Gateway token is an owner-level credential: never print it in the chat, never commit it, and keep the
  Gateway behind HTTPS with token auth.
- Update: `cd /opt/openclaw && docker compose pull openclaw-gateway openclaw-cli && docker compose up -d openclaw-gateway`
  (don't rerun the setup script: it rewrites .env). Health: `docker compose run --rm openclaw-cli doctor --json`.
- Save the install path, subdomain and the update command in your notebook.
