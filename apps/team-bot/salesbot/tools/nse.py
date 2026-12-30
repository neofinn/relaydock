"""NSE India's official public MCP servers (no account or key): live cash-market data and Bhavcopy history.

nse_tools lists what each server offers; nse_call runs one of those tools. Read-only market data.
"""

from __future__ import annotations

import json
from typing import Any

import httpx

from .base import Tool, ToolContext, ToolError, schema, string

SERVERS = {
    "live": "https://mcp.nseindia.in/cmmkt/mcp",
    "history": "https://mcp.nseindia.in/bhavcopy/cm/mcp",
}
# Maintenance tools on the history server that a bot has no business calling.
HIDDEN = {"force_gc", "get_cache_status"}
_ids = iter(range(1, 1 << 30))


async def _rpc(server: str, method: str, params: dict[str, Any] | None = None) -> Any:
    url = SERVERS.get(server)
    if not url:
        raise ToolError(f"server must be one of: {', '.join(SERVERS)}")
    headers = {"content-type": "application/json", "accept": "application/json, text/event-stream"}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15)) as client:
            await client.post(url, headers=headers, json={"jsonrpc": "2.0", "id": next(_ids), "method": "initialize", "params": {
                "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "myops-team", "version": "1.0"}}})
            resp = await client.post(url, headers=headers, json={"jsonrpc": "2.0", "id": next(_ids), "method": method, "params": params or {}})
    except httpx.HTTPError as exc:
        raise ToolError(f"NSE MCP unreachable: {exc}") from exc
    text = resp.text
    if "data:" in text and not text.lstrip().startswith("{"):  # SSE framing
        text = "\n".join(line[5:].strip() for line in text.splitlines() if line.startswith("data:"))
    try:
        data = json.loads(text)
    except ValueError as exc:
        raise ToolError(f"NSE MCP answered {resp.status_code}: {resp.text[:200]}") from exc
    if data.get("error"):
        raise ToolError(f"NSE MCP error: {data['error'].get('message', data['error'])}")
    return data.get("result")


async def _tools(args: dict[str, Any], ctx: ToolContext) -> str:
    servers = [args["server"]] if args.get("server") else list(SERVERS)
    lines = []
    for srv in servers:
        result = await _rpc(srv, "tools/list")
        lines.append(f"Server {srv}:")
        for t in (result or {}).get("tools", []):
            if t["name"] in HIDDEN:
                continue
            desc = " ".join((t.get("description") or "").split())[:240]
            props = (t.get("inputSchema") or {}).get("properties") or {}
            req = set((t.get("inputSchema") or {}).get("required") or [])
            params = ", ".join(f"{k}{'*' if k in req else ''}" for k in props)
            lines.append(f"- {t['name']}({params}): {desc}")
    return "\n".join(lines) + "\n(* = required)"


async def _call(args: dict[str, Any], ctx: ToolContext) -> str:
    name = str(args["tool"])
    if name in HIDDEN:
        raise ToolError(f"{name} is not available.")
    arguments = args.get("arguments") or {}
    if isinstance(arguments, str):
        try:
            arguments = json.loads(arguments or "{}")
        except ValueError as exc:
            raise ToolError(f"arguments must be a JSON object: {exc}") from exc
    result = await _rpc(str(args["server"]), "tools/call", {"name": name, "arguments": arguments})
    parts = [c.get("text", "") for c in (result or {}).get("content", []) if c.get("type") == "text"]
    out = "\n".join(parts) or json.dumps(result)[:4000]
    if (result or {}).get("isError"):
        raise ToolError(out[:2000])
    return out[:30000]


NSE_TOOLS = Tool(
    "nse_tools",
    "List the tools on NSE India's official data servers: 'live' (live quotes, indices, gainers/losers, open and "
    "closing bell, market wrap) and 'history' (5 years of daily Bhavcopy prices, breadth, movers, index valuation, "
    "volatility, comparisons). Use the exact tool names and parameters with nse_call.",
    schema({"server": {"type": "string", "enum": list(SERVERS)}}),
    _tools,
)
NSE_CALL = Tool(
    "nse_call",
    "Run a tool on NSE India's official data servers (see nse_tools). Indian stocks and indices only; NSE symbols "
    "without .NS (e.g. RELIANCE, NIFTY 50).",
    schema({
        "server": {"type": "string", "enum": list(SERVERS)},
        "tool": string("Tool name from nse_tools, e.g. cm_get_stock_quote"),
        "arguments": {"type": "object", "description": "The tool's arguments", "additionalProperties": True},
    }, ["server", "tool"]),
    _call,
)
