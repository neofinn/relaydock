"""RelayDock provider: model calls go through the RelayDock app this team is packaged with.

RelayDock holds the owner's AI connections (Settings → Models). The team never sees those keys:
it sends provider-neutral messages and tools to RelayDock's internal team bridge, which runs one
model turn with the owner's chosen model and returns the reply.

Model refs: ``relaydock`` (the owner's default model in RelayDock), ``relaydock:<model>`` (a model
any of the owner's RelayDock APIs offers) or ``relaydock:<provider id>/<model>``.
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

import httpx

from .base import LLMError, LLMResponse, Message, ToolCall, ToolSpec

TIMEOUT = httpx.Timeout(connect=10, read=600, write=60, pool=10)


def bridge_headers(secret: str, user: str) -> dict[str, str]:
    return {"authorization": f"Bearer {secret}", "x-relaydock-user": user}


def _message(m: Message) -> dict[str, Any]:
    out: dict[str, Any] = {"role": m.role, "text": m.text}
    if m.tool_calls:
        out["tool_calls"] = [asdict(c) for c in m.tool_calls]
    if m.tool_results:
        out["tool_results"] = [asdict(r) for r in m.tool_results]
    if m.images:
        out["images"] = m.images
    # Native assistant turns from RelayDock are replayed as-is (keeps thinking blocks with their model).
    if m.raw_provider == "relaydock" and m.raw is not None:
        out["raw"] = m.raw
    return out


class RelayDockProvider:
    name = "relaydock"

    def __init__(self, url: str, secret: str, user: str) -> None:
        if not (url and secret and user):
            raise LLMError("RelayDock is not connected (missing RELAYDOCK_URL, RD_TEAMBOT_SECRET or user).")
        self.url = url.rstrip("/")
        self.headers = bridge_headers(secret, user)

    async def complete(self, model: str, system: str, messages: list[Message], tools: list[ToolSpec]) -> LLMResponse:
        body = {
            "model": model or None,
            "system": system,
            "messages": [_message(m) for m in messages],
            "tools": [asdict(t) for t in tools],
        }
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT) as client:
                resp = await client.post(f"{self.url}/api/internal/team/complete", json=body, headers=self.headers)
        except httpx.HTTPError as exc:
            raise LLMError(f"RelayDock unreachable: {exc}") from exc
        data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
        if resp.status_code >= 400 or not data.get("ok", False):
            raise LLMError(f"RelayDock model call failed: {data.get('error') or resp.text[:300]}")
        calls = [ToolCall(c["id"], c["name"], c.get("arguments") or {}) for c in data.get("tool_calls", [])]
        msg = Message("assistant", data.get("text", ""), tool_calls=calls, raw=data.get("raw"), raw_provider="relaydock")
        return LLMResponse(msg, stop_reason=data.get("stop", "end_turn"))
