"""Catalog of tools that hired bots can be given."""

from __future__ import annotations

from .base import Tool, ToolContext, ToolError
from .codebook import CODE_REFERENCE
from .crm import CRM_ADD_LEAD, CRM_EXPORT_CSV, CRM_FIND_LEADS, CRM_UPDATE_LEAD
from .github import GITHUB_REPO, GITHUB_SEARCH
from .nse import NSE_CALL, NSE_TOOLS
from .markets import MARKET_ANALYZE, MARKET_QUOTE, PAPER_CLOSE, PAPER_PORTFOLIO, PAPER_TRADE, POSITION_SIZE
from .openclaw import OPENCLAW_BROWSE
from .stocks import STOCK_ANALYZE, STOCK_FILTER, STOCK_SCREEN
from .outbound import SEND_EMAIL, SEND_SMS, execute_action
from .relaydock import RELAYDOCK_BROWSE, RELAYDOCK_CONNECTIONS, RELAYDOCK_SKILL, RELAYDOCK_TOOLS, RELAYDOCK_USE
from .web import WEB_FETCH, WEB_SEARCH

CATALOG: dict[str, Tool] = {
    t.name: t
    for t in (
        WEB_SEARCH,
        WEB_FETCH,
        GITHUB_SEARCH,
        GITHUB_REPO,
        OPENCLAW_BROWSE,
        STOCK_ANALYZE,
        STOCK_SCREEN,
        STOCK_FILTER,
        MARKET_QUOTE,
        MARKET_ANALYZE,
        POSITION_SIZE,
        PAPER_TRADE,
        PAPER_PORTFOLIO,
        PAPER_CLOSE,
        NSE_TOOLS,
        NSE_CALL,
        CODE_REFERENCE,
        SEND_EMAIL,
        SEND_SMS,
        CRM_ADD_LEAD,
        CRM_UPDATE_LEAD,
        CRM_FIND_LEADS,
        CRM_EXPORT_CSV,
        RELAYDOCK_CONNECTIONS,
        RELAYDOCK_USE,
        RELAYDOCK_BROWSE,
        RELAYDOCK_SKILL,
    )
}

__all__ = ["CATALOG", "RELAYDOCK_TOOLS", "Tool", "ToolContext", "ToolError", "execute_action"]
