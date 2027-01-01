from dataclasses import replace

import httpx

from .test_webapp import make_client


async def test_manager_runs_on_the_chosen_model(team, fake):
    chat = "web"
    fake.script("You are the Manager", ("default model here", []))
    await team.handle(chat, "hi")
    await team.store.set_chat_model(chat, "fake:big")
    fake.script("You are the Manager", ("big model here", []))
    seen = []
    orig = team.gateway.complete

    async def spy(model, system, messages, tools):
        seen.append(model)
        return await orig(model, system, messages, tools)

    team.gateway.complete = spy
    assert await team.handle(chat, "hello") == "big model here"
    assert seen == ["fake:big"]
    # Another chat keeps the default.
    assert await team.store.chat_model("web:team:sales") == ""


async def test_openclaw_as_the_manager(team, monkeypatch):
    team.settings = replace(team.settings, openclaw_url="https://claw.example", openclaw_token="t", block_private_urls=False)
    await team.store.set_chat_model("web", "openclaw")
    sent = {}

    async def fake_post(self, url, json=None, headers=None):
        sent.update(url=url, body=json, auth=headers["Authorization"])
        return httpx.Response(200, json={"choices": [{"message": {"content": "OpenClaw here."}}]}, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    reply = await team.handle("web", "what's on my calendar?", images=[{"media_type": "image/png", "data": "QUJD"}])
    assert reply == "OpenClaw here."
    assert sent["url"] == "https://claw.example/v1/chat/completions"
    assert sent["auth"] == "Bearer t"
    assert sent["body"]["user"] == "myops:chat:web"
    last = sent["body"]["messages"][-1]["content"]
    assert last[0]["image_url"]["url"] == "data:image/png;base64,QUJD" and last[1]["text"] == "what's on my calendar?"
    # Saved like any Manager reply.
    assert (await team.store.recent_chat("web", 2))[-1] == ("assistant", "OpenClaw here.")


async def test_openclaw_manager_not_connected_says_so(team):
    await team.store.set_chat_model("web", "openclaw")
    assert "OpenClaw couldn't answer" in await team.handle("web", "hi")


def test_chat_model_api(tmp_path):
    client, fake = make_client(tmp_path)
    with client:
        assert client.get("/api/chat/model").json() == {"model": "", "effort": "", "openclaw": False}
        assert client.post("/api/chat/model", json={"model": "relaydock:abc/gpt-5"}).json()["ok"]
        assert client.post("/api/chat/model", json={"effort": "high"}).json()["ok"]  # model stays
        assert client.get("/api/chat/model").json() == {"model": "relaydock:abc/gpt-5", "effort": "high", "openclaw": False}
        assert client.post("/api/chat/model", json={"effort": "extreme"}).status_code == 422
        assert client.post("/api/chat/model", json={"model": "relaydock:x?effort=max"}).status_code == 422
        assert client.post("/api/chat/model", json={"model": "openclaw"}).status_code == 409  # not connected
        assert client.post("/api/chat/model", json={"model": "evil:x"}).status_code == 422
        client.post("/api/teams", json={"name": "Sales"})
        client.post("/api/teams/members", json={"team": "Sales", "bot": "scout"})
        client.post("/api/teams/deploy", json={"name": "Sales"})
        assert client.get("/api/chat/model", params={"team": "Sales"}).json()["model"] == ""


async def test_effort_rides_on_the_relaydock_model(team, fake):
    seen = []

    async def spy(model, system, messages, tools):
        seen.append(model)
        from salesbot.llm.base import LLMResponse, Message
        return LLMResponse(Message(role="assistant", text="ok"))

    team.gateway.complete = spy
    await team.store.set_chat_model("web", "relaydock:abc/gpt-5")
    await team.store.set_chat_effort("web", "high")
    await team.handle("web", "hi")
    assert seen[-1] == "relaydock:abc/gpt-5?effort=high"
    await team.store.set_chat_model("web", "")
    team.settings = replace(team.settings, default_model="relaydock")
    await team.handle("web", "hi")
    assert seen[-1] == "relaydock:?effort=high"
    # Not a RelayDock model: no effort suffix.
    team.settings = replace(team.settings, default_model="fake:test")
    await team.handle("web", "hi")
    assert seen[-1] == "fake:test"
