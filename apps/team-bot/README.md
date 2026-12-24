# Team bot (MyOps, packaged with RelayDock)

A personal team of AI bot employees for every RelayDock user, from the `salesbot` project
(neofinn/salesbot). You talk to the **Manager**; it delegates to bots on the team, and the
**Recruiter**, **CTO** and **HR** design, check and hire new bots when nobody fits the job. Open it in
RelayDock from the side menu: **Team**.

How it fits into RelayDock:

- **One private team per user.** RelayDock signs people in and forwards their requests to this service
  with a shared secret (`RD_TEAMBOT_SECRET`) and their user id. Each user's roster, tasks, approvals,
  contacts and notes live in `/data/users/<id>/salesbot.db`. The service is only on RelayDock's private
  network.
- **Models from RelayDock.** The team runs on the `relaydock` provider: every model call goes to
  RelayDock (`/api/internal/team/complete`), which uses the user's own models from Settings → Models.
  `relaydock` is the user's default model; `relaydock:<model>` picks another model one of their APIs offers.
- **Scout.** Core staff that researches the live web (prospects, competitors, prices, news, listings) and adds
  prospects to contacts. It browses with the user's own OpenClaw agent when connected (Team → Bots → Scout:
  Gateway URL and token), otherwise web search. Private addresses are refused (`TEAMBOT_ALLOW_PRIVATE_URLS=1` to allow).
- **Connections from RelayDock.** `relaydock_connections` lists the user's connected APIs, MCP connectors and
  GitHub as tools; `relaydock_use` runs one. Reads run straight away; changes go to the team's approval
  queue (Team → Approvals) and run once approved. Keys never leave RelayDock.

Run it on its own (outside RelayDock) as before: `python -m salesbot web`. Tests: `pip install -e '.[dev]' && pytest`.
