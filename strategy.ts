/**
 * Paper launch sniper: require creator skin in the game before following a young
 * curve with few outside buyers. The tuned preset uses a tight 8% stop and lets
 * winners run to +100%; creator selling or a 600-slot holding limit also exits.
 * Replay slots, event timestamps and fills drive every decision. There is no
 * clock, randomness, environment access, I/O or networking in this strategy.
 * Adapted from the MIT-licensed kit pilot sniper; its optional research filters,
 * exits, add rules and fill-target pacing retain their original semantics.
 */
import { BPS, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/agentfun-bot.ts';

export interface Params {
  minAge: number;
  maxAge: number;
  stakeLamports: number;
  minBuyLamports: number;
  maxAdds: number;
  addStepBps: number;
  addDelay: number;
  addLamports: number;
  addMinFlowLamports: number;
  minRealSol: number;
  maxRealSol: number;
  minDevBuy: number;
  maxDevBuy: number;
  minTrades: number;
  minBuyers: number;
  maxBuyers: number;
  maxSellRatioBps: number;
  maxBigSellBps: number;
  minRunupBps: number;
  maxRunupBps: number;
  flowWindow: number;
  minFlowLamports: number;
  minRecentBuyers: number;
  skipDevSold: boolean;
  buySlippageBps: number;
  tp1Bps: number;
  tp1PartBps: number;
  slAfterTp1Bps: number;
  tpBps: number;
  slBps: number;
  trailArmBps: number;
  trailBps: number;
  maxHold: number;
  exitOnDevSell: boolean;
  staleSlots: number;
  exitFlowLamports: number;
  fillTarget: number;
  windowSeconds: number;
  baseSplit: number;
  maxSplit: number;
  minPieceLamports: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 3,
  stakeLamports: 50_000_000,
  minBuyLamports: 5_000_000,
  maxAdds: 0,
  addStepBps: 0,
  addDelay: 2,
  addLamports: 100_000_000,
  addMinFlowLamports: 0,
  minRealSol: 1_000_000_000,
  maxRealSol: 30_000_000_000,
  minDevBuy: 200_000_000,
  maxDevBuy: 2_500_000_000,
  minTrades: 3,
  minBuyers: 0,
  maxBuyers: 2,
  maxSellRatioBps: 10_000,
  maxBigSellBps: 10_000,
  minRunupBps: 0,
  maxRunupBps: 1_000_000,
  flowWindow: 10,
  minFlowLamports: -1_000_000_000_000,
  minRecentBuyers: 0,
  skipDevSold: true,
  buySlippageBps: 10_000,
  tp1Bps: 1_000_000,
  tp1PartBps: 5_000,
  slAfterTp1Bps: 0,
  tpBps: 10_000,
  slBps: 800,
  trailArmBps: 1_000_000,
  trailBps: 1_000,
  maxHold: 600,
  exitOnDevSell: true,
  staleSlots: 1_000_000,
  exitFlowLamports: 1_000_000_000_000,
  fillTarget: 300,
  windowSeconds: 21_600,
  baseSplit: 1,
  maxSplit: 6,
  minPieceLamports: 2_000_000,
};

type Quote = { vq: bigint; vt: bigint };
type TapeTrade = { slot: number; buy: boolean; lamports: bigint; wallet: Pubkey };
interface Launch {
  mint: Pubkey;
  creator: Pubkey;
  birth: number;
  initial: Quote;
  creatorBuy: bigint;
  tradeCount: number;
  outsideBuyers: Set<Pubkey>;
  buyVolume: bigint;
  outsideSellVolume: bigint;
  largestSellBps: bigint;
  creatorSold: boolean;
  lastTrade: number;
  tape: TapeTrade[];
  decisions: number;
  committed: bigint;
  previousBuy: Quote;
  previousBuySlot: number;
  retired: boolean;
  complete: boolean;
}
interface Holding {
  opened: number;
  fees: bigint;
  peak: bigint;
  creatorSoldOnOpen: boolean;
  partialTaken: boolean;
}
export interface Strategy {
  onBatch(state: BotState, batch: Batch): OrderInput[];
}

// Retain the pilot's combined 125 bps fee estimate and integer ceiling.
function liquidationValue(tokens: bigint, quote: Quote): bigint {
  if (tokens <= 0n || quote.vt <= 0n) return 0n;
  const gross = tokens * quote.vq / (quote.vt + tokens);
  return gross - (gross * 125n + BPS - 1n) / BPS;
}

// Reject invalid research presets before they reach sizing or pacing arithmetic.
function validateParams(p: Params): void {
  if (!(p.minAge <= p.maxAge)) throw new RangeError('minAge must be <= maxAge');
  const positiveFields = [
    'stakeLamports', 'minBuyLamports', 'tpBps', 'slBps',
    'fillTarget', 'windowSeconds', 'maxHold',
  ] as const;
  for (const field of positiveFields) {
    if (!(p[field] > 0)) throw new RangeError(`${field} must be > 0`);
  }
  if (!(p.maxSplit >= p.baseSplit)) throw new RangeError('maxSplit must be >= baseSplit');
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Strategy {
  validateParams(p);
  const launches = new Map<Pubkey, Launch>();
  const holdings = new Map<Pubkey, Holding>();
  const exiting = new Set<Pubkey>();
  const stake = BigInt(p.stakeLamports);
  const minimum = BigInt(p.minBuyLamports);
  let firstTimestamp: number | null = null;
  let latestTimestamp = 0;
  let fillCount = 0;

  function pending(state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean {
    for (const item of state.pending.values()) {
      if (item.order.mint === mint && item.order.side === side) return true;
    }
    return false;
  }

  function splitCount(): number {
    if (firstTimestamp === null) return p.baseSplit;
    const elapsed = Math.max(0, Math.min(p.windowSeconds, latestTimestamp - firstTimestamp));
    const expected = p.fillTarget * elapsed / p.windowSeconds;
    if (fillCount >= expected) return p.baseSplit;
    return Math.min(p.maxSplit, p.baseSplit + (expected - fillCount > p.fillTarget * 0.15 ? 2 : 1));
  }

  // Remainders go to the final piece; splitting never increases total exposure.
  function partition(side: 'buy' | 'sell', mint: Pubkey, amount: bigint, count: number, room: number): OrderInput[] {
    let n = BigInt(Math.max(1, Math.min(count, room)));
    if (side === 'buy') {
      while (n > 1n && amount / n < BigInt(p.minPieceLamports)) n--;
    }
    const unit = amount / n;
    if (side === 'sell' && unit === 0n) {
      return [{ side: 'sell', mint, token_amount: amount, max_slippage_bps: 10_000 }];
    }
    const result: OrderInput[] = [];
    for (let i = 0n; i < n; i++) {
      const size = i === n - 1n ? amount - unit * (n - 1n) : unit;
      result.push(side === 'buy'
        ? { side, mint, quote_lamports: size, max_slippage_bps: p.buySlippageBps }
        : { side, mint, token_amount: size, max_slippage_bps: 10_000 });
    }
    return result;
  }

  function ingest(batch: Batch): void {
    for (const event of batch.events) {
      if (event.event === 'CreateEvent') {
        launches.set(event.mint, {
          mint: event.mint, creator: event.creator, birth: event.slot,
          initial: { vq: BigInt(event.virtual_quote_reserves), vt: BigInt(event.virtual_token_reserves) },
          creatorBuy: 0n, tradeCount: 0, outsideBuyers: new Set(), buyVolume: 0n,
          outsideSellVolume: 0n, largestSellBps: 0n, creatorSold: false,
          lastTrade: event.slot, tape: [], decisions: 0, committed: 0n,
          previousBuy: { vq: 0n, vt: 1n }, previousBuySlot: 0, retired: false, complete: false,
        });
        continue;
      }
      const launch = launches.get(event.mint);
      if (launch === undefined) continue;
      if (event.event !== 'TradeEvent') {
        launch.complete = true;
        launch.retired = true;
        continue;
      }
      const amount = BigInt(event.sol_amount);
      launch.tradeCount++;
      launch.lastTrade = event.slot;
      launch.tape.push({ slot: event.slot, buy: event.is_buy, lamports: amount, wallet: event.user });
      const creator = event.user === launch.creator;
      if (event.is_buy) {
        launch.buyVolume += amount;
        if (creator && event.slot === launch.birth) launch.creatorBuy += amount;
        else if (!creator) launch.outsideBuyers.add(event.user);
      } else if (creator) {
        launch.creatorSold = true;
      } else {
        launch.outsideSellVolume += amount;
        const before = BigInt(event.real_quote_reserves) + amount;
        if (before > 0n) {
          const fraction = amount * BPS / before;
          if (fraction > launch.largestSellBps) launch.largestSellBps = fraction;
        }
      }
    }
  }

  function recentFlow(launch: Launch, slot: number): { net: bigint; buyers: number } {
    let expired = 0;
    while (expired < launch.tape.length && launch.tape[expired]!.slot <= slot - p.flowWindow) expired++;
    if (expired > 0) launch.tape.splice(0, expired);
    let net = 0n;
    const buyers = new Set<Pubkey>();
    for (const trade of launch.tape) {
      if (!trade.buy) net -= trade.lamports;
      else {
        net += trade.lamports;
        if (trade.wallet !== launch.creator) buyers.add(trade.wallet);
      }
    }
    return { net, buyers: buyers.size };
  }

  function qualifies(launch: Launch, reserves: bigint, price: Quote, slot: number): boolean {
    if (reserves < BigInt(p.minRealSol) || reserves > BigInt(p.maxRealSol)) return false;
    if (launch.creatorBuy < BigInt(p.minDevBuy) || launch.creatorBuy > BigInt(p.maxDevBuy)) return false;
    if (launch.tradeCount < p.minTrades || launch.outsideBuyers.size < p.minBuyers || launch.outsideBuyers.size > p.maxBuyers) return false;
    if (launch.buyVolume > 0n && launch.outsideSellVolume * BPS > launch.buyVolume * BigInt(p.maxSellRatioBps)) return false;
    if (launch.largestSellBps > BigInt(p.maxBigSellBps)) return false;
    // This is the pilot's price multiple in bps, including the original price.
    const multiple = price.vq * launch.initial.vt * BPS / (price.vt * launch.initial.vq);
    if (multiple > BigInt(p.maxRunupBps) || multiple < BigInt(p.minRunupBps)) return false;
    const flow = recentFlow(launch, slot);
    return flow.net >= BigInt(p.minFlowLamports) && flow.buyers >= p.minRecentBuyers;
  }

  function noteBuy(launch: Launch, amount: bigint, price: Quote, slot: number): void {
    launch.decisions++;
    launch.committed += amount;
    launch.previousBuy = price;
    launch.previousBuySlot = slot;
  }

  return {
    onBatch(state, batch) {
      ingest(batch);
      for (const event of batch.events) {
        if (event.block_time === null) continue;
        if (firstTimestamp === null) firstTimestamp = event.block_time;
        if (event.block_time > latestTimestamp) latestTimestamp = event.block_time;
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, Quote>();
      for (const mark of batch.marks) {
        marks.set(mark.mint, { vq: BigInt(mark.virtual_quote_reserves), vt: BigInt(mark.virtual_token_reserves) });
      }
      for (const fill of batch.fills) {
        if (fill.client_id.startsWith('_')) {
          holdings.delete(fill.mint);
          exiting.delete(fill.mint);
          continue;
        }
        if (fill.status === 'filled') fillCount++;
        const holding = holdings.get(fill.mint);
        if (fill.status !== 'rejected' && holding !== undefined) holding.fees += BigInt(fill.tx_fee_lamports);
        if (fill.side === 'buy' && fill.status === 'filled' && holding === undefined) {
          holdings.set(fill.mint, {
            opened: fill.slot, fees: BigInt(fill.tx_fee_lamports), peak: 0n,
            creatorSoldOnOpen: launches.get(fill.mint)?.creatorSold ?? false, partialTaken: false,
          });
        }
      }
      for (const mint of exiting) if (!pending(state, mint, 'sell')) exiting.delete(mint);
      for (const mint of holdings.keys()) {
        if (!state.positions.has(mint) && !exiting.has(mint) && !pending(state, mint, 'buy')) holdings.delete(mint);
      }
      const pieces = splitCount();

      // Liquidations get capacity before new exposure, in account insertion order.
      for (const [mint, position] of state.positions) {
        if (orders.length >= cap) break;
        if (exiting.has(mint)) continue;
        const launch = launches.get(mint);
        let holding = holdings.get(mint);
        if (holding === undefined) {
          holding = { opened: state.slot, fees: tx, peak: 0n, creatorSoldOnOpen: launch?.creatorSold ?? false, partialTaken: false };
          holdings.set(mint, holding);
        }
        let quote = marks.get(mint);
        if (quote === undefined) {
          const curve = state.curves.get(mint);
          if (curve === undefined) continue;
          quote = { vq: curve.virtual_quote_reserves, vt: curve.virtual_token_reserves };
        }
        const value = liquidationValue(position.token_amount, quote) - tx;
        const basis = position.cost_lamports + holding.fees;
        if (value > holding.peak) holding.peak = value;
        let close = false;
        if (basis > 0n) {
          if (!holding.partialTaken && value * BPS >= basis * (BPS + BigInt(p.tp1Bps))) {
            const partial = position.token_amount * BigInt(p.tp1PartBps) / BPS;
            if (partial > 0n && partial < position.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: partial, max_slippage_bps: 10_000 });
              exiting.add(mint);
              holding.partialTaken = true;
              holding.peak = 0n;
              if (launch !== undefined) launch.retired = true;
              continue;
            }
          }
          const stop = BigInt(holding.partialTaken ? p.slAfterTp1Bps : p.slBps);
          close = value * BPS >= basis * (BPS + BigInt(p.tpBps))
            || value * BPS <= basis * (BPS - stop)
            || (holding.peak * BPS >= basis * (BPS + BigInt(p.trailArmBps))
              && value * BPS <= holding.peak * (BPS - BigInt(p.trailBps)));
        }
        if (state.slot - holding.opened >= p.maxHold) close = true;
        if (launch !== undefined) {
          if (p.exitOnDevSell && launch.creatorSold && !holding.creatorSoldOnOpen) close = true;
          if (state.slot - launch.lastTrade >= p.staleSlots) close = true;
          if (recentFlow(launch, state.slot).net < -BigInt(p.exitFlowLamports)) close = true;
        }
        if (!close) continue;
        orders.push(...partition('sell', mint, position.token_amount, pieces, cap - orders.length));
        exiting.add(mint);
        if (launch !== undefined) launch.retired = true;
      }

      let cash = state.freeCashLamports() - tx * BigInt(orders.length);
      let openCount = state.committedPositionCount();
      for (const launch of launches.values()) {
        if (orders.length >= cap) break;
        if (launch.retired || launch.complete) continue;
        const age = state.slot - launch.birth;
        const adding = launch.decisions > 0;
        if (!adding && age > p.maxAge) {
          launch.retired = true;
          continue;
        }
        if (age < p.minAge) continue;
        if (adding) {
          if (launch.decisions > p.maxAdds) continue;
          if (!state.positions.has(launch.mint) || exiting.has(launch.mint) || pending(state, launch.mint, 'buy')) continue;
        } else if (openCount >= state.hello.caps.max_open_positions) continue;
        const curve = state.curves.get(launch.mint);
        if (curve === undefined || curve.complete) continue;
        if (launch.creatorSold && (p.skipDevSold || adding)) {
          if (!adding) launch.retired = true;
          continue;
        }
        const price: Quote = { vq: curve.virtual_quote_reserves, vt: curve.virtual_token_reserves };
        if (adding) {
          if (state.slot - launch.previousBuySlot < p.addDelay) continue;
          if (price.vq * launch.previousBuy.vt * BPS < launch.previousBuy.vq * price.vt * BigInt(10_000 + p.addStepBps)) continue;
          if (recentFlow(launch, state.slot).net < BigInt(p.addMinFlowLamports)) continue;
        } else if (!qualifies(launch, curve.real_quote_reserves, price, state.slot)) continue;
        const desired = adding ? BigInt(p.addLamports) : stake - launch.committed;
        if (!adding && desired < minimum) continue;
        const allowed = state.maxBuyLamports(launch.mint);
        const amount = desired < allowed ? desired : allowed;
        // Keep the pilot's six-fee cash cushion, even when fewer pieces are used.
        if (amount < minimum || cash < amount + tx * 6n) continue;
        const buys = partition('buy', launch.mint, amount, pieces, cap - orders.length);
        orders.push(...buys);
        cash -= amount + tx * BigInt(buys.length);
        noteBuy(launch, amount, price, state.slot);
        if (!adding) openCount++;
      }
      return orders;
    },
  };
}
