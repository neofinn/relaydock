"""RelayDock connections: the APIs and MCP connectors the owner connected in RelayDock.

The bots list what's connected with relaydock_connections, then use one with relaydock_use. Reads
run straight away; anything that changes data goes to the owner's approval queue first, like email.
Keys stay inside RelayDock: it adds them when it makes the call.
"""

from __future__ import annotations

import json
from typing import Any

import httpx

from ..llm.relaydock_provider import bridge_headers
from .base import Tool, ToolContext, ToolError, schema, string


def connected(settings: Any) -> bool:
    return bool(settings.relaydock_url and settings.relaydock_secret and settings.relaydock_user)


async def _bridge(settings: Any, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    if not connected(settings):
        raise ToolError("RelayDock is not connected.")
    headers = bridge_headers(settings.relaydock_secret, settings.relaydock_user)
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=10, read=180, write=30, pool=10)) as client:
            resp = await client.request(method, f"{settings.relaydock_url.rstrip('/')}{path}", json=body, headers=headers)
    except httpx.HTTPError as exc:
        raise ToolError(f"RelayDock unreachable: {exc}") from exc
    try:
        data = resp.json()
    except ValueError:
        data = {"error": resp.text[:300]}
    if resp.status_code >= 400:
        raise ToolError(data.get("error") or f"RelayDock error {resp.status_code}")
    return data


async def list_tools(settings: Any) -> list[dict[str, Any]]:
    return (await _bridge(settings, "GET", "/api/internal/team/tools")).get("tools", [])


async def run_tool(settings: Any, tool: str, args: dict[str, Any], approved: bool = False) -> dict[str, Any]:
    return await _bridge(settings, "POST", "/api/internal/team/call", {"tool": tool, "input": args, "approved": approved})


async def _connections(args: dict[str, Any], ctx: ToolContext) -> str:
    tools = await list_tools(ctx.settings)
    if not tools:
        return "Nothing is connected in RelayDock yet (Settings → APIs, Connectors or GitHub)."
    query = str(args.get("query") or "").lower().strip()
    if query:
        tools = [t for t in tools if query in (t["name"] + " " + t.get("description", "")).lower()]
    lines = []
    for t in tools[:60]:
        risk = "" if t.get("risk") == "read" else " (changes data: needs the owner's approval)"
        lines.append(f"- {t['name']}{risk}: {t.get('description', '')[:300]}\n  input schema: {json.dumps(t.get('input_schema', {}))[:800]}")
    more = f"\n…and {len(tools) - 60} more; pass a query to narrow." if len(tools) > 60 else ""
    return "RelayDock connection tools:\n" + "\n".join(lines) + more


async def _use(args: dict[str, Any], ctx: ToolContext) -> str:
    tool = str(args["tool"])
    raw = args.get("input")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw or "{}")
        except ValueError as exc:
            raise ToolError(f"input must be a JSON object: {exc}") from exc
    payload = {"tool": tool, "input": raw or {}}
    result = await run_tool(ctx.settings, tool, payload["input"])
    if result.get("needs_approval"):
        payload["summary"] = result.get("summary") or f"{tool} {json.dumps(payload['input'])[:200]}"
        action_id = await ctx.store.add_pending("relaydock", payload, ctx.agent_name)
        return (
            f"{payload['summary']} changes data, so it was queued for the owner's approval as action #{action_id}. "
            "It runs once the owner approves it."
        )
    prefix = "Error: " if result.get("is_error") else ""
    return prefix + str(result.get("content", ""))


async def deliver(settings: Any, payload: dict[str, Any]) -> str:
    """Run an approved RelayDock action from the queue."""
    result = await run_tool(settings, payload["tool"], payload.get("input") or {}, approved=True)
    if result.get("is_error"):
        raise ToolError(str(result.get("content", ""))[:500])
    # Skills and web pages are long; the bots need the whole playbook to follow it.
    return str(result.get("content", "Done."))[:30000]


RELAYDOCK_CONNECTIONS = Tool(
    "relaydock_connections",
    "List what RelayDock offers as tools you can use with relaydock_use, with each tool's input schema: the owner's "
    "APIs, MCP connectors and GitHub, the skills library (use_skill), a real browser (browser), memory notes "
    "(remember/forget), reading web pages (read_webpage), and making images and videos (generate_image/generate_video).",
    schema({"query": string("Optional words to filter by, e.g. 'dns' or 'github issues'")}),
    _connections,
)

RELAYDOCK_USE = Tool(
    "relaydock_use",
    "Use one of the owner's RelayDock connections (a tool name from relaydock_connections). Reads run at once; "
    "anything that changes data is queued for the owner's approval. Never put keys in the input: RelayDock adds them.",
    schema(
        {
            "tool": string("Tool name from relaydock_connections, e.g. api_request"),
            "input": {"type": "object", "description": "The tool's input, matching its input schema", "additionalProperties": True},
        },
        ["tool", "input"],
    ),
    _use,
)



async def _browse(args: dict[str, Any], ctx: ToolContext) -> str:
    browser_input = {k: v for k, v in args.items() if v not in (None, "")}
    return await _use({"tool": "browser", "input": browser_input}, ctx)


RELAYDOCK_BROWSE = Tool(
    "browse",
    "A real web browser (Chrome) in RelayDock, for sites that need JavaScript or several steps: directories, listings, "
    "maps, search pages. open a url, then use the refs in the returned snapshot (e.g. e12): read gives the page's text, "
    "scroll and back move around, screenshot shows the page to the owner, close ends it. click, fill, type, press and "
    "select act on the site and wait for the owner's approval, so prefer opening links' URLs directly.",
    schema(
        {
            "action": {"type": "string", "enum": ["open", "snapshot", "read", "scroll", "back", "screenshot", "close",
                                                  "click", "fill", "type", "press", "select"]},
            "url": string("For open: the page address"),
            "ref": string("For click/fill/type/select: the element ref from the snapshot, e.g. e12"),
            "text": string("For fill/type: the text; for select: the option"),
            "key": string("For press: Enter, Tab, Escape…"),
            "direction": {"type": "string", "enum": ["up", "down"]},
        },
        ["action"],
    ),
    _browse,
)


async def _skill(args: dict[str, Any], ctx: ToolContext) -> str:
    skill_input = {k: v for k, v in args.items() if v not in (None, "")}
    return await _use({"tool": "use_skill", "input": skill_input}, ctx)


RELAYDOCK_SKILL = Tool(
    "use_skill",
    "RelayDock's skills library: tested playbooks with the method, rules and scripts for a kind of work (e.g. "
    "quant-models for HMM/XGBoost/GNN trading models, xlsx/docx/pdf/pptx documents, frontend-design, "
    "video, SEO and marketing). Call it without a name to list them all, then with a name to load one, and "
    "follow it before doing that kind of work.",
    schema({
        "name": string("Skill name from the list, e.g. quant-models; leave empty to list them"),
        "file": string("Optional file inside the skill, e.g. reference.md"),
    }),
    _skill,
)


RELAYDOCK_TOOLS = [RELAYDOCK_CONNECTIONS, RELAYDOCK_USE]
