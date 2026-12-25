---
name: chatwoot
description: Chatwoot, the open-source customer support inbox (an Intercom/Zendesk alternative, MIT). Use to set up a shared inbox for website chat, email, WhatsApp and social messages on the user's server, or to read and answer customer conversations through its API.
---
# Chatwoot: one inbox for customer messages

- Repo: https://github.com/chatwoot/chatwoot (MIT). Docs: https://www.chatwoot.com/docs
- Replaces Intercom/Zendesk. Website live chat, email, WhatsApp, Facebook, Instagram, Telegram and more in one inbox,
  with teams, labels, canned replies, automations, a help center and reports.

## Install it on the user's server (the server technician does this)
Chatwoot is a server app (Rails, Postgres, Redis, Sidekiq), about 4 GB of RAM. Project environments can't host it:
tell the user to ask the technician (Servers → the server → Technician) with "Install Chatwoot, follow its skill".

The technician, from the official Docker guide (https://www.chatwoot.com/docs/self-hosted/deployment/docker):
```sh
mkdir -p /opt/chatwoot && cd /opt/chatwoot
wget -O .env https://raw.githubusercontent.com/chatwoot/chatwoot/develop/.env.example
wget -O docker-compose.yaml https://raw.githubusercontent.com/chatwoot/chatwoot/develop/docker-compose.production.yaml
# In .env set SECRET_KEY_BASE (openssl rand -hex 64), FRONTEND_URL=https://<subdomain>, POSTGRES_PASSWORD and
# REDIS_PASSWORD (the same values in docker-compose.yaml), and the SMTP settings for email.
docker compose run --rm rails bundle exec rails db:chatwoot_prepare
docker compose up -d
```
It listens on 127.0.0.1:3000; check the compose file's port so it doesn't clash with other apps (change the host
port if needed). Publish it on its own subdomain with HTTPS through the server's reverse proxy, then open it and
create the first admin account.

## Use it from RelayDock
In Chatwoot: Profile settings → Access token. Save the URL and token as an API in RelayDock's Connections
(header `api_access_token`). Then, with the account id from the dashboard URL (`/app/accounts/<id>/...`):
- List open conversations: `GET /api/v1/accounts/<id>/conversations?status=open`
- Read one: `GET /api/v1/accounts/<id>/conversations/<conversation_id>/messages`
- Reply: `POST /api/v1/accounts/<id>/conversations/<conversation_id>/messages` with `{"content": "...", "message_type": "outgoing"}`
- Private note: the same with `"private": true`.
API reference: https://developers.chatwoot.com/api-reference

Replies reach real customers: draft them and get the user's approval before sending unless they asked you to reply.
