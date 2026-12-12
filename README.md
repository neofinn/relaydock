# RelayDock

An installable iPhone PWA for an AI coding and workspace assistant. Bring your own model (Anthropic Messages API or any OpenAI-compatible endpoint), connect GitHub and remote MCP servers, and let the assistant work inside **isolated Docker environments on your own VPS**. Every write or destructive action waits for your approval on a card in the chat.

```
 iPhone PWA ──HTTPS──▶ Web app + API gateway (Next.js) ──HMAC-signed HTTPS──▶ Environment Gateway (VPS)
                          │  streaming agent loop                                 │ Docker Engine API
                          │  encrypted secrets                                    ▼
                          ▼                                               rd-<project> containers
                       PostgreSQL                                          (one per project, own network + volume)
```

## What's in the repo

| Path | What it is |
|---|---|
| `apps/web` | Next.js 16 + TypeScript PWA **and** the backend API gateway (route handlers), agent runner, Postgres schema (Drizzle) |
| `apps/env-gateway` | Docker Environment Gateway for the VPS: creates/starts/stops/destroys per-project containers, streams command output, reads/writes files, clones repos |
| `apps/env-gateway/workspace-image` | Default environment image (Node 22, git, Python, build tools, ripgrep) running as uid 1000 |
| `packages/shared` | Wire protocol (zod schemas), HMAC request signing, workspace path guard |
| `deploy/hostinger` | One-VPS deployment with separate containers (Caddy, web, Postgres, env gateway) + installer |
| `deploy/vps` | Gateway-only compose file + Caddyfile for split deployments |

## Features

- **Models**: Anthropic Messages API (default `claude-opus-5-5`, adaptive thinking with summarized reasoning, effort setting, prompt caching, server-side refusal fallbacks) or any OpenAI-compatible Chat Completions URL + key + model (OpenAI, OpenRouter, Groq, vLLM, Ollama, ...). Keys are tested by listing models, so no tokens are spent.
- **Streaming chat** with live text, reasoning, tool activity cards and command logs. Runs execute server-side, detached from the HTTP connection: if iOS suspends the PWA, reopening it replays the current turn (EventSource auto-reconnect).
- **Tools**: `list_files`, `read_file`, `write_file`, `edit_file`, `run_command`, `git_clone`, `git_push`, GitHub (`list_repos`, `read_file`, `create_pull_request`, `create_issue`) and every tool of your enabled **remote MCP connectors** (Streamable HTTP, SSE fallback).
- **Approval cards**: read-only actions run immediately; writes pause the run until you approve; destructive actions (`rm -rf`, force push, `git reset --hard`, `curl | sh`, `DROP TABLE`, MCP `destructiveHint`, ...) are flagged red and need a second tap. Denials (with an optional note) are returned to the model. Sending a new message instead of deciding denies pending actions.
- **Environments**: create/start/stop/destroy per project (destroy requires typing the project name), clone repos (GitHub repo picker), a command console with streaming output, and a history of every agent and user command.
- **PWA**: manifest, iOS standalone meta, safe-area layout, offline fallback, service worker that never caches `/api`.

## Security model

- **Secrets** (provider keys, GitHub tokens, MCP tokens, gateway secrets) are encrypted with AES-256-GCM under `RELAYDOCK_MASTER_KEY`, with AAD binding each ciphertext to its user/row/kind. They are decrypted only server-side at call time and never returned to the client (only `••••last4` hints).
- **Sessions**: random 256-bit tokens in `HttpOnly`/`SameSite=Lax` cookies, stored as SHA-256 hashes; scrypt password hashes; login throttling; Origin checks on every mutating request (CSRF).
- **Gateway auth**: every request is HMAC-SHA256 signed over timestamp, nonce, method, path and body hash; 5-minute window; replayed nonces are rejected. Put the gateway behind TLS (`deploy/vps/Caddyfile`).
- **Container isolation**: one container + bridge network (inter-container traffic off) + volume per project; runs as uid 1000 with all capabilities dropped, `no-new-privileges`, PID/memory/CPU limits, image allowlist, optional gVisor (`RD_RUNTIME=runsc`). No host mounts, no Docker socket inside environments. Paths are confined to `/workspace`; commands are killed after their timeout.
- **Git credentials never enter the container image or `.git/config`**: clone/push inject an `http.extraheader` through per-process `GIT_CONFIG_*` env vars.
- **SSRF guard**: MCP, OpenAI-compatible and gateway URLs that resolve to private/loopback addresses are refused unless `RELAYDOCK_ALLOW_PRIVATE_URLS=true` (set it for single-user installs where the gateway or a local model is on a private network).
- An **audit log** records sign-ins, credential changes, environment actions, console commands and approvals.

> The gateway mounts the Docker socket, which is root-equivalent on the VPS. Treat the VPS as dedicated to RelayDock, and keep the gateway port bound to localhost behind TLS.

## Quick start (local development)

Requirements: Node 22+, PostgreSQL 16, Docker.

```bash
npm install
cp apps/web/.env.example apps/web/.env.local     # fill DATABASE_URL, RELAYDOCK_MASTER_KEY (openssl rand -base64 32)
# For local dev the gateway is on localhost, so also set RELAYDOCK_ALLOW_PRIVATE_URLS=true

# Environment Gateway (terminal 1)
docker build -t relaydock/workspace:latest apps/env-gateway/workspace-image
export RD_GATEWAY_SECRET=$(openssl rand -hex 32); echo $RD_GATEWAY_SECRET
npm run dev:gateway

# Web app (terminal 2) — migrations run automatically on start
npm run dev
```

Open http://localhost:3000, create the owner account, then in **Settings** add a model provider, the gateway (`http://127.0.0.1:8787` + the secret), and optionally GitHub and MCP connectors. Create a project, then start a chat in it.

On an iPhone: open the HTTPS URL in Safari → Share → **Add to Home Screen**.

## Production

**Hostinger VPS (recommended, all services in separate containers):** see [`deploy/hostinger/README.md`](deploy/hostinger/README.md). It runs `./install.sh`, which brings up Caddy (HTTPS), web, Postgres and the env gateway as separate containers on one VPS.

**Split deployment (app and environments on different hosts):**

**VPS (environments):**
```bash
docker build -t relaydock/workspace:latest apps/env-gateway/workspace-image
RD_GATEWAY_SECRET=$(openssl rand -hex 32) docker compose -f deploy/vps/docker-compose.yml up -d --build
caddy run --config deploy/vps/Caddyfile     # after editing the hostnames
```

**App (web + Postgres)** — anywhere, including the same VPS:
```bash
POSTGRES_PASSWORD=... RELAYDOCK_MASTER_KEY=$(openssl rand -base64 32) APP_URL=https://relaydock.example.com \
  docker compose up -d --build
```
Back up `RELAYDOCK_MASTER_KEY`: without it stored secrets cannot be decrypted.

GitHub: either paste a fine-grained personal access token in Settings, or create a GitHub OAuth App with callback `https://<APP_URL>/api/github/oauth/callback` and set `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`.

## Tests

```bash
npm test                                   # unit tests: signing, path guard, vault, passwords, SSRF ranges, command risk classifier
RD_DOCKER_TESTS=1 npm test -w @relaydock/env-gateway   # + real Docker integration (needs relaydock/workspace image)
```

End-to-end smoke test (real gateway + Docker + Postgres, scripted mock Anthropic/OpenAI/MCP servers, no API keys needed):
```bash
node apps/web/test/e2e/mocks.mjs &                       # mock model + MCP servers on :4010
# run the gateway and the web app (RELAYDOCK_ALLOW_PRIVATE_URLS=true), then:
GATEWAY_SECRET=$RD_GATEWAY_SECRET node apps/web/test/e2e/smoke.mjs
```
It covers sign-up, CSRF rejection, key redaction, gateway auth, MCP tool discovery, environment creation, a full streamed tool loop on both providers (auto-run read → approval pause → resume), double-decision rejection, the deny path, console exec as uid 1000, the Anthropic request shape, and confirmed destroy.

## Known limitations / next steps

- The live-event bus is in-process: run one web instance (or swap `apps/web/src/lib/server/agent/bus.ts` for Postgres `LISTEN/NOTIFY`/Redis).
- A server restart mid-run leaves the chat "running" until you press Stop (which resets it).
- No push notifications yet for "approval needed" while the app is closed (Web Push works for installed iOS PWAs on 16.4+).
- Per-thread "auto-approve writes" and per-project network egress policies are not implemented.
- The URL guard checks resolved addresses but is not a full DNS-rebinding defence.
