---
name: appflowy
description: AppFlowy, the open-source Notion alternative (docs, wikis, databases, kanban) with offline use and local AI. Use to set up the user's own AppFlowy server or to explain using AppFlowy on desktop and phone.
---
# AppFlowy: private docs, notes and project boards

- App: https://github.com/AppFlowy-IO/AppFlowy (desktop and mobile clients, AGPL-3.0). Site: https://appflowy.com
- Replaces Notion: pages, wikis, databases with grid/board/calendar views, a roadmap view, templates, offline-first,
  optional local AI models.

## Use it without a server
Install the app (https://appflowy.com/download) and work locally: no account, nothing leaves the device.

## Self-host sync for the user and their team (the server technician does this)
AppFlowy's self-hosted server now ships as official prebuilt images from
https://github.com/AppFlowy-IO/AppFlowy-SelfHost-Commercial (the older AppFlowy-Cloud repo is archived; don't build
from it). There is a free self-hosted tier; read the repo's README for its user limits first.
```sh
git clone https://github.com/AppFlowy-IO/AppFlowy-SelfHost-Commercial /opt/appflowy && cd /opt/appflowy
# Follow the README: copy the example env file, set the public URL (a subdomain with HTTPS), passwords and SMTP.
docker compose up -d
```
The stack includes its own web server: map its ports so they don't clash with RelayDock's Caddy (80/443), then
publish it on its subdomain. In the AppFlowy app: Settings → Cloud → Self-hosted, enter that URL.
