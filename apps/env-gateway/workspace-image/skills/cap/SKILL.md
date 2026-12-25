---
name: cap
description: Cap, the open-source screen recorder (a Loom alternative) with instant share links and a studio editor. Use to set up Cap's self-hosted share server on the user's server, or to explain recording product demos, bug reports and tutorials with the Cap desktop app.
---
# Cap: screen recordings with share links

- Repo: https://github.com/CapSoftware/Cap. Site: https://cap.so
- Replaces Loom. The desktop app (macOS, Windows) records screen, camera and mic. Instant Mode uploads while
  recording and gives a link when you stop; Studio Mode records locally and opens an editor (backgrounds,
  zooms, trims, captions, export). It can import Loom videos.

## Recording
Recording happens on the user's computer with the desktop app from https://cap.so/download. RelayDock can't record
their screen. In a project you can edit exported videos with ffmpeg or the video skills.

## Self-host the share server (the server technician does this)
So that recordings and links stay on the user's own server: Cap Web, its API, database, media server and object
storage, with Docker Compose (from the README):
```sh
git clone https://github.com/CapSoftware/Cap.git /opt/cap && cd /opt/cap
docker compose up -d
docker compose logs cap-web
```
It serves on port 3000 by default: change the host port if another app uses it, publish it on its subdomain with
HTTPS, and set the public URL as the repo's self-hosting docs describe. Then in the desktop app point Cap at that
server. Read the repo's self-hosting docs before going live: the defaults are for a first test.
