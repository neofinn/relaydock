"""The Scout: core staff that researches the live web with the owner's OpenClaw."""

from __future__ import annotations

import httpx
import pytest

from salesbot.config import Settings
from salesbot.relaydock_app import user_settings
from salesbot.tools import CATALOG, ToolContext, ToolError


async def test_manager_hands_research_to_the_scout(team, fake):
    fake.script("the Manager", ("", [("ask_scout", {"request": "Find 3 bakeries in Pune"})]), ("The Scout found 3 bakeries.", []))
    fake.script("the Scout of MyOps", ("1. Sweet Spot (https://example.com/sweet)", []))
    reply = await team.handle("c1", "find bakeries in pune")
    assert reply == "The Scout found 3 bakeries."
    scout_call = next(c for c in fake.calls if "the Scout of MyOps" in c[0])
    assert "crm_add_lead" in scout_call[2] and "web_search" in scout_call[2]
    assert "openclaw_browse" not in scout_call[2]  # not connected


async def test_scout_browses_with_openclaw_when_connected(team):
    team.settings.openclaw_url, team.settings.openclaw_token = "https://claw.example.com", "tok"
    assert list(team.scout().tools)[0] == "openclaw_browse"


def test_scout_is_core_staff():
    from salesbot.agents.team import STAFF, TEAMS

    assert "scout" in STAFF and "scout" in TEAMS["Research"]


async def test_private_openclaw_address_is_refused_when_blocked(monkeypatch):
    async def fake_post(self, url, json=None, headers=None):  # must never be reached
        raise AssertionError("posted to a private address")

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    s = Settings(openclaw_url="http://127.0.0.1:18789", openclaw_token="t", block_private_urls=True)
    with pytest.raises(ToolError, match="private"):
        await CATALOG["openclaw_browse"].handler({"task": "x"}, ToolContext(s, None, "scout"))


def test_relaydock_teams_block_private_addresses(tmp_path, monkeypatch):
    monkeypatch.delenv("TEAMBOT_ALLOW_PRIVATE_URLS", raising=False)
    base = Settings(data_dir=str(tmp_path), relaydock_url="http://web:3000", relaydock_secret="s")
    assert user_settings(base, "11111111-1111-4111-8111-111111111111").block_private_urls is True
    monkeypatch.setenv("TEAMBOT_ALLOW_PRIVATE_URLS", "1")
    assert user_settings(base, "11111111-1111-4111-8111-111111111111").block_private_urls is False
