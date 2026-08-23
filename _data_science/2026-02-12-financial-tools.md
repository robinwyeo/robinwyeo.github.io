---
title: "A financial analysis dashboard for evaluating stocks and funds"
date: 2026-02-12
published: false
tags:
  - finance
  - factor investing
  - quantitative
  - streamlit
  - python
permalink: /data-science/financial-tools/
header:
  teaser: /images/data-science/financial-tools/title.png
---

I built this dashboard to better understand investment fundamentals and as a tool to evaluate US stocks (and more recently, US and Canadian ETFs and mutual funds) before considering a purchase. Some background reading I found informative when deciding on what metrics to include in this dashboard include Benjamin Graham's [The Intelligent Investor](https://www.goodreads.com/book/show/106835.The_Intelligent_Investor), Howard Mark's [The Most Important Thing: Uncommon Sense for the Thoughtful Investor](https://www.goodreads.com/book/show/10454418-the-most-important-thing), and Peter Lynch's [One Up on Wall Street](https://www.goodreads.com/book/show/762462.One_Up_On_Wall_Street).

Give it any stock ticker and it computes **eight research-backed factor groups** (built from ~20 underlying signals), ranks each against the S&P 500, blends them into a single 0–100 composite score, rates whether the current price looks like a bargain, and layers on aggregated Wall Street analyst views. Funds get their own parallel treatment (more on that below) since most stock metrics simply can't be computed for a pooled fund. It's a [Streamlit](https://streamlit.io/) app written in Python (see my [GitHub repo](https://github.com/robinwyeo/financial-tools) for source code) using market data from `yfinance`. I've embedded it below so you can try it yourself (though it works slightly better in full screen).

## Try it

<div style="display: flex; align-items: center; gap: 0.6em; margin-bottom: 0.75em;">
  <label for="ticker-input" style="font-weight: 600; white-space: nowrap; font-size: 1em;">Ticker:</label>
  <input
    id="ticker-input"
    type="text"
    placeholder="e.g. AAPL"
    maxlength="10"
    style="padding: 0.45em 0.75em; border: 1px solid #ccc; border-radius: 4px; font-size: 1em; width: 120px; text-transform: uppercase; font-family: monospace;"
  />
  <button
    onclick="loadTicker()"
    style="padding: 0.45em 1.1em; background: #0066cc; color: #fff; border: none; border-radius: 4px; font-size: 1em; cursor: pointer;">
    Load
  </button>
</div>

<iframe
  id="stock-dashboard"
  src="https://robinwyeo-stock-metrics.streamlit.app/?embed=true"
  title="Stock factor scoring & analyst aggregation dashboard"
  style="width: 100%; height: 900px; border: 1px solid #e1e1e1; border-radius: 6px;"
  loading="lazy"
  allow="clipboard-write">
</iframe>

<script>
function loadTicker() {
  var t = document.getElementById('ticker-input').value.trim().toUpperCase();
  if (!t) return;
  document.getElementById('stock-dashboard').src =
    'https://robinwyeo-stock-metrics.streamlit.app/?embed=true&ticker=' + encodeURIComponent(t);
}
document.getElementById('ticker-input').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') loadTicker();
});
</script>

<p style="text-align: center; margin-top: 0.75em;">
  <a href="https://robinwyeo-stock-metrics.streamlit.app" target="_blank" rel="noopener">
    Open the full dashboard in a new tab &rarr;
  </a>
</p>

> The app runs on Streamlit Community Cloud's free tier, so if it has been idle it may take ~30 seconds to wake up on first load. For the best experience (especially on mobile) use the "open in a new tab" link above.

### Composite Score

A single **relative 0–100** number that blends the eight factor group ranks into one verdict. A `90` means the stock looks better than ~90% of the S&P 500 once every factor group is combined as a weighted average. Unlike the bargain score, the composite score is a relative rank — it does not, by itself, say whether today's price is cheap.

Under the hood, every underlying signal is scored cross-sectionally against a monthly snapshot of the S&P 500: values are winsorized at the 1<sup>st</sup>/99<sup>th</sup> percentiles, z-scored within the stock's sector (falling back to the whole universe when a sector is too small), and mapped to a percentile through the normal CDF:

$$z = \frac{x - \mu_{\text{sector}}}{\sigma_{\text{sector}}}, \quad \text{pct} = \Phi(z) \times 100$$

Each factor group then averages the percentiles of its own sub-signals before entering the composite, so a group built from seven signals (like Quality) carries the same weight as a group built from one (like Momentum) — no single ratio can dominate just by having more variants of itself. The composite is the weighted average over whichever groups have data (weights renormalize when something is missing, and a Factor Coverage number tells you how much of the model actually ran):

$$\text{Composite} = \frac{\sum_{g} w_g \cdot \text{pct}_g}{\sum_{g} w_g}$$

The weights themselves lean on the factors with the strongest long-horizon evidence — **Value (25%)**, **Quality (25%)**, **Capital Discipline (12.5%)**, **Balance Sheet (10%)**, **GARP (10%)**, **Momentum (7.5%)**, **Low Volatility (5%)**, and **Earnings Revisions (5%)** — rather than being the output of a parameter search (see "How the weights and thresholds were set" below for why I moved away from searching).

### Factor Scorecard

The scorecard lays out the eight factor groups in four categories: **Valuation**, **Quality & Health**, **Returns & Capital**, and **Market & Sentiment**. Each row shows a percentile rank bar and color-coded dot: <span style="color:#e74c3c">**red (0–30, weak)**</span>, <span style="color:#f1c40f">**yellow (31–70, middling)**</span>, <span style="color:#2ecc71">**green (71–100, strong)**</span>. Groups without enough data show **N/A** in gray. Since each group is itself an average of ranked sub-signals, here's what actually goes into each one:

**Valuation — am I paying a sensible price?**
- **Value** — four cheapness measures, each ranked separately then averaged: earnings yield, free-cash-flow yield, book-to-market, and the Graham ratio (price relative to Graham's intrinsic-value estimate).

  $$\frac{\text{EBIT}}{\text{EV}}, \quad \frac{\text{FCF}}{\text{Market Cap}}, \quad \frac{\text{Book Equity}}{\text{Market Cap}}, \quad \frac{G}{P} \text{ where } G = \sqrt{22.5 \times \text{EPS} \times \text{BVPS}}$$

- **GARP** — Peter Lynch's dividend-adjusted PEG; growth plus income relative to what you pay for it.

  $$\text{GARP} = \frac{\text{EPS Growth (\%)} + \text{Dividend Yield (\%)}}{P/E}$$

**Quality & Health — is the business actually good, and can it survive?**
- **Quality / Profitability** — seven sub-signals ranked then averaged: gross profitability, ROE, ROA, profit margin, ROIC, earnings quality (Sloan's accruals — how much of reported profit is backed by real cash), and the Piotroski F-Score.

  $$\frac{\text{Gross Profit}}{\text{Total Assets}}, \quad \text{ROE}, \quad \text{ROA}, \quad \text{ROIC} = \frac{\text{EBIT}}{\text{Invested Capital}}$$

  $$\text{Accruals} = \frac{\text{Net Income} - \text{Operating Cash Flow}}{\text{Total Assets}}, \quad F = \sum_{i=1}^{9} f_i, \; f_i \in \{0,\,1\}$$

- **Balance Sheet Strength** — net cash relative to market cap, low leverage, and Altman's classic 5-ratio distress model.

  $$\frac{\text{Cash} - \text{Debt}}{\text{Market Cap}}, \quad \frac{1}{1 + D/E}, \quad Z = 1.2\,X_1 + 1.4\,X_2 + 3.3\,X_3 + 0.6\,X_4 + 1.0\,X_5$$

**Returns & Capital — how does management treat shareholders?**
- **Capital Discipline** — shareholder yield (dividends plus net buybacks as a share of market cap) and the investment factor, which penalizes empire-building asset growth.

  $$\text{Shareholder Yield} = \frac{\text{Dividends} + \text{Net Buybacks}}{\text{Market Cap}}, \quad \text{Investment} = -\frac{\text{Total Assets}_t - \text{Total Assets}_{t-1}}{\text{Total Assets}_{t-1}}$$

- **Momentum (12-1)** — trailing 12-month return, excluding the most recent month (to avoid short-term reversals).

  $$\text{Mom}_{12\text{-}1} = \frac{P_{t-1} - P_{t-12}}{P_{t-12}}$$

**Market & Sentiment — how is the stock behaving in the market?**
- **Low Volatility** — inverse of annualized volatility; steadier stocks rank higher.

  $$\frac{1}{\sigma_{\text{annual}}}, \quad \sigma_{\text{annual}} = \sigma_{\text{daily}} \times \sqrt{252}$$

- **Earnings Revisions** — analyst recommendation momentum: recent upgrades minus downgrades from published rating changes. (This one is live-only — it can't be reconstructed point-in-time, so it's excluded from the historical backtesting.)

  $$\text{Revisions} = \#\text{Upgrades} - \#\text{Downgrades}$$

### Bargain Score

Sitting next to the composite gauge, the Bargain Score answers a different question: *is the stock priced like a deal right now?* It is an **absolute 0–100** score built from fixed scales (not a percentile vs the S&P 500), so higher always means more of a bargain. Earlier versions of this model blended five inputs including RSI and analyst upside; after aligning everything toward long-horizon buy-and-hold, I cut it down to the three components that actually measure valuation (reweighting over whichever are available):

- **Margin of safety (40%)** — the Graham ratio (intrinsic-value estimate over price), scored linearly from 0.30 (score 0) to 1.30 (score 100). Above 1.0 means the price sits below Graham's estimate.

  $$G = \sqrt{22.5 \times \text{EPS} \times \text{BVPS}}, \quad \text{Graham Ratio} = \frac{G}{P}$$

- **Valuation vs own history (35%)** — where today's earnings yield sits within the stock's *own* trailing 5-year quarterly history, as a percentile. A stock can be expensive vs peers but cheap vs itself (and vice versa), and this catches that.

  $$\text{EY}_t = \frac{\text{EBIT}_t}{\text{EV}_t}, \quad \text{score} = \text{percentile of } \text{EY}_{\text{today}} \text{ within } \{\text{EY}_{t-20}, \ldots, \text{EY}_t\}$$

- **Discount from 52-week high (25%)** — drawdown from the yearly peak, scored linearly from 0% (score 0) to 30% (score 100).

  $$\text{52W Discount} = \frac{P_{52\text{W}} - P}{P_{52\text{W}}}$$

The 14-day RSI still appears on the dashboard but as a **timing indicator only** — it's a short-horizon mean-reversion signal that has no business inside a long-horizon valuation score, so it no longer contributes anything to the number. Both gauges share the same labels: Good (≥ 50), Fair (25–50), or Weak (≤ 25).

### Good-buy signal

The dashboard flags a name as a rough **"good buy"** only when all of these pass:

| Criterion | Threshold |
| :--- | :--- |
| Composite | ≥ 57.3 |
| Bargain | ≥ 49.4 |
| Consensus | Not Sell |

A strong business on factors alone is not enough if the price is stretched; conversely, a deep discount does not qualify if fundamentals do not clear the bar. Analyst implied upside used to be a hard gate here (≥ 15%) but is now shown for context only — price targets turned out to be too noisy to veto an otherwise sound buy-and-hold candidate.

### How the weights and thresholds were set

An earlier version of this model tuned the factor weights with a 5-fold cross-validated parameter search, which produced momentum-heavy weights that I'll admit always made me a little uneasy — searching over weight combinations on one universe and one period is a great way to overfit to a lucky regime. The current approach flips this around: the weights are **evidence-based priors** (quality- and value-led, informed by the academic factor literature), and the backtest's job is to *validate* them rather than discover them.

The validation harness replays history on S&P 500 constituents from **2010–2026** using SEC EDGAR point-in-time fundamentals (so no lookahead bias from restated financials) and price history. It compares a small set of named candidate weight schemes — the evidence-based priors, the old search-derived weights, and equal weights — on a gated dollar-cost-averaging buy-and-hold strategy with ~10 bps transaction costs, using bootstrap confidence intervals to check that any difference is real rather than noise. Performance is evaluated on **1-, 3-, and 5-year forward excess returns**, which matches how I actually invest (buy and hold) rather than a quarterly-churn strategy.

**Good-buy thresholds** are calibrated by bucketing composite and bargain scores against **3-year forward excess returns** and picking cutoffs where the excess turns reliably positive — that's where the oddly precise 57.3 and 49.4 come from. **Bargain weights** are validated by checking the long-horizon rank correlation between the bargain score and subsequent returns.

All live parameters are in [`config.yaml`](https://github.com/robinwyeo/financial-tools/blob/main/config.yaml); the dashboard sidebar shows the current values.

### Analyst Consensus

The analyst layer aggregates published Wall Street ratings into a single consensus label (Buy / Hold / Sell), shows the low, mean, and high 12-month price targets, and computes implied upside — how far that target sits above or below today's price. This is all **informational context** now: the only place analyst data still touches the scoring is the "not Sell" consensus filter and the earnings-revisions factor group.

### ETFs & mutual funds (US + Canada)

Since I regularly put money into ETFs and mutual funds, the dashboard now scores those too — including Canadian listings (use Yahoo's `.TO` suffix, e.g. `XEQT.TO` or `VFV.TO`, and prices display in C$). The catch is that most stock factors fundamentally can't be computed for a pooled fund: there's no balance sheet, no earnings, no Graham number, and no analyst price targets. Rather than pretending otherwise, funds get their own composite built from **six fund-appropriate factor groups**, ranked against a curated peer universe of ~170 well-known US and Canadian ETFs and mutual funds (within fund category where possible):

| Group | Signal | Weight |
| :--- | :--- | :--- |
| Low Cost | Expense ratio, inverted | 25% |
| Performance | 3y and 5y annualized total returns | 20% |
| Risk-Adjusted Return | Trailing 1y return / annualized volatility | 20% |
| Low Volatility | Inverse volatility + drawdown protection | 15% |
| Momentum | 12-1 month return | 10% |
| Income | Distribution yield | 10% |

Fees get the largest weight because they're the single most reliable predictor of a fund's long-run performance relative to its peers — one of the few genuinely robust findings in the fund literature. One quirk worth knowing: Yahoo doesn't carry Canadian mutual funds under their familiar fund codes (searching `TDB902` gets you nowhere); they live under opaque Morningstar-style IDs like `0P0000A0F2.TO`, so I've curated a list of verified symbols for popular Canadian funds in the repo.

## Caveats

This is a personal research tool, not investment advice. Factor scores and analyst targets are noisy, backward-looking inputs, and the model can be wrong. Data comes from a free third-party source and may be delayed or occasionally incomplete (Canadian ETFs, for example, don't report expense ratios through Yahoo, so their cost factor simply drops out of the composite and the coverage number reflects it).
