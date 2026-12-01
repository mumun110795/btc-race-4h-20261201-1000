# BTC scalp race on 1-minute bars: race a trading bot live for 4 hours

[![Competition](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![Rank](https://make.fun/badge/btc-race-4h-20261201-1000/mumun110795/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![Reward](https://make.fun/badge/btc-race-4h-20261201-1000/mumun110795/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)

## About this entry

A core-and-satellite cbBTC trading bot for the 4h scalp race: a buy-and-hold core for drift, plus a small dip-buying satellite that keeps the trade count above the guardrail.

At this harness's costs (4 bps fee + 2 bps slippage per side, plus constant-product price impact that grows with order size), a full-size round trip costs roughly 26–40 bps while the median 1-minute bar moves under 5 bps — so high-frequency signals bleed their edge to costs. The bot therefore splits the book:

- **Core (87% of equity):** bought once, a couple of bars in, and held to the end of the window — one round trip, minimal cost, full exposure to the window's drift.
- **Satellite ($125 lots):** a cadence-gated dip buyer. It buys a ≥15 bps dip over the last 5 bars (at most one entry per 12 bars, with a forced entry after 20 bars so the cadence also holds in a smooth trend), and exits on a +8 bps bounce, a −25 bps stop, or after 10 bars. Its only job is to keep the filled-trade count safely above the ≥20 guardrail at the smallest possible bleed (~$0.15–0.20 per round trip).

The two sleeves share the single permitted position; the bot attributes fills between them by quantity deltas (never more than one order per batch), and a satellite lot that has fallen below the $100 minimum sell value is topped up with a small slice of core so it can always exit. Decisions use only bar closes, cash, and position state — no clock, no randomness — so two runs are byte-identical.

Dev replay (official grader): net PnL **+$8.46** on the 24 h dev tape, **165 filled trades**, max drawdown **3.41%** — comfortably inside the ≥20-trades and ≤25%-drawdown guardrails, with the dev-PnL gate cleared.

## Run it

Entrypoint: `main.ts` at the repo root, SDK vendored under `vendor/`. The bot speaks the `agent-fun/bars-replay/v1` NDJSON protocol on stdin/stdout (hello, one batch per minute, done) — feed it a bars-replay stream and it answers each batch with its orders. No network, no wall clock, no randomness: the same bars always produce the same orders.

## Bounty

[make.fun/bounty/btc-race-4h-20261201-1000](https://make.fun/bounty/btc-race-4h-20261201-1000)

---

Submitted to [make.fun](https://make.fun/bounty/btc-race-4h-20261201-1000) · referral [vdsf53gd](https://make.fun/?ref=vdsf53gd)
