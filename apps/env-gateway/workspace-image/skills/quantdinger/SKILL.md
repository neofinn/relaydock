---
name: quantdinger
description: QuantDinger, the open-source quant trading platform (AI research, Python strategies, backtests, paper trading) installed on the user's server from Settings → Servers → Apps. Use it to publish QuantDinger at a domain, check it, read its logs, connect its MCP server, or when the user asks about trading backtests on their own server.
---

# QuantDinger on the user's server

The user installs it and switches it on or off in **Settings → Servers → Apps on this server**; don't install it
another way. It lives in `/opt/quantdinger` (prebuilt images from GHCR, Apache-2.0; the name and logo are
QuantDinger's trademarks, so never rebrand it).

How it was installed (don't undo this without the user asking):
- Compose project `quantdinger`: `cd /opt/quantdinger && docker compose -p quantdinger -f docker-compose.yml ps`.
- **Live trading is off** (`LIVE_TRADING_ENABLED=false`, `AGENT_LIVE_TRADING_ENABLED=false` in `.env`). It's paper
  trading only. Real orders need the user's broker choice and their explicit approval: never switch these on yourself.
- Ports, kept clear of RelayDock's: web UI on the Docker bridge `172.17.0.1:18888` (mobile H5 `:18889`), API
  `127.0.0.1:15000`, Postgres `127.0.0.1:15432`, Redis `127.0.0.1:16379`, Kafka `127.0.0.1:29192`.
- Login: user `quantdinger`; the password is in `.env` (`ADMIN_PASSWORD`). Tell the user to read it in the
  Terminal with `grep ADMIN_PASSWORD /opt/quantdinger/.env`; never print it in the chat.
- The app's own background jobs write `/opt/quantdinger/.relaydock.log` (install / on / off progress).

## Publish it at a domain
1. The user (or Claude) adds a DNS A record, e.g. `quant.<domain>` → the server's IP.
2. Add a Caddy site: `quant.<domain> { reverse_proxy 172.17.0.1:18888 }`. Works for Caddy on the host and for
   RelayDock's `caddy` container (172.17.0.1 is the Docker bridge). Back up the Caddyfile, validate, reload,
   then `curl -sI https://quant.<domain>/`.
3. Set `FRONTEND_URL=https://quant.<domain>` in `.env` and run `docker compose -p quantdinger -f docker-compose.yml up -d`.

## Problems
- Memory: it needs about 4 GB while on. Check `free -h` first. If RelayDock gets slow, tell the user they can switch
  QuantDinger off (it keeps its data).
- Backend not healthy: `docker compose -p quantdinger -f docker-compose.yml logs --tail 80 backend`.
- Upgrades: the user taps Install again (it pulls new images and keeps `.env` and the data).

## Use it from the team
QuantDinger has an MCP server and an Agent Gateway (`/api/agent/v1`). The user creates a **paper-only** token in
QuantDinger (AI Research → My Agent / MCP / CLI) and adds it as an API connection in RelayDock (Settings → APIs).
The trading bots can then run backtests and paper trades. Load the quant-models skill for the modelling rules.
