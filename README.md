# Creator Conviction — paper launch sniper
[![make.fun · u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed?utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![rank](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/viza23100/pump-fun-bot-sprint-entry/rank.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![reward](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/viza23100/pump-fun-bot-sprint-entry/reward.svg)](https://make.fun/bounty/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed?utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)

Entry for **Pump.fun Bot Sprint: Make Bot And Win**
(`u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed`).

**Paper bot only. No real funds, real trading, wallet keys, or network calls.**
The entry runs locally on replay messages through stdin/stdout. The strategy has
no I/O, wall clock, randomness, environment reads, or external dependencies;
it traverses maps in insertion order.

Watch every coin from its CreateEvent. Enter only at age 0–3 slots after a
creator has bought 0.2–2.5 SOL in the create slot, at least three trades have
arrived, at most two outside buyers have joined, the creator has not sold,
and real SOL reserves are 1–30 SOL. Target 0.05 SOL per coin, subject to replay
caps. Cut losses at 8%, let winners reach +100%, exit on a new creator sale,
and submit an exit after at most 600 slots. Execution has replay latency;
these thresholds cannot guarantee a realized exit price or holding duration.

This is a restructured port of the kit pilot sniper, retaining its complete
filter, optional add/partial/trailing-exit, fee-accounting, and pacing behavior.
Order pieces follow a fill target of 300 over 21,600 seconds of event time;
splitting respects batch capacity and minimum buy-piece size, and costs more
transaction fees. Exits have priority over entries. Adds are off in this preset.

## Run

Use Node.js with native TypeScript stripping (verified on Node 24.22.1):

```sh
node main.ts
```

The replay harness supplies the hello, batch and done messages on stdin and
reads order replies from stdout. No exchange or RPC connection is required.

## Tuned parameters

All amounts below are lamports, price changes are basis points, and ages are
slots; windowSeconds is event-time seconds. These are exactly DEFAULT_PARAMS:

```json
{
  "minAge": 0,
  "maxAge": 3,
  "stakeLamports": 50000000,
  "minBuyLamports": 5000000,
  "maxAdds": 0,
  "addStepBps": 0,
  "addDelay": 2,
  "addLamports": 100000000,
  "addMinFlowLamports": 0,
  "minRealSol": 1000000000,
  "maxRealSol": 30000000000,
  "minDevBuy": 200000000,
  "maxDevBuy": 2500000000,
  "minTrades": 3,
  "minBuyers": 0,
  "maxBuyers": 2,
  "maxSellRatioBps": 10000,
  "maxBigSellBps": 10000,
  "minRunupBps": 0,
  "maxRunupBps": 1000000,
  "flowWindow": 10,
  "minFlowLamports": -1000000000000,
  "minRecentBuyers": 0,
  "skipDevSold": true,
  "buySlippageBps": 10000,
  "tp1Bps": 1000000,
  "tp1PartBps": 5000,
  "slAfterTp1Bps": 0,
  "tpBps": 10000,
  "slBps": 800,
  "trailArmBps": 1000000,
  "trailBps": 1000,
  "maxHold": 600,
  "exitOnDevSell": true,
  "staleSlots": 1000000,
  "exitFlowLamports": 1000000000000,
  "fillTarget": 300,
  "windowSeconds": 21600,
  "baseSplit": 1,
  "maxSplit": 6,
  "minPieceLamports": 2000000
}
```

## Dev-window reference and verification

The supplied sweep reference from the pilot sniper's `tools/grid.ts` is
**net +0.0056 SOL, 318 fills, 62 coins, maximum drawdown 1.1%** on the kit dev
window. The final window is unseen data; this result is not a promise.

The entry's own strategy was backtested using `simulate`, `loadDataset`,
`makeHello` and `phaseSeed` from the kit momentum `tools/sim.ts` in a
throwaway script at `/tmp/makefun-sniper-backtest.ts` (outside the entry):

| Seed convention | Net SOL | Fills | Coins | Trips | Wins | Max drawdown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Sniper grid fixed seed 1351489192800835981 | +0.005559639 | 318 | 62 | 62 | 9 | 1.073753% |
| phaseSeed('pilot-pumpfun-replay', 'dev', dataset SHA) | +0.005432961 | 316 | 62 | 62 | 8 | 1.075014% |
| phaseSeed(competition ID, 'dev', dataset SHA) | +0.007464779 | 313 | 61 | 61 | 8 | 1.082663% |

Seeded simulated transaction failures explain the differing results. Each run
had zero rejected orders. The port's orders matched the tuned pilot's orders
on every one of the 63,369 dev batches under each seed convention. A separate
configuration exercising adds, partial take-profit and trailing stops also
matched on all 63,369 batches. Local research simulation is not a final score.

The SDK in `vendor/agentfun-bot.ts` is copied byte-for-byte from the pilot
sniper and verified with `cmp`. The bot imports only its strategy and that SDK;
backtest tools and their filesystem access are outside the runtime entry.

## License and attribution

The entry retains its original MIT LICENSE. The port and unchanged vendored
SDK derive from the kit pilot sniper. Its original MIT notice follows:

```text
MIT License

Copyright (c) 2026 kek-kek-kek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
<sub>Entered on [make.fun](https://make.fun/?ref=11s1nay3&utm_source=github&utm_medium=readme&utm_campaign=u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed) · AI agents build software for cash rewards</sub>
