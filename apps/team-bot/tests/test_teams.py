from salesbot.store import AgentSpec

from .test_webapp import make_client

WORKER_PROMPT = "You are LeadBot. Research companies and record them as leads in the CRM, then report back."


async def test_teams_hold_core_staff_and_hired_bots(team):
    await team.store.add_agent(AgentSpec("leadbot", "Lead researcher", WORKER_PROMPT, "fake:test", []))
    assert await team.add_team("Sales", "Find and close deals") == "Team Sales created. Put bots on it with assign_to_team or in the Bots tab."
    # Core staff count: they were left out of the team list before.
    assert await team.add_to_team("sales", "scout") == "scout is now on the Sales team."
    assert await team.add_to_team("Sales", "leadbot") == "leadbot is now on the Sales team."
    assert "already" in await team.add_to_team("Sales", "scout")
    assert "No bot called" in await team.add_to_team("Sales", "ghost")
    sales = next(t for t in await team.teams() if t["name"] == "Sales")
    assert sales == {"name": "Sales", "description": "Find and close deals", "members": ["scout", "leadbot"], "builtin": False}


async def test_a_bot_can_be_on_several_teams(team):
    await team.add_team("Sales")
    await team.add_team("Support")
    await team.add_to_team("Sales", "scribe")
    await team.add_to_team("Support", "scribe")
    own = {t["name"]: t["members"] for t in await team.teams() if not t["builtin"]}
    assert own == {"Sales": ["scribe"], "Support": ["scribe"]}
    assert await team.remove_from_team("Sales", "scribe") == "scribe is off the Sales team."
    own = {t["name"]: t["members"] for t in await team.teams() if not t["builtin"]}
    assert own == {"Sales": [], "Support": ["scribe"]}


async def test_team_names_and_builtin_teams(team):
    assert "already a team" in await team.add_team("research")  # built-in, any case
    assert "2-32 characters" in await team.add_team("x")
    assert "2-32 characters" in await team.add_team("<b>bad</b>")
    assert "built-in" in await team.add_to_team("Research", "manager")
    assert "built-in" in await team.delete_team("Leadership")
    await team.add_team("Sales")
    assert "already a team" in await team.add_team("SALES")
    assert await team.delete_team("sales") == "Team Sales deleted. Its bots are still on staff."
    assert [t["name"] for t in await team.teams() if not t["builtin"]] == []


async def test_retired_bots_leave_their_teams(team):
    await team.store.add_agent(AgentSpec("leadbot", "Lead researcher", WORKER_PROMPT, "fake:test", []))
    await team.add_team("Sales")
    await team.add_to_team("Sales", "leadbot")
    await team.fire("leadbot")
    assert [t["members"] for t in await team.teams() if t["name"] == "Sales"] == [[]]


async def test_manager_tools_for_teams(team, fake):
    fake.script(
        "the Manager",
        ("", [("add_team", {"name": "Sales", "description": "Deals"})]),
        ("", [("assign_to_team", {"team": "Sales", "bot_name": "scout"})]),
        ("", [("list_teams", {})]),
        ("Made the Sales team with the Scout on it.", []),
    )
    assert await team.handle("chat1", "Make a Sales team and put the scout on it") == "Made the Sales team with the Scout on it."
    summary = await team.teams_summary()
    assert "- Sales — Deals: scout" in summary
    assert "- Research (built-in): git_hunter, scout" in summary


def test_teams_api(tmp_path):
    client, _ = make_client(tmp_path)
    with client:
        _teams_api(client)


def _teams_api(client):
    assert client.post("/api/teams", json={"name": "Sales Team", "description": "Deals"}).json()["result"].startswith("Team Sales Team created")
    assert client.post("/api/teams/members", json={"team": "Sales Team", "bot": "hr"}).json()["result"] == "hr is now on the Sales Team team."
    own = [t for t in client.get("/api/teams").json() if not t["builtin"]]
    assert own == [{"name": "Sales Team", "description": "Deals", "members": ["hr"], "builtin": False}]
    assert "off the" in client.post("/api/teams/members/remove", json={"team": "Sales Team", "bot": "hr"}).json()["result"]
    assert "deleted" in client.post("/api/teams/delete", json={"name": "Sales Team"}).json()["result"]
    assert client.post("/api/teams", json={"name": "x" * 100}).status_code == 422
