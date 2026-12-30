"""The team packaged with RelayDock: model calls, connections and one team per user."""

from __future__ import annotations

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from salesbot.config import Settings
from salesbot.llm import LLMGateway, Message, ToolCall, ToolResult, ToolSpec
from salesbot.relaydock_app import RelayDockTeams
from salesbot.tools import ToolContext
from salesbot.tools.relaydock import RELAYDOCK_USE

SECRET = "bridge-secret"
USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"


@pytest.fixture
def bridge(monkeypatch):
    """A fake RelayDock bridge: records requests and answers like the real one."""
    seen: list[dict] = []
    real = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content or b"{}")
        seen.append({"path": request.url.path, "headers": dict(request.headers), "body": body})
        if request.headers.get("authorization") != f"Bearer {SECRET}":
            return httpx.Response(401, json={"error": "no"})
        if request.url.path == "/api/internal/team/complete":
            return httpx.Response(200, json={
                "ok": True, "text": "hi from relaydock", "stop": "tool_use",
                "tool_calls": [{"id": "t1", "name": "list_team", "arguments": {}}],
                "raw": {"kind": "anthropic", "assistant": {"role": "assistant", "content": []}},
            })
        if request.url.path == "/api/internal/team/tools":
            return httpx.Response(200, json={"tools": [
                {"name": "api_request", "description": "Call an API", "risk": "write", "input_schema": {"type": "object"}},
            ]})
        if request.url.path == "/api/internal/team/call":
            if body["input"].get("method", "GET") != "GET" and not body["approved"]:
                return httpx.Response(200, json={"needs_approval": True, "summary": "POST on Shop"})
            return httpx.Response(200, json={"content": f"ran {body['tool']}", "is_error": False})
        return httpx.Response(404, json={"error": "unknown"})

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    return seen


def rd_settings(tmp_path, **kw) -> Settings:
    return Settings(data_dir=str(tmp_path), relaydock_url="http://web:3000", relaydock_secret=SECRET,
                    relaydock_user=USER_A, **kw)


async def test_relaydock_provider_round_trip(bridge, tmp_path):
    gw = LLMGateway(rd_settings(tmp_path))
    assert "relaydock" in gw.available()
    history = [
        Message("user", "hello"),
        Message("assistant", "", tool_calls=[ToolCall("a", "web_search", {"q": "x"})], raw={"kind": "openai_compatible"}, raw_provider="relaydock"),
        Message("tool", tool_results=[ToolResult("a", "web_search", "found")]),
    ]
    resp = await gw.complete("relaydock", "system", history, [ToolSpec("list_team", "List", {"type": "object"})])
    assert resp.text == "hi from relaydock"
    assert resp.tool_calls[0].name == "list_team"
    assert resp.message.raw_provider == "relaydock"
    sent = bridge[-1]
    assert sent["headers"]["x-relaydock-user"] == USER_A
    assert sent["body"]["model"] is None
    assert sent["body"]["messages"][1]["raw"] == {"kind": "openai_compatible"}
    assert sent["body"]["messages"][2]["tool_results"][0]["content"] == "found"
    assert sent["body"]["tools"][0]["name"] == "list_team"


async def test_writes_wait_for_approval(bridge, tmp_path, team):
    team.settings = rd_settings(tmp_path)
    ctx = ToolContext(team.settings, team.store, "manager")
    assert await RELAYDOCK_USE.handler({"tool": "api_request", "input": {"api": "Shop", "method": "GET", "path": "/x"}}, ctx) == "ran api_request"
    queued = await RELAYDOCK_USE.handler({"tool": "api_request", "input": {"api": "Shop", "method": "POST", "path": "/x"}}, ctx)
    assert "approval" in queued
    pending = await team.store.list_pending()
    assert pending[0]["kind"] == "relaydock"
    result = await team.approve(pending[0]["id"])
    assert "ran api_request" in result
    assert bridge[-1]["body"]["approved"] is True


def test_one_private_team_per_user(tmp_path):
    base = Settings(data_dir=str(tmp_path), relaydock_url="http://web:3000", relaydock_secret=SECRET, default_model_auto=True)
    app = RelayDockTeams(base)
    with TestClient(app) as client:
        assert client.get("/healthz").json() == {"status": "ok"}
        assert client.get("/api/team").status_code == 401
        h = {"Authorization": f"Bearer {SECRET}"}
        assert client.get("/api/team", headers=h).status_code == 400
        assert client.get("/api/team", headers={**h, "X-RelayDock-User": USER_A}).json() == []
        client.get("/api/team", headers={**h, "X-RelayDock-User": USER_B})
    a, b = app.teams[USER_A], app.teams[USER_B]
    assert a.settings.data_dir != b.settings.data_dir
    assert a.settings.relaydock_user == USER_A and b.settings.relaydock_user == USER_B
    assert a.settings.default_model == "relaydock"
    assert (tmp_path / "users" / USER_A / "salesbot.db").exists()


def test_chat_keeps_working_when_the_owner_leaves(tmp_path):
    """The message is saved at once; the reply lands in the chat even though nobody waits for it."""
    import time

    from salesbot.agents import Team
    from salesbot.llm import LLMGateway
    from salesbot.store import Store
    from salesbot.webapp import create_app

    from .conftest import FakeProvider

    settings = Settings(default_model="fake:test", data_dir=str(tmp_path), auto_refine=False)
    gateway = LLMGateway(settings)
    fake = FakeProvider()
    gateway.register(fake)
    fake.script("the Manager", ("First answer.", []), ("I remember: you asked about bakeries.", []))
    team = Team(settings, Store(str(tmp_path / "t.db")), gateway)
    with TestClient(create_app(team)) as client:
        assert client.post("/api/chat/send", json={"text": "find bakeries"}).json()["working"] is True
        # The owner's message is in the chat straight away, before the answer.
        assert client.get("/api/chat/state").json()["messages"][0] == {"role": "user", "text": "find bakeries"}
        for _ in range(50):
            state = client.get("/api/chat/state").json()
            if not state["working"]:
                break
            time.sleep(0.05)
        assert [m["text"] for m in state["messages"]] == ["find bakeries", "First answer."]
        assert state["unanswered"] is False
        client.post("/api/chat/send", json={"text": "what did I ask?"})
        for _ in range(50):
            state = client.get("/api/chat/state").json()
            if not state["working"]:
                break
            time.sleep(0.05)
        assert state["messages"][-1]["text"] == "I remember: you asked about bakeries."
    # The Manager saw the earlier turns once each, and the new message once (not duplicated).
    second = fake.calls[-1][1]
    assert [m.text for m in second] == ["find bakeries", "First answer.", "what did I ask?"]


async def test_scout_browses_through_relaydock(bridge, tmp_path, team):
    from salesbot.tools.relaydock import RELAYDOCK_BROWSE

    team.settings = rd_settings(tmp_path)
    assert "browse" in team.scout().tools
    ctx = ToolContext(team.settings, team.store, "scout")
    assert await RELAYDOCK_BROWSE.handler({"action": "open", "url": "https://example.com", "ref": ""}, ctx) == "ran browser"
    assert bridge[-1]["body"] == {"tool": "browser", "input": {"action": "open", "url": "https://example.com"}, "approved": False}
