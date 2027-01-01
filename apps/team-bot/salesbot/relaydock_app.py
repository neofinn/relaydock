"""The team packaged with RelayDock: one private team per RelayDock user, behind RelayDock.

RelayDock signs users in and forwards their requests here with the shared secret and the user's id
(``Authorization: Bearer <RD_TEAMBOT_SECRET>``, ``X-RelayDock-User: <uuid>``). Each user gets their own
team and data under ``<data dir>/users/<id>``, and the team's models and connections are that user's
RelayDock ones (see ``llm/relaydock_provider.py`` and ``tools/relaydock.py``). This service is only
reachable on RelayDock's private network.
"""

from __future__ import annotations

import asyncio
import dataclasses
import hmac
import json
import logging
import os
import re
from typing import Any

from .agents import Team
from .config import Settings, pick_default_model
from .llm import LLMGateway
from .store import Store
from .webapp import create_app

log = logging.getLogger(__name__)
USER_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def user_settings(base: Settings, user: str, owner: bool = False) -> Settings:
    bundled = {}
    if not owner and base.openclaw_trusted_url:
        # The OpenClaw bundled with RelayDock is the owner's agent: other members bring their own.
        bundled = {"openclaw_trusted_url": ""}
        if base.openclaw_url == base.openclaw_trusted_url:
            bundled |= {"openclaw_url": "", "openclaw_token": ""}
    s = dataclasses.replace(
        base,
        data_dir=os.path.join(base.data_dir, "users", user),
        relaydock_user=user,
        web_token="",  # RelayDock is the front door
        # Users bring their own OpenClaw address: keep it off the server's private network.
        block_private_urls=os.environ.get("TEAMBOT_ALLOW_PRIVATE_URLS", "") != "1",
        **bundled,
    )
    if base.default_model_auto:
        s.default_model = pick_default_model(s)
    return s


class RelayDockTeams:
    """ASGI app that routes each request to the user's own team web app."""

    def __init__(self, base: Settings) -> None:
        if not base.relaydock_secret:
            raise SystemExit("Set RD_TEAMBOT_SECRET (shared with RelayDock).")
        self.base = base
        self.apps: dict[str, Any] = {}
        self.teams: dict[str, Team] = {}
        self.lock = asyncio.Lock()

    async def app_for(self, user: str, owner: bool = False) -> Any:
        if user in self.apps:
            return self.apps[user]
        async with self.lock:
            if user not in self.apps:
                settings = user_settings(self.base, user, owner)
                os.makedirs(settings.data_dir, exist_ok=True)
                team = Team(settings, Store(os.path.join(settings.data_dir, "salesbot.db")), LLMGateway(settings))
                await team.store.open()
                await team.load_settings()
                self.teams[user] = team
                self.apps[user] = create_app(team)
        return self.apps[user]

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] == "lifespan":
            while True:
                msg = await receive()
                if msg["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif msg["type"] == "lifespan.shutdown":
                    for team in self.teams.values():
                        await team.store.close()
                    await send({"type": "lifespan.shutdown.complete"})
                    return
        if scope["type"] != "http":
            return
        if scope["path"] == "/healthz":
            return await _json(send, 200, {"status": "ok"})
        headers = {k.decode().lower(): v.decode() for k, v in scope.get("headers", [])}
        supplied = headers.get("authorization", "").removeprefix("Bearer ")
        if not hmac.compare_digest(supplied.encode(), self.base.relaydock_secret.encode()):
            return await _json(send, 401, {"detail": "Not authorized"})
        user = headers.get("x-relaydock-user", "").lower()
        if not USER_RE.match(user):
            return await _json(send, 400, {"detail": "Missing user"})
        app = await self.app_for(user, headers.get("x-relaydock-owner") == "1")
        await app(scope, receive, send)


async def _json(send: Any, status: int, body: dict[str, Any]) -> None:
    data = json.dumps(body).encode()
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"application/json")]})
    await send({"type": "http.response.body", "body": data})


def serve(base: Settings) -> None:
    import uvicorn

    uvicorn.run(RelayDockTeams(base), host=base.web_host, port=base.web_port)
