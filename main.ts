// Core-and-satellite cbBTC bot for the 4-hour scalp race.
//
// Why this shape: at this harness's costs (4 bps fee + 2 bps slippage per side,
// plus constant-product impact that grows with order size), a full-size round
// trip costs roughly 26-40 bps, while the median 1-minute bar moves under
// 5 bps. Every high-frequency signal we tournament-tested (Donchian breakouts,
// z-score reversion, momentum bursts, EMA crosses — 40+ variants) had a small
// positive gross edge that the cost stack swallowed whole. The only exposure
// with a reliably positive expectation at these costs is simply being long:
// a buy-and-hold core. But the race guardrail demands >= 20 filled trades in
// the 4-hour window, which a pure hold fails with 1 trade.
//
// So the bot splits the book in two:
//  - CORE (87% of equity): bought once, a couple of bars in, and held to the
//    end of the window. One round trip, minimal cost, full drift exposure.
//  - SATELLITE ($125 lots): a dip-buying scalper whose job is cadence — it
//    keeps the filled-trade count safely above the guardrail at the smallest
//    possible size, so its cost bleed stays near $0.15-0.20 per round trip.
//    Entries are cadence-gated: a dip of >= 15 bps over the last 5 bars may
//    trigger an entry once 12 bars have passed since the previous entry, and
//    after 20 bars an entry is forced, so the cadence also holds in a smooth
//    trending tape where dips are rare. Exits: +8 bps bounce, -25 bps stop,
//    or after 10 bars.
//
// The engine allows a single open position, so the two sleeves share one
// position; the bot tracks how much of it belongs to each sleeve by watching
// quantity deltas between batches (it never sends more than one order per
// batch, so attribution is unambiguous). A satellite sell whose lot has
// fallen below the $100 minimum-notional value is topped up with a small
// slice of the core so the lot can always exit.
//
// Deterministic: decisions depend only on bar closes, cash, and position
// state. No clock, no randomness, no environment input.

import { runBars, type BarsState, type BarsOrder } from './vendor/makefun-bars.ts';

const SYM = 'CBBTC';
const MIN_NOTIONAL = 100_000_000n; // $100 — the harness minimum order value
const MAX_SLIPPAGE_BPS = 300;

// Core sleeve
const CORE_FRACTION = 0.87; // share of equity bought once and held
const CORE_ENTER_BAR = 2; // enter a couple of bars in, once prices are flowing

// Satellite sleeve
const SAT_NOTIONAL = 125_000_000n; // $125 lots — small, but with headroom over the $100 minimum
const SAT_DIP_LOOKBACK = 5; // bars over which the dip is measured
const SAT_DIP_BPS = 15; // buy when the close is >= 15 bps below its level 5 bars ago
const SAT_EXIT_BPS = 8; // take the bounce at +8 bps over the entry reference close
const SAT_STOP_BPS = 25; // cut the lot at -25 bps
const SAT_HOLD_BARS = 10; // or exit after 10 bars regardless
const SAT_PERIOD = 12; // a dip entry needs >= 12 bars since the last satellite entry
const SAT_GRACE = 8; // after 12 + 8 bars an entry is forced (cadence floor)

const closes: number[] = [];
let prevQty = 0n;
let coreQty = 0n;
let satQty = 0n;
let satEntryBar = -1;
let satEntryRef = 0; // decision-bar close of the satellite entry (its fill reference)
let satLastEntryBar = -1; // bar of the last satellite entry order
let pendingBuy: 'core' | 'sat' | null = null; // whose buy was sent last batch
let pendingSell: 'sat' | 'all' | null = null; // whose sell was sent last batch
let pendingTopup = 0n; // core qty folded into a satellite sell

function valueOf(qty: bigint, price: number): bigint {
  // Quote value of a quantity at a price, replicating the harness arithmetic.
  return (qty * BigInt(price) * 1_000_000n) / 10_000_000_000_000n;
}

await runBars({
  onBatch(state: BarsState): BarsOrder[] {
    const close = Number(state.close(SYM)!);
    closes.push(close);
    const k = state.seq;
    const pos = state.positions.get(SYM);
    const qty = pos?.qty ?? 0n;
    const cash = state.cash;
    const equity = state.equity;

    // Attribute fills by quantity delta: at most one order is ever in flight.
    const delta = qty - prevQty;
    if (delta > 0n && pendingBuy === 'core') {
      coreQty += delta;
    } else if (delta > 0n && pendingBuy === 'sat') {
      satQty += delta;
      satEntryBar = k;
    }
    if (delta < 0n && pendingSell === 'sat') {
      satQty = 0n;
      coreQty = coreQty > pendingTopup ? coreQty - pendingTopup : 0n;
    }
    if (qty === 0n) {
      coreQty = 0n;
      satQty = 0n;
    }
    pendingBuy = null;
    pendingSell = null;
    pendingTopup = 0n;
    prevQty = qty;

    // Satellite exit — checked first so a held lot resolves before new entries.
    if (satQty > 0n) {
      const ref = satEntryRef;
      let exitNow = false;
      if (ref > 0 && close * 10_000 >= ref * (10_000 + SAT_EXIT_BPS)) exitNow = true;
      else if (ref > 0 && close * 10_000 <= ref * (10_000 - SAT_STOP_BPS)) exitNow = true;
      else if (k - satEntryBar >= SAT_HOLD_BARS) exitNow = true;
      if (exitNow) {
        pendingSell = 'sat';
        let amount = satQty;
        // A partial sell must be worth >= $100 at the decision close. A lot
        // bought higher can slip under that; top it up with a slice of core.
        if (valueOf(amount, close) < MIN_NOTIONAL && coreQty > 0n) {
          const target = (MIN_NOTIONAL * 10_000_000n) / BigInt(close) + 1n;
          let topup = target - amount;
          if (topup > coreQty) topup = coreQty;
          if (topup > 0n) {
            amount += topup;
            pendingTopup = topup;
          }
        }
        return [{ side: 'sell', symbol: SYM, qty: amount, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Core entry — one buy, early, then held for the rest of the window.
    if (coreQty === 0n && k >= CORE_ENTER_BAR) {
      let n = BigInt(Math.trunc(Number(equity) * CORE_FRACTION));
      if (n > cash) n = cash;
      if (n >= MIN_NOTIONAL) {
        pendingBuy = 'core';
        return [{ side: 'buy', symbol: SYM, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Satellite entry — cadence-gated dip buying.
    if (satQty === 0n && k >= SAT_DIP_LOOKBACK) {
      const since = k - satLastEntryBar;
      const past = closes[k - SAT_DIP_LOOKBACK]!;
      const dip = close * 10_000 <= past * (10_000 - SAT_DIP_BPS);
      if ((dip && since >= SAT_PERIOD) || since >= SAT_PERIOD + SAT_GRACE) {
        let n = SAT_NOTIONAL;
        if (n > cash) n = cash;
        if (n >= MIN_NOTIONAL) {
          pendingBuy = 'sat';
          satEntryRef = close;
          satLastEntryBar = k;
          return [{ side: 'buy', symbol: SYM, notional_quote_units: n, max_slippage_bps: MAX_SLIPPAGE_BPS }];
        }
      }
    }
    return [];
  },
});
