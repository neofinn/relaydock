"""Paper trading: a practice book in INR and USD with fixed risk rules the bots cannot override.

Rules for every new trade (checked here, in code, not left to a model):
- a stop loss is required, on the right side of the entry;
- the loss if the stop is hit is at most RISK_PER_TRADE of the account's equity;
- one position is at most MAX_POSITION of equity, and costs no more than the free cash;
- at most MAX_OPEN positions at a time, and one open position per symbol.
Prices come from delayed/daily market data, so fills are approximate. No real orders are ever placed here.
"""

from __future__ import annotations

import time
from typing import Any

from .store import Store

START = {"INR": 1_000_000.0, "USD": 10_000.0}
RISK_PER_TRADE = 0.02
MAX_POSITION = 0.25
MAX_OPEN = 10


class RuleError(Exception):
    """A trade the risk rules refuse."""


def fmt(x: float, ccy: str) -> str:
    sign = "-" if x < 0 else ""
    sym = {"INR": "₹", "USD": "$"}.get(ccy, ccy + " ")
    return f"{sign}{sym}{abs(x):,.2f}"


class PaperBook:
    def __init__(self, store: Store) -> None:
        self.db = store.db

    async def _accounts(self) -> dict[str, dict[str, float]]:
        async with self.db.execute("SELECT * FROM paper_accounts") as cur:
            rows = {r["currency"]: {"cash": r["cash"], "start": r["start"]} for r in await cur.fetchall()}
        for ccy, amount in START.items():
            if ccy not in rows:
                await self.db.execute("INSERT INTO paper_accounts (currency, cash, start) VALUES (?, ?, ?)", (ccy, amount, amount))
                rows[ccy] = {"cash": amount, "start": amount}
        await self.db.commit()
        return rows

    async def open_trades(self) -> list[dict[str, Any]]:
        async with self.db.execute("SELECT * FROM paper_trades WHERE status = 'open' ORDER BY opened_at") as cur:
            return [dict(r) for r in await cur.fetchall()]

    async def closed_trades(self, limit: int = 20) -> list[dict[str, Any]]:
        async with self.db.execute("SELECT * FROM paper_trades WHERE status = 'closed' ORDER BY closed_at DESC LIMIT ?", (limit,)) as cur:
            return [dict(r) for r in await cur.fetchall()]

    async def equity(self, ccy: str) -> float:
        """Cash plus the money held in open positions (at entry), in one currency."""
        acct = (await self._accounts())[ccy]
        held = sum(t["qty"] * t["entry"] for t in await self.open_trades() if t["currency"] == ccy)
        return acct["cash"] + held

    async def check(self, *, symbol: str, currency: str, side: str, qty: float, entry: float, stop: float, target: float | None) -> dict[str, Any]:
        """The risk figures for a proposed trade, or RuleError with the rule it breaks."""
        accounts = await self._accounts()
        if currency not in accounts:
            raise RuleError(f"The paper book trades in INR and USD only; {symbol} is priced in {currency or 'an unknown currency'}.")
        if side not in ("long", "short"):
            raise RuleError("side must be long or short.")
        if qty <= 0 or entry <= 0 or stop <= 0:
            raise RuleError("Quantity, entry and stop must be positive.")
        if side == "long" and stop >= entry or side == "short" and stop <= entry:
            raise RuleError(f"For a {side} trade the stop must be {'below' if side == 'long' else 'above'} the entry ({entry}).")
        if target is not None and (side == "long" and target <= entry or side == "short" and target >= entry):
            raise RuleError(f"For a {side} trade the target must be {'above' if side == 'long' else 'below'} the entry ({entry}).")
        opens = await self.open_trades()
        if len(opens) >= MAX_OPEN:
            raise RuleError(f"Already {MAX_OPEN} open positions: close one first.")
        if any(t["symbol"] == symbol for t in opens):
            raise RuleError(f"There is already an open position in {symbol}.")
        eq = await self.equity(currency)
        cost = qty * entry
        risk = qty * abs(entry - stop)
        if risk > eq * RISK_PER_TRADE + 1e-9:
            max_qty = eq * RISK_PER_TRADE / abs(entry - stop)
            raise RuleError(f"Risk {fmt(risk, currency)} is over {RISK_PER_TRADE:.0%} of equity ({fmt(eq * RISK_PER_TRADE, currency)}); "
                            f"at most {max_qty:.4g} units with this stop.")
        if cost > eq * MAX_POSITION + 1e-9:
            raise RuleError(f"Position {fmt(cost, currency)} is over {MAX_POSITION:.0%} of equity ({fmt(eq * MAX_POSITION, currency)}).")
        if cost > accounts[currency]["cash"] + 1e-9:
            raise RuleError(f"Not enough free cash: {fmt(accounts[currency]['cash'], currency)} available.")
        reward = qty * abs(target - entry) if target is not None else None
        return {"cost": cost, "risk": risk, "risk_pct": risk / eq * 100, "reward": reward,
                "reward_risk": (reward / risk) if reward is not None and risk else None, "equity": eq}

    async def open(self, *, symbol: str, market: str, currency: str, side: str, qty: float, entry: float, stop: float,
                   target: float | None, reason: str, opened_by: str) -> tuple[int, dict[str, Any]]:
        figures = await self.check(symbol=symbol, currency=currency, side=side, qty=qty, entry=entry, stop=stop, target=target)
        cur = await self.db.execute(
            "INSERT INTO paper_trades (symbol, market, currency, side, qty, entry, stop, target, reason, opened_by, opened_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (symbol, market, currency, side, qty, entry, stop, target, reason[:500], opened_by, time.time()),
        )
        await self.db.execute("UPDATE paper_accounts SET cash = cash - ? WHERE currency = ?", (qty * entry, currency))
        await self.db.commit()
        return int(cur.lastrowid or 0), figures

    async def close(self, trade_id: int, price: float, why: str) -> dict[str, Any]:
        async with self.db.execute("SELECT * FROM paper_trades WHERE id = ? AND status = 'open'", (trade_id,)) as cur:
            row = await cur.fetchone()
        if row is None:
            raise RuleError(f"No open paper trade #{trade_id}.")
        t = dict(row)
        pnl = (price - t["entry"]) * t["qty"] * (1 if t["side"] == "long" else -1)
        await self.db.execute(
            "UPDATE paper_trades SET status = 'closed', exit = ?, pnl = ?, exit_reason = ?, closed_at = ? WHERE id = ?",
            (price, pnl, why[:200], time.time(), trade_id),
        )
        await self.db.execute("UPDATE paper_accounts SET cash = cash + ? WHERE currency = ?", (t["qty"] * t["entry"] + pnl, t["currency"]))
        await self.db.commit()
        return {**t, "exit": price, "pnl": pnl}

    async def summary(self, prices: dict[str, float]) -> str:
        """Accounts, open positions at the given prices, and recent closed trades."""
        accounts = await self._accounts()
        opens = await self.open_trades()
        lines = ["Paper accounts (practice money, no real orders):"]
        for ccy, a in accounts.items():
            unreal = 0.0
            for t in opens:
                if t["currency"] == ccy and t["symbol"] in prices:
                    unreal += (prices[t["symbol"]] - t["entry"]) * t["qty"] * (1 if t["side"] == "long" else -1)
            eq = await self.equity(ccy)
            lines.append(f"- {ccy}: cash {fmt(a['cash'], ccy)}, equity {fmt(eq + unreal, ccy)} "
                         f"({(eq + unreal) / a['start'] * 100 - 100:+.2f}% since start), open P&L {fmt(unreal, ccy)}")
        lines.append(f"Open positions ({len(opens)}/{MAX_OPEN}):" if opens else "No open positions.")
        for t in opens:
            px = prices.get(t["symbol"])
            pnl = (px - t["entry"]) * t["qty"] * (1 if t["side"] == "long" else -1) if px else None
            lines.append(f"- #{t['id']} {t['side']} {t['qty']:g} {t['symbol']} @ {t['entry']:g}, stop {t['stop']:g}"
                         f"{', target ' + format(t['target'], 'g') if t['target'] else ''}; now {px if px is not None else '?'}"
                         f"{', P&L ' + fmt(pnl, t['currency']) if pnl is not None else ''} — {t['reason'][:120]}")
        closed = await self.closed_trades(10)
        if closed:
            wins = sum(1 for t in closed if (t["pnl"] or 0) > 0)
            lines.append(f"Last {len(closed)} closed trades ({wins} won):")
            for t in closed:
                lines.append(f"- #{t['id']} {t['side']} {t['symbol']}: {t['entry']:g} → {t['exit']:g}, {fmt(t['pnl'] or 0, t['currency'])} ({t['exit_reason']})")
        return "\n".join(lines)
