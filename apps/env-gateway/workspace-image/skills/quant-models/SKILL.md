---
name: quant-models
description: Build three stock-market learning models honestly - a hidden Markov model (calm vs wild days), an XGBoost monthly stock ranker, and a graph neural network of companies that move together - with walk-forward tests, costs, simple baselines and luck checks. Use when the user asks to build, backtest or explain one of these models, market regimes, a stock ranker or a "who moves together" map. For learning, not financial advice.
---
# Three quant models, built honestly

From Quantrone's free guide "Build the 3 models from the video" (@ronequant). For learning, not financial advice:
nothing these models output is a signal to buy or sell.

| # | Model | What the user gets | Library | Learn |
|---|---|---|---|---|
| 1 | Hidden Markov model | the price chart colored by calm and wild days | hmmlearn | Luis Serrano's HMM video |
| 2 | XGBoost | their stocks ranked for next month | xgboost | StatQuest's XGBoost videos |
| 3 | Graph neural network | a map of which companies move together | PyTorch Geometric | Distill's "A Gentle Introduction to GNNs" |

Model 1 is the place to start, model 2 is a bit harder, model 3 is the hardest.

## Rules (follow them every time)
1. **Ask first.** Which model, and which stocks? Then use that model's brief below, with their stocks swapped in.
2. **Give the code in one block**, then explain each step in plain words.
3. **Never use the future.** On each test day, use only what was known that day.
4. **Test on new data.** Train on older years, then test on years the model has never seen.
5. **Compare it with something simple**: just holding, owning everything equally, or random links on the map.
6. **Count the costs** of every trade.
7. **Run it more than once** with small changes. If the answer flips, say it could be luck.
8. **If it lost, say so first.**
9. **No advice.** Don't tell them what to buy or sell.

If the code errors, read the whole error, fix it and run again; that's normal and usually takes one or two tries.

## Where to run it in RelayDock
Run the code yourself in the project environment rather than handing the user a Colab notebook: `pip install` the
libraries (`yfinance pandas numpy matplotlib` plus the model's library), save the script in the workspace, run it, and
show the charts (save PNGs and show them as media) and the result tables. Free daily prices come from yfinance. For
Indian stocks use NSE tickers with the `.NS` suffix (e.g. `RELIANCE.NS`, `TCS.NS`, `^NSEI` for the Nifty 50); the
NSE connectors in Settings → Connectors can cross-check prices. If the user wants Colab instead, give one block with
the install line at the top.

## Model 1: Hidden Markov model (calm vs wild days)
Brief (swap in the user's ticker; the guide used SPY):
- Use hmmlearn and free daily prices from yfinance, last 15 years. Two states, daily returns only.
- Learn from the first 10 years, then freeze it and test on the years after.
- **Important:** hmmlearn's `predict` and `predict_proba` look at future days. For each test day, run it only on data
  up to that day and keep only that day's answer.
- Draw the price colored by state. Report how often it switched, and how many days it usually took to catch a change
  you can see in hindsight.
- Compare going to cash on wild days with just holding. Act one day after the signal, charge 0.1% per switch, cash earns
  nothing. Show the yearly return and worst drop for both.
- If it didn't help, say so first.

Don't get fooled: the built-in predict makes old charts look perfect. In the guide's test, going to cash on wild days
made less than just holding; it had a smaller worst drop, but it wasn't free money.

## Model 2: XGBoost (stocks ranked for next month)
Brief (the guide's list: AAPL MSFT NVDA AMZN GOOGL META TSLA JPM BAC XOM CVX KO PEP WMT COST DIS NFLX INTC AMD CSCO ORCL
PFE MRK JNJ UNH HD NKE MCD BA CAT; use the user's own list when they give one):
- Free daily prices from yfinance, last 15 years.
- Each month end, give it each stock's last-month return, last-12-month return, 3-month day-to-day volatility, and
  last month's volume against its 12-month average.
- Small trees (`max_depth` 2). Use the last 24 months of each training period for early stopping.
- Walk forward: train on the past, predict the next month, move forward, repeat for the last 5 years.
- Compare its top 5 each month with owning all of them equally, after 0.1% trading costs. Show the yearly return and
  worst drop for both.
- Run it 5 more times with small setting changes. Show every result and say whether it could be luck.
- Remind the user what's unfair about testing on stocks picked today (survivorship: these are companies we already
  know did well).
- Finish with a ranking from the latest prices, and show the date of the last price.

Don't get fooled: in one test it beat owning every stock on the list, then one changed setting made it lose.

## Model 3: Graph neural network (who moves together)
Brief (the guide's nodes: NVDA TSM ASML AMD AVGO MU DELL SMCI VRT ORCL MSFT AMZN GOOGL META):
- PyTorch Geometric and free daily prices from yfinance, last 5 years.
- Edges are real business ties: who supplies, buys from or partners with whom. **Send the user only that list first**,
  with a reason for each and any you're unsure about marked. Write the code after they say OK.
- Train it like fill in the blank: each day, hide a random number of the companies' moves, show it the rest from that
  same day, and have it guess the hidden ones. Two layers.
- Train on the first 4 years, using the last 6 months of those for early stopping. Test on the last year.
- Check the map: train 5 times with the real ties and 5 times with the same number of random ties. If the real ones
  don't clearly win, say the map isn't helping.
- Then let the user type a move for one company, like NVDA -9%: show it only that move, hide the rest, and draw the
  map colored by its guess for everyone else. Remind them this is about the same day, not tomorrow.
- Pin library versions that work together in the install line (torch and torch_geometric must match).

Don't get fooled: in the guide's test the real ties beat random ones all 5 times, but only by about 1%. It got the
direction right and guessed too small on chip stocks. It's a map of what moves together, not a prediction.

## Always end with
These results are simulated, with the benefit of hindsight, and don't represent actual trading. Past results don't
mean future profits. For learning only.
