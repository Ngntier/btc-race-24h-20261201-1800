# BTC Race 24h — Momentum-Burst Rider (cbBTC/USDC)

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Ngntier/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Ngntier/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A trading bot for the make.fun competition
`btc-race-24h-20261201-1800`: it trades Coinbase Wrapped BTC (cbBTC) against
USDC on 1-minute on-chain bars, long only, starting from 1,000 USDC.

## Strategy

Momentum-burst rider with a trend filter and tight exits:

- **Entry:** flat, with at least 60 closes seen, when the 20-bar log return
  tops +60 bps, the 10-bar log return tops +10 bps, and the 60-bar log
  return is positive. Buys with all cash.
- **Exits (whole position):** 30 bps trailing stop off the peak close since
  entry, 90 bps hard stop under the entry close, 150 bps take-profit,
  trend-break exit when the 30-bar return falls under −90 bps, or a 360-bar
  time stop. After any exit the bot sits out 30 bars before re-entering.

## Running

Node 22, standard library only. Speaks `agent-fun/bars-replay/v1`
(NDJSON on stdin/stdout):

```sh
node main.ts
```

Deterministic: no wall clock, no files, no environment, no randomness — every
decision is a pure function of the bars and the account the harness sends.

## Dev-window result

Graded locally with `makefun grade-local`: net PnL **+$17.67** on the 24h
dev window (30 Nov 18:00Z – 1 Dec 18:00Z), 8 trades (4 round trips), max
drawdown 0.87%. Two runs produce byte-identical action logs.

---

<sub>Entered on [make.fun](https://make.fun/?ref={referral_code}&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
