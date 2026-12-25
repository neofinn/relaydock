---
name: openseo
description: OpenSEO, an open-source Semrush/Ahrefs alternative (MIT) for keyword research, rank tracking, backlinks and site audits, with an MCP server for agents. Use for SEO research and audits, or to set it up on the user's server. Needs a DataForSEO account (pay per use).
---
# OpenSEO: keywords, rankings, backlinks and audits

- Repo: https://github.com/every-app/open-seo (MIT). Docs: https://openseo.so/docs
- Replaces Semrush/Ahrefs subscriptions: you bring a DataForSEO API key and pay DataForSEO only for what you use.
  Also offered hosted at openseo.so ($10/month).

## Data source
All SEO data comes from DataForSEO (https://dataforseo.com): the user needs an account; its API login and password
are the "API key". Save them in RelayDock's Connections (basic auth), never in a file in the project.
For a quick lookup you can call DataForSEO directly (read its docs with api_docs first; every call costs credits,
so tell the user before large batches).

## Self-host OpenSEO (the server technician does this)
Docker with a prebuilt image: follow https://github.com/every-app/open-seo/blob/main/docs/SELF_HOSTING_DOCKER.md.
The first visitor creates the admin account; teammates join by invitation. Publish it on a subdomain with HTTPS,
then enter the DataForSEO key in its settings. (Its "no sign-in" mode is only for a private network such as
Tailscale.)

## Use it with agents
OpenSEO exposes an MCP server (https://openseo.so/docs/mcp). Connect it in RelayDock's Connections as an MCP server
with the user's OpenSEO account, then use its tools for keyword research, rank tracking, backlinks and audits.
For marketing strategy around the data, also load the seo-audit or ai-seo skills when they are installed.
