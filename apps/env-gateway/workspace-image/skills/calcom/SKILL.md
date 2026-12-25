---
name: calcom
description: Cal.com scheduling, open source (the MIT self-hosted edition is published as Cal.diy), a Calendly alternative. Use to set up booking pages on the user's server, connect Google Calendar, or manage event types and bookings.
---
# Cal.com: booking pages and scheduling

- Repo: https://github.com/calcom/cal.com. Its README now describes **Cal.diy**, the fully MIT-licensed self-hosted
  edition (no license key, no Enterprise features) at https://github.com/calcom/cal.diy.
- Replaces Calendly: booking links, event types, availability, Google/Outlook calendar sync, video links,
  reminders, team round-robin.

## Install it on the user's server (the server technician does this)
Tell the user to ask the technician: "Install Cal.com, follow its skill". From the repo's Docker section
(image `calcom/cal.diy` on Docker Hub; ARM servers use the `<version>-arm` tag):
```sh
git clone --recursive https://github.com/calcom/cal.diy.git /opt/cal && cd /opt/cal
cp .env.example .env
# Required in .env: NEXTAUTH_SECRET and CALENDSO_ENCRYPTION_KEY (openssl rand -base64 32 / -base64 24),
# NEXT_PUBLIC_WEBAPP_URL=https://<subdomain>, the Postgres settings, and SMTP for emails.
docker compose up -d
```
Check the compose file's host ports (3000 is common) against apps already on the server. Publish it on its
subdomain with HTTPS through the reverse proxy, then create the first user in the web app.
Google Calendar sync needs a Google Cloud OAuth client (Calendar API) whose redirect URL is on that subdomain.

## Use it from RelayDock
Share the booking link (`https://<subdomain>/<username>/<event>`). For automation, create an API key in
Settings → Developer → API keys, save it in RelayDock's Connections (Bearer), and follow the API reference for the
version the server runs: https://cal.com/docs/api-reference. Read the docs with api_docs before calling it.
