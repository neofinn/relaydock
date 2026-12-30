"""Trading desk tools: quotes and analysis for any market, and the paper trading book (practice money only)."""

from __future__ import annotations

import json
from typing import Any

from ..research import markets
from ..research.data import DataError
from ..trading import MAX_POSITION, RISK_PER_TRADE, PaperBook, RuleError, fmt
from .base import Tool, ToolContext, ToolError, schema, string

SYMBOLS_HELP = ("Symbols as traders write them: Indian stocks with .NS (RELIANCE.NS, TCS.NS) or NSE:TCS; indices NIFTY, "
                "BANKNIFTY, SENSEX, INDIAVIX, SPX, NASDAQ, VIX; US stocks AAPL; forex EUR/USD, USDINR; crypto BTC, ETH/USDT; "
                "commodities GOLD, CRUDE.")


async def _live(raw: str) -> dict[str, Any]:
    q = (await markets.quote([raw]))[0]
    if "error" in q:
        raise ToolError(q["error"])
    return q


async def _quote(args: dict[str, Any], ctx: ToolContext) -> str:
    symbols = args.get("symbols") or []
    if isinstance(symbols, str):
        symbols = [s for s in symbols.replace(" ", "").split(",") if s]
    if not symbols:
        raise ToolError("Give at least one symbol.")
    return json.dumps({"quotes": await markets.quote(list(symbols)), "disclaimer": markets.DISCLAIMER}, indent=1)


async def _analyze(args: dict[str, Any], ctx: ToolContext) -> str:
    try:
        return json.dumps(await markets.analyze(str(args["symbol"])), indent=1)
    except DataError as exc:
        raise ToolError(str(exc)) from exc


def _num(args: dict[str, Any], key: str) -> float | None:
    v = args.get(key)
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError) as exc:
        raise ToolError(f"{key} must be a number") from exc


async def _size(args: dict[str, Any], ctx: ToolContext) -> str:
    q = await _live(str(args["symbol"]))
    entry = _num(args, "entry") or q["price"]
    stop = _num(args, "stop")
    if not stop or stop == entry:
        raise ToolError("Give a stop price different from the entry.")
    risk_pct = min(_num(args, "risk_pct") or 1.0, RISK_PER_TRADE * 100)
    book = PaperBook(ctx.store)
    if q["currency"] not in ("INR", "USD"):
        raise ToolError(f"The paper book trades in INR and USD only; {q['symbol']} is priced in {q['currency']}.")
    eq = await book.equity(q["currency"])
    qty = eq * risk_pct / 100 / abs(entry - stop)
    qty = min(qty, eq * MAX_POSITION / entry)
    if q["market"] in ("india", "us"):
        qty = float(int(qty))
    ccy = q["currency"]
    return (f"{q['symbol']} at {entry:g} {ccy}, stop {stop:g}: {qty:g} units (cost {fmt(qty * entry, ccy)}, "
            f"loss at stop {fmt(qty * abs(entry - stop), ccy)} = {qty * abs(entry - stop) / eq * 100:.2f}% of {fmt(eq, ccy)} equity). "
            f"Rules: risk at most {RISK_PER_TRADE:.0%} per trade, position at most {MAX_POSITION:.0%} of equity.")


async def _trade(args: dict[str, Any], ctx: ToolContext) -> str:
    q = await _live(str(args["symbol"]))
    side = str(args.get("side") or "long").lower()
    stop = _num(args, "stop")
    if stop is None:
        raise ToolError("A stop loss is required for every trade.")
    target = _num(args, "target")
    entry = q["price"]
    qty = _num(args, "qty")
    book = PaperBook(ctx.store)
    if qty is None:
        if q["currency"] not in ("INR", "USD"):
            raise ToolError(f"The paper book trades in INR and USD only; {q['symbol']} is priced in {q['currency']}.")
        eq = await book.equity(q["currency"])
        qty = min(eq * 0.01 / abs(entry - stop) if entry != stop else 0, eq * MAX_POSITION / entry)
        if q["market"] in ("india", "us"):
            qty = float(int(qty))
    try:
        trade_id, f = await book.open(symbol=q["symbol"], market=q["market"], currency=q["currency"], side=side, qty=qty,
                                      entry=entry, stop=stop, target=target, reason=str(args.get("reason") or ""),
                                      opened_by=ctx.agent_name)
    except RuleError as exc:
        return f"Refused by the risk rules: {exc}"
    ccy = q["currency"]
    rr = f", reward:risk {f['reward_risk']:.1f}" if f["reward_risk"] else ""
    return (f"Paper trade #{trade_id}: {side} {qty:g} {q['symbol']} @ {entry:g} {ccy} (practice money), stop {stop:g}"
            f"{', target ' + format(target, 'g') if target else ''}. Cost {fmt(f['cost'], ccy)}, risk {fmt(f['risk'], ccy)} "
            f"({f['risk_pct']:.2f}% of equity){rr}.")


async def _prices(book: PaperBook) -> dict[str, float]:
    syms = sorted({t["symbol"] for t in await book.open_trades()})
    out: dict[str, float] = {}
    if syms:
        for q in await markets.quote(syms):
            if "price" in q:
                out[q["symbol"]] = float(q["price"])
    return out


async def _portfolio(args: dict[str, Any], ctx: ToolContext) -> str:
    book = PaperBook(ctx.store)
    prices = await _prices(book)
    notes = []
    # Stops and targets: close what the latest price has crossed (daily data, so fills are approximate).
    for t in await book.open_trades():
        px = prices.get(t["symbol"])
        if px is None:
            continue
        long = t["side"] == "long"
        if (px <= t["stop"]) if long else (px >= t["stop"]):
            c = await book.close(t["id"], px, "stop hit")
            notes.append(f"Closed #{t['id']} {t['symbol']} at the stop: {fmt(c['pnl'], t['currency'])}")
        elif t["target"] and ((px >= t["target"]) if long else (px <= t["target"])):
            c = await book.close(t["id"], px, "target hit")
            notes.append(f"Closed #{t['id']} {t['symbol']} at the target: {fmt(c['pnl'], t['currency'])}")
    body = await book.summary(prices)
    return ("\n".join(notes) + "\n\n" if notes else "") + body


async def _close(args: dict[str, Any], ctx: ToolContext) -> str:
    book = PaperBook(ctx.store)
    try:
        tid = int(args["trade_id"])
    except (TypeError, ValueError) as exc:
        raise ToolError("trade_id must be a number") from exc
    t = next((x for x in await book.open_trades() if x["id"] == tid), None)
    if t is None:
        return f"No open paper trade #{tid}."
    q = await _live(t["symbol"])
    c = await book.close(tid, float(q["price"]), str(args.get("reason") or "closed"))
    return f"Closed paper trade #{tid} {t['symbol']} at {c['exit']:g}: {fmt(c['pnl'], t['currency'])}."


MARKET_QUOTE = Tool("market_quote", "Latest price, day change and 52-week range for up to 25 symbols in any market. " + SYMBOLS_HELP,
                    schema({"symbols": {"type": "array", "items": {"type": "string"}}}, ["symbols"]), _quote)
MARKET_ANALYZE = Tool("market_analyze", "Technical read of one symbol in any market from daily data: 50/150/200-day averages, 52-week "
                      "range, base and pivot, RSI, ATR (volatility), volume, returns and strength vs its benchmark. " + SYMBOLS_HELP,
                      schema({"symbol": string("e.g. BANKNIFTY, INFY.NS, NVDA, EUR/USD, BTC")}, ["symbol"]), _analyze)
POSITION_SIZE = Tool("position_size", "How many units to buy or sell so the loss at the stop is a set share of the paper account "
                     "(default 1%, at most 2%).",
                     schema({"symbol": string("Symbol"), "stop": {"type": "number"}, "entry": {"type": "number"},
                             "risk_pct": {"type": "number", "description": "Percent of equity to risk, default 1"}}, ["symbol", "stop"]), _size)
PAPER_TRADE = Tool("paper_trade", "Open a paper (practice money) trade at the latest price. A stop is required; the risk rules refuse "
                   "trades that risk over 2% of equity, exceed 25% of equity, lack cash, or go past 10 open positions. "
                   "Without qty it sizes the trade to risk 1%. Never a real order.",
                   schema({"symbol": string("Symbol"), "side": {"type": "string", "enum": ["long", "short"]},
                           "stop": {"type": "number"}, "target": {"type": "number"}, "qty": {"type": "number"},
                           "reason": string("The thesis in one or two sentences")}, ["symbol", "side", "stop", "reason"]), _trade)
PAPER_PORTFOLIO = Tool("paper_portfolio", "The paper accounts (INR and USD), open positions with live P&L, and recent closed trades. "
                       "Closes positions whose stop or target the latest price has crossed.", schema({}), _portfolio)
PAPER_CLOSE = Tool("paper_close", "Close an open paper trade at the latest price.",
                   schema({"trade_id": {"type": "integer"}, "reason": string("Why")}, ["trade_id"]), _close)

TRADING_TOOLS = [MARKET_QUOTE, MARKET_ANALYZE, POSITION_SIZE, PAPER_TRADE, PAPER_PORTFOLIO, PAPER_CLOSE]
