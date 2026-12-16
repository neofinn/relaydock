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
| `apps/env-gateway/workspace-image` | Environment images, running as uid 1000: `workspace` (Node 22, git, Python, build tools, ripgrep), `mobile` (adds Node 24, JDK 21, Android SDK, Capacitor and Expo CLIs) and `studio` (adds ffmpeg, Chromium, bun, HyperFrames, reanimate, Agent Reach and 60+ video and marketing skills) |
| `mobile` | RelayDock as native Android and iOS apps (Capacitor shell that opens your server) |
| `packages/shared` | Wire protocol (zod schemas), HMAC request signing, workspace path guard |
| `deploy/hostinger` | One-VPS deployment with separate containers (Caddy, web, Postgres, env gateway) + installer |
| `deploy/vps` | Gateway-only compose file + Caddyfile for split deployments |

## Features

- **Model providers in one step**: pick a service (ScaleMax is the default; also Anthropic, OpenAI, Google Gemini, xAI, OpenRouter, DeepSeek, Mistral, Groq, Together, Fireworks, Cerebras, Perplexity, Moonshot, Qwen, Z.ai, MiniMax, Cohere, NVIDIA, Hugging Face, SambaNova) and paste the key. RelayDock checks the key, lists the models it can call and picks the protocol (for ScaleMax: credit or token-pack endpoint, native Anthropic Messages for Claude models, OpenAI-compatible for the rest). A key from another service is recognised by its prefix.
- **Popular MCP servers, one tap** (Settings → MCP connectors): 46 remote servers in six groups — e.g. GitHub, Sentry, Linear, Vercel, Context7, DeepWiki, Notion, Atlassian, Supabase, Neon, Stripe, Figma. Servers with OAuth sign in through their own page (MCP authorization: dynamic client registration, PKCE, refresh tokens; tokens stored encrypted), others need no sign-in or take a token. Any other server can still be added by URL, with a token or OAuth.
- **Smart API detection** (Settings → APIs): paste a link (website, docs page or API URL) and optionally a key; RelayDock finds the OpenAPI spec or llms.txt, the base URL, how the key is sent, whether it's a model gateway, and checks the key.
- **Phone apps**: projects of kind *Phone apps* run in the `mobile` image (turn it on with `deploy/hostinger/enable-mobile.sh`, or ask the technician). Android APKs build right in the environment; iOS projects are prepared there and compiled on macOS (GitHub Actions or `eas build`), because Apple only allows that on a Mac. RelayDock itself also ships as Android/iOS apps (`mobile/`, built by the *Phone apps* workflow).
- **Video & marketing studio**: projects of kind *Video & marketing studio* run in the `studio` image (turn it on with `deploy/hostinger/enable-studio.sh`, or ask the technician). The agent gets a `use_skill` tool for the skills in `/opt/skills`: HyperFrames (videos written as HTML, rendered to MP4 locally), reanimate (clone an animation frame by frame), the 53 marketing skills (including reverse-engineer-marketing) and Agent Reach (read-only web, YouTube transcripts, Reddit, GitHub). Versions are pinned in the Dockerfile; telemetry is off and nothing is uploaded unless you ask.
- **Models**: Anthropic Messages API (default `claude-opus-5-5`, adaptive thinking with summarized reasoning, effort setting, prompt caching, server-side refusal fallbacks) or any OpenAI-compatible Chat Completions URL + key + model (OpenAI, OpenRouter, Groq, vLLM, Ollama, ...). Keys are tested by listing models, so no tokens are spent.
- **Streaming chat** with live text, reasoning, tool activity cards and command logs. Runs execute server-side, detached from the HTTP connection: if iOS suspends the PWA, reopening it replays the current turn (EventSource auto-reconnect).
- **Tools**: `list_files`, `read_file`, `write_file`, `edit_file`, `run_command`, `git_clone`, `git_push`, GitHub (`list_repos`, `read_file`, `create_pull_request`, `create_issue`) and every tool of your enabled **remote MCP connectors** (Streamable HTTP, SSE fallback).
- **Approval cards**: read-only actions run immediately; writes pause the run until you approve; destructive actions (`rm -rf`, force push, `git reset --hard`, `curl | sh`, `DROP TABLE`, MCP `destructiveHint`, ...) are flagged red and need a second tap. Denials (with an optional note) are returned to the model. Sending a new message instead of deciding denies pending actions.
- **APIs** (Settings → APIs): connect any HTTP API (your hosting provider, Scalemax, Stripe, an in-house API, ...) with a base URL, a key (Bearer, custom header, query parameter or Basic) and its docs (an OpenAPI/Swagger URL, a docs page, or pasted text). The assistant gets `api_docs` (searches the docs, with referenced schemas inlined) and `api_request` (the key is added server-side and scrubbed from responses; GET runs straight away, changes need approval, DELETE is flagged destructive). A Hostinger preset is included.
- **Server technician**: an AI chat per server (Settings → gateway → Open technician) with `server_run_command`/`server_read_file` running as root on the VPS itself through the gateway (`RD_HOST_EXEC=1`). Mode *ask* runs read-only commands and asks before changes; *auto* also runs changes and only asks for destructive ones (stopping services, deleting containers/volumes, firewall/account changes, reboots); *off* disables it. The server watchdog (`deploy/hostinger/technician.sh`) hands problems it can't fix to this chat, which diagnoses them with your model provider and connected API docs.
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

- **Server commands** (`/v1/host/exec`) are off unless the gateway runs with `RD_HOST_EXEC=1` (the Hostinger/XiteNodes kit turns it on). Each call is signed like every gateway request, starts a short-lived privileged helper that enters the host's namespaces (or chroots into the host filesystem where that isn't allowed), and is removed afterwards. The watchdog authenticates to `/api/technician/report` with `RD_TECHNICIAN_TOKEN`.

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
