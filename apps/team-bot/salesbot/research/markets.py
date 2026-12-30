"""Any market, one symbol style: Indian stocks and indices, US stocks, forex and crypto (Yahoo Finance daily data).

The owner can write symbols the way traders do (RELIANCE, NIFTY, BANKNIFTY, AAPL, EUR/USD, USDINR, BTC, ETH/USDT)
and normalize() turns them into Yahoo symbols. Prices are delayed or end-of-day: research and paper trading only.
"""

from __future__ import annotations

import asyncio
import re
from typing import Any

import httpx

from . import data
from .technicals import Bars, technicals

INDICES = {
    "NIFTY": "^NSEI", "NIFTY50": "^NSEI", "BANKNIFTY": "^NSEBANK", "NIFTYBANK": "^NSEBANK", "FINNIFTY": "NIFTY_FIN_SERVICE.NS",
    "SENSEX": "^BSESN", "INDIAVIX": "^INDIAVIX", "NIFTYIT": "^CNXIT", "MIDCAPNIFTY": "NIFTY_MID_SELECT.NS",
    "SPX": "^GSPC", "SP500": "^GSPC", "S&P500": "^GSPC", "NASDAQ": "^IXIC", "NDX": "^NDX", "DOW": "^DJI", "DJI": "^DJI", "VIX": "^VIX",
    "GOLD": "GC=F", "SILVER": "SI=F", "CRUDE": "CL=F", "OIL": "CL=F", "DXY": "DX-Y.NYB",
}
CRYPTO = {"BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "AVAX", "DOT", "MATIC", "LINK", "LTC", "TRX", "TON", "SHIB", "PEPE", "SUI", "NEAR", "ARB", "OP"}
FIAT = {"USD", "EUR", "GBP", "JPY", "INR", "AUD", "CAD", "CHF", "NZD", "SGD", "HKD", "CNY", "AED", "ZAR"}
BENCHMARK = {"india": "^NSEI", "us": "SPY"}
DISCLAIMER = "Delayed/daily data for research and paper trading; not investment advice."


def normalize(raw: str) -> tuple[str, str]:
    """(Yahoo symbol, market) where market is india, us, forex, crypto, index or commodity."""
    s = raw.strip().upper().replace(" ", "")
    if not s:
        raise data.DataError("empty symbol")
    if s in INDICES:
        sym = INDICES[s]
        return sym, "commodity" if sym.endswith("=F") else "index"
    if s.startswith("^"):
        return s, "index"
    if s.endswith("=X"):
        return s, "forex"
    if s.endswith(("-USD", "-USDT", "-INR", "-EUR")):
        return s.replace("-USDT", "-USD"), "crypto"
    if s.endswith((".NS", ".BO")):
        return s, "india"
    if s.startswith(("NSE:", "BSE:")):
        return s[4:] + (".NS" if s.startswith("NSE:") else ".BO"), "india"
    pair = re.fullmatch(r"([A-Z]{3,5})[/\-]?([A-Z]{3,4})", s)
    if pair:
        base, quote = pair.groups()
        if base in CRYPTO:
            return f"{base}-{'USD' if quote in ('USDT', 'USDC') else quote}", "crypto"
        if base in FIAT and quote in FIAT:
            return f"{base}{quote}=X", "forex"
    if s in CRYPTO:
        return f"{s}-USD", "crypto"
    return s, "us"


async def chart(client: httpx.AsyncClient, symbol: str, rng: str = "2y") -> tuple[Bars, dict[str, Any]]:
    """Daily bars plus Yahoo's meta (currency, name, exchange). Forex has no volume: it counts as 0."""
    for attempt in range(4):
        resp = await client.get(
            data.YAHOO.format(host=("query1", "query2")[attempt % 2], symbol=symbol),
            params={"range": rng, "interval": "1d"},
            headers={"User-Agent": data.SEC_UA},
        )
        if resp.status_code != 429:
            break
        await asyncio.sleep(1.5 * (attempt + 1))
    if resp.status_code != 200:
        raise data.DataError(f"{symbol}: price data unavailable ({resp.status_code}); check the symbol")
    try:
        res = resp.json()["chart"]["result"][0]
        q = res["indicators"]["quote"][0]
        meta = res.get("meta") or {}
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise data.DataError(f"{symbol}: no price data; check the symbol") from exc
    rows = [
        (c, h, lo, v or 0)
        for c, h, lo, v in zip(q.get("close", []), q.get("high", []), q.get("low", []), q.get("volume") or [0] * len(q.get("close", [])))
        if None not in (c, h, lo)
    ]
    if len(rows) < 30:
        raise data.DataError(f"{symbol}: not enough price history")
    c, h, lo, v = map(list, zip(*rows))
    info = {
        "symbol": symbol,
        "name": meta.get("longName") or meta.get("shortName") or symbol,
        "currency": meta.get("currency") or "",
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName") or "",
        "price": float(meta.get("regularMarketPrice") or c[-1]),
    }
    return Bars(close=c, high=h, low=lo, volume=v), info


async def quote(symbols: list[str]) -> list[dict[str, Any]]:
    """Latest price, day change and 52-week range for each symbol (any market)."""
    out: list[dict[str, Any]] = []
    async with data.client() as client:
        async def one(raw: str) -> dict[str, Any]:
            sym, market = normalize(raw)
            try:
                bars, info = await chart(client, sym, "1y")
            except data.DataError as exc:
                return {"input": raw, "symbol": sym, "error": str(exc)}
            prev = bars.close[-2]
            return {
                "input": raw, "symbol": sym, "market": market, "name": info["name"], "currency": info["currency"],
                "price": round(info["price"], 6 if info["price"] < 10 else 2),
                "change_pct": round((info["price"] / prev - 1) * 100, 2) if prev else None,
                "high_52w": round(max(bars.high), 4), "low_52w": round(min(bars.low), 4),
            }
        for r in await data.gather_limited([one(s) for s in symbols[:25]]):
            out.append(r if isinstance(r, dict) else {"error": str(r)})
    return out


async def analyze(raw: str) -> dict[str, Any]:
    """Trend, momentum, volatility and a breakout read for one symbol in any market."""
    sym, market = normalize(raw)
    async with data.client() as client:
        bars, info = await chart(client, sym)
        bench = BENCHMARK.get(market)
        bench_close = None
        if bench and bench != sym:
            try:
                bench_close = (await chart(client, bench))[0].close
            except data.DataError:
                bench_close = None
    tech = technicals(bars, bench_close)
    if market in ("forex", "index", "commodity"):
        for k in ("volume_10d_vs_50d", "volume_today_vs_50d"):
            tech.pop(k, None)
    return {"symbol": sym, "market": market, **{k: info[k] for k in ("name", "currency", "exchange")},
            "technical": tech, "benchmark": bench if bench_close else None, "disclaimer": DISCLAIMER}
