from dataclasses import replace

from salesbot.store import AgentSpec

from .test_webapp import make_client

PHOTO = {"media_type": "image/jpeg", "data": "QUJD"}


def names(agent):
    return set(agent.tools)


async def test_every_bot_gets_the_skills_library_when_relaydock_is_connected(team, fake):
    assert "use_skill" not in names(team.market_analyst())  # nothing to load skills from
    team.settings = replace(team.settings, relaydock_url="http://rd", relaydock_secret="s", relaydock_user="u")
    for bot in (team.market_analyst(), team.risk_manager(), team.paper_trader(), team.scout(), team.openclaw(),
                team.manager()):
        assert "use_skill" in names(bot), bot.name
    assert "quant-models" in team.market_analyst().spec.system_prompt
    # Hired bots too, without the owner changing their toolset.
    await team.store.add_agent(AgentSpec("analyst2", "Analyst", "You analyse NSE stocks.", "fake:test", ["web_search"]))
    fake.script("You analyse NSE stocks.", ("done", []))
    assert await team.delegate("analyst2", "Look at RELIANCE") == "done"
    assert "use_skill" in fake.calls[-1][2]


async def test_openclaw_is_a_bot_you_can_put_on_a_team(team, fake):
    await team.add_team("Nse traders")
    assert await team.add_to_team("Nse traders", "openclaw") == "openclaw is now on the Nse traders team."
    # Without the gateway it says how to connect it instead of pretending.
    assert "openclaw_browse" not in names(team.openclaw())
    team.settings = replace(team.settings, openclaw_url="https://claw.example", openclaw_token="t")
    assert "openclaw_browse" in names(team.openclaw())
    assert "ask_openclaw" in names(team.manager())


def test_photos_reach_the_manager(tmp_path):
    client, fake = make_client(tmp_path)
    with client:
        fake.script("You are the Manager", ("A candlestick chart of NIFTY.", []))
        r = client.post("/api/chat/send", json={"text": "What is this?\n\n📎 chart.jpg", "images": [PHOTO]})
        assert r.json()["working"]
        for _ in range(50):
            state = client.get("/api/chat/state").json()
            if not state["working"]:
                break
        assert state["messages"][-1]["text"] == "A candlestick chart of NIFTY."
        sent = fake.calls[-1][1][-1]
        assert sent.role == "user" and sent.images == [PHOTO]
        bad = client.post("/api/chat/send", json={"text": "x", "images": [{"media_type": "application/pdf", "data": "QQ"}]})
        assert bad.status_code == 422
