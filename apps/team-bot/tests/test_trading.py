import pytest

from salesbot.research import markets
from salesbot.tools.base import ToolContext
from salesbot.tools.markets import _close, _portfolio, _size, _trade
from salesbot.trading import PaperBook, RuleError

PRICES = {}


@pytest.fixture(autouse=True)
def fake_quotes(monkeypatch):
    async def quote(symbols):
        out = []
        for raw in symbols:
            sym, market = markets.normalize(raw)
            if sym not in PRICES:
                out.append({"input": raw, "symbol": sym, "error": f"{sym}: no price data"})
                continue
            price, ccy = PRICES[sym]
            out.append({"input": raw, "symbol": sym, "market": market, "name": sym, "currency": ccy, "price": price})
        return out

    monkeypatch.setattr(markets, "quote", quote)
    PRICES.clear()
    PRICES.update({"RELIANCE.NS": (1200.0, "INR"), "AAPL": (200.0, "USD"), "BTC-USD": (50000.0, "USD"),
                   "EURUSD=X": (1.06, "USD"), "USDJPY=X": (150.0, "JPY")})


def ctx(team):
    return ToolContext(team.settings, team.store, "paper_trader")


def test_symbols_for_every_market():
    assert markets.normalize("NIFTY") == ("^NSEI", "index")
    assert markets.normalize("BANKNIFTY") == ("^NSEBANK", "index")
    assert markets.normalize("NSE:TCS") == ("TCS.NS", "india")
    assert markets.normalize("EUR/USD") == ("EURUSD=X", "forex")
    assert markets.normalize("usdinr") == ("USDINR=X", "forex")
    assert markets.normalize("ETH/USDT") == ("ETH-USD", "crypto")
    assert markets.normalize("btc") == ("BTC-USD", "crypto")
    assert markets.normalize("AAPL") == ("AAPL", "us")
    assert markets.normalize("gold") == ("GC=F", "commodity")


async def test_paper_trade_sizes_to_one_percent_and_tracks_pnl(team):
    out = await _trade({"symbol": "RELIANCE.NS", "side": "long", "stop": 1150, "target": 1350, "reason": "base breakout"}, ctx(team))
    # 1% of ₹10,00,000 = ₹10,000 risk; ₹50 a share to the stop -> 200 shares.
    assert out.startswith("Paper trade #1: long 200 RELIANCE.NS @ 1200 INR (practice money)"), out
    assert "risk ₹10,000.00 (1.00% of equity), reward:risk 3.0" in out
    PRICES["RELIANCE.NS"] = (1260.0, "INR")
    book = await _portfolio({}, ctx(team))
    assert "#1 long 200 RELIANCE.NS @ 1200" in book and "P&L ₹12,000.00" in book
    closed = await _close({"trade_id": 1, "reason": "took profit"}, ctx(team))
    assert closed == "Closed paper trade #1 RELIANCE.NS at 1260: ₹12,000.00."
    assert "INR: cash ₹1,012,000.00" in await _portfolio({}, ctx(team))


async def test_stops_and_targets_close_trades(team):
    await _trade({"symbol": "BTC", "side": "long", "stop": 48000, "target": 56000, "qty": 0.05, "reason": "trend"}, ctx(team))
    await _trade({"symbol": "AAPL", "side": "short", "stop": 210, "target": 180, "qty": 5, "reason": "lower high"}, ctx(team))
    PRICES["BTC-USD"] = (47000.0, "USD")
    PRICES["AAPL"] = (179.0, "USD")
    out = await _portfolio({}, ctx(team))
    assert "Closed #1 BTC-USD at the stop: -$150.00" in out
    assert "Closed #2 AAPL at the target: $105.00" in out
    assert "No open positions." in out


async def test_risk_rules_refuse_bad_trades(team):
    c = ctx(team)
    assert "stop loss is required" in str(await _call(_trade, {"symbol": "AAPL", "side": "long", "reason": "x"}, c))
    assert "stop must be below" in await _trade({"symbol": "AAPL", "side": "long", "stop": 210, "reason": "x"}, c)
    # $10,000 account: 2% = $200 max risk; 30 shares x $10 = $300.
    assert "Risk $300.00 is over 2% of equity" in await _trade({"symbol": "AAPL", "side": "long", "stop": 190, "qty": 30, "reason": "x"}, c)
    # 25% of $10,000 = $2,500; 0.06 BTC = $3,000.
    assert "over 25% of equity" in await _trade({"symbol": "BTC", "side": "long", "stop": 49000, "qty": 0.06, "reason": "x"}, c)
    assert "INR and USD only" in str(await _call(_trade, {"symbol": "USDJPY", "side": "long", "stop": 149, "reason": "x"}, c))
    await _trade({"symbol": "EUR/USD", "side": "short", "stop": 1.07, "reason": "x"}, c)
    assert "already an open position in EURUSD=X" in await _trade({"symbol": "EURUSD", "side": "short", "stop": 1.07, "reason": "y"}, c)


async def test_at_most_ten_positions(team):
    book = PaperBook(team.store)
    for i in range(10):
        await book.open(symbol=f"S{i}", market="us", currency="USD", side="long", qty=1, entry=10, stop=9, target=None, reason="", opened_by="t")
    with pytest.raises(RuleError, match="Already 10 open positions"):
        await book.check(symbol="S10", currency="USD", side="long", qty=1, entry=10, stop=9, target=None)


async def test_position_size(team):
    # 1% of $10,000 = $100 at $10 a share to the stop: 10 shares.
    out = await _size({"symbol": "AAPL", "stop": 190}, ctx(team))
    assert out.startswith("AAPL at 200 USD, stop 190: 10 units (cost $2,000.00, loss at stop $100.00 = 1.00%"), out
    # A tight stop would allow 100 shares, but 25% of equity caps it: $2,500 / $200 = 12 shares.
    assert "12 units" in await _size({"symbol": "AAPL", "stop": 199}, ctx(team))


async def test_manager_routes_trade_ideas_to_the_trading_team(team, fake):
    fake.script(
        "the Manager",
        ("", [("ask_market_analyst", {"request": "Find a long setup in Indian large caps"})]),
        ("", [("ask_paper_trader", {"request": "Buy RELIANCE.NS long, stop 1150, target 1350, reason: breakout"})]),
        ("Placed paper trade #1 in Reliance.", []),
    )
    fake.script("Market Analyst", ("RELIANCE.NS long above 1200, stop 1150, target 1350.", []))
    fake.script(
        "Paper Trader",
        ("", [("paper_trade", {"symbol": "RELIANCE.NS", "side": "long", "stop": 1150, "target": 1350, "reason": "breakout"})]),
        ("Paper trade #1 placed.", []),
    )
    assert await team.handle("chat1", "Find me a good Indian stock trade and paper trade it") == "Placed paper trade #1 in Reliance."
    opens = await PaperBook(team.store).open_trades()
    assert [(t["symbol"], t["opened_by"], t["qty"]) for t in opens] == [("RELIANCE.NS", "paper_trader", 200)]
    trading = next(t for t in await team.teams() if t["name"] == "Trading")
    assert trading["members"] == ["market_analyst", "risk_manager", "paper_trader"]


async def _call(fn, args, c):
    try:
        return await fn(args, c)
    except Exception as exc:  # ToolError carries the message back to the model
        return exc


async def test_nse_tools_list_and_call(monkeypatch):
    from salesbot.tools import nse

    calls = []

    async def rpc(server, method, params=None):
        calls.append((server, method, params))
        if method == "tools/list":
            return {"tools": [
                {"name": "cm_get_stock_quote", "description": "Live quote", "inputSchema": {"properties": {"symbol": {}}, "required": ["symbol"]}},
                {"name": "force_gc", "description": "maintenance"},
            ]}
        return {"content": [{"type": "text", "text": '{"symbol":"RELIANCE","lastPrice":1221}'}]}

    monkeypatch.setattr(nse, "_rpc", rpc)
    listing = await nse._tools({"server": "live"}, None)
    assert "- cm_get_stock_quote(symbol*): Live quote" in listing and "force_gc" not in listing
    out = await nse._call({"server": "live", "tool": "cm_get_stock_quote", "arguments": {"symbol": "RELIANCE"}}, None)
    assert out == '{"symbol":"RELIANCE","lastPrice":1221}'
    assert calls[-1] == ("live", "tools/call", {"name": "cm_get_stock_quote", "arguments": {"symbol": "RELIANCE"}})
    with pytest.raises(Exception, match="not available"):
        await nse._call({"server": "history", "tool": "force_gc"}, None)
