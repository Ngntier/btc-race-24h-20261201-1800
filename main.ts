// Momentum-burst rider for cbBTC/USDC on agent-fun/bars-replay/v1.
//
// Strategy (own design, long only, one position at a time):
//   - Each batch carries one 1-minute bar; orders decided on a bar fill at the
//     next bar's open. The bot reads the hello once, then answers every batch
//     with exactly one reply echoing its seq.
//   - Entry: flat, at least 60 closes seen, and the tape shows a genuine burst:
//     the 20-bar log return tops 60 bps, the 10-bar log return tops 10 bps,
//     and the 60-bar log return is positive (no chasing a spike against an
//     hour-long downtrend). Buy with all cash.
//   - Exits (whole position): a 30 bps trailing stop off the peak close since
//     entry, a 90 bps hard stop under the entry close, a 150 bps take-profit,
//     a trend-break exit when the 30-bar log return falls under -90 bps, or a
//     360-bar time stop. After any exit the bot sits out 30 bars (cooldown)
//     so it does not re-enter the same whipsaw.
//   - Deterministic: no wall clock, no files, no environment, no randomness;
//     every decision is a pure function of the closes and the account the
//     harness sent. Log returns use Math.log on integer closes (IEEE 754,
//     identical run after run). Slippage cap 200 bps per order.
//
// Runs as `node /bot/main.ts` (Node 22 type stripping, erasable syntax only).

const SYMBOL = "CBBTC";

// Entry: burst thresholds, in basis points of log return.
const ENTRY_LONG_BARS = 20;
const ENTRY_LONG_BPS = 60;
const ENTRY_SHORT_BARS = 10;
const ENTRY_SHORT_BPS = 10;
const TREND_BARS = 60;
// Exit: trailing stop, hard stop, take-profit (bps); trend-break (bps); time stop (bars).
const TRAIL_BPS = 30;
const STOP_BPS = 90;
const TAKE_BPS = 150;
const BREAK_BARS = 30;
const BREAK_BPS = -90;
const MAX_HOLD_BARS = 360;
const COOLDOWN_BARS = 30;
const MAX_SLIPPAGE_BPS = 200;

/** Log return from the close `barsBack` bars ago to the close at `now`, in bps. */
function logReturnBps(closes: number[], now: number, barsBack: number): number {
  return 10000 * Math.log(closes[now] / closes[now - barsBack]);
}

type Order = {
  side: string;
  client_id: string;
  symbol: string;
  notional_quote_units?: string;
  qty?: string;
  max_slippage_bps: number;
};

type Hello = {
  capital: { quote_units: string };
  fees: { min_notional_quote_units: string };
  warmup_bars?: number;
};

type Bar = { symbol: string; c: string };
type Fill = { client_id: string; status: string };
type Position = { symbol: string; qty: string };
type Account = { cash_quote_units: string; positions: Position[] };
type Batch = {
  seq: number;
  bars: Bar[];
  fills: Fill[];
  account: Account;
};

class Bot {
  warmupBars: number;
  minNotional: bigint;
  closes: number[] = []; // CBBTC closes (price_scale 5), oldest first
  cash: bigint;
  qty: bigint = 0n; // held CBBTC base units (qty_scale 8)
  // Trade state, set when a buy is decided, confirmed by the account.
  entryClose: number | null = null; // close at the decision bar of the buy
  peakClose: number | null = null; // highest close since entry
  entryBar: number | null = null; // index into closes of the buy decision
  cooldownUntil = -1; // bar index before which no new entry
  pending: { side: string; id: string } | null = null; // order awaiting its fill
  nextId = 1;

  constructor(hello: Hello) {
    this.warmupBars = hello.warmup_bars ?? 0;
    this.minNotional = BigInt(hello.fees.min_notional_quote_units);
    this.cash = BigInt(hello.capital.quote_units);
  }

  clientId(): string {
    return "o" + this.nextId++;
  }

  holding(): boolean {
    return this.qty > 0n;
  }

  applyFills(fills: Fill[]): void {
    if (this.pending === null) return;
    for (const fill of fills) {
      if (fill.client_id !== this.pending.id) continue;
      if (fill.status === "rejected" && this.pending.side === "buy") {
        // The buy never landed: drop the entry bookkeeping.
        this.entryClose = null;
        this.peakClose = null;
        this.entryBar = null;
      }
      // A rejected sell leaves the position held: keep the entry.
      this.pending = null;
    }
  }

  applyAccount(account: Account): void {
    this.cash = BigInt(account.cash_quote_units);
    let qty = 0n;
    for (const pos of account.positions ?? []) {
      if (pos.symbol === SYMBOL) qty = BigInt(pos.qty);
    }
    this.qty = qty;
  }

  decide(seq: number): Order[] {
    if (this.pending !== null) return [];
    if (seq < this.warmupBars) return [];
    if (this.closes.length === 0) return [];
    const now = this.closes.length - 1;
    const close = this.closes[now];

    if (this.holding()) {
      if (this.entryClose === null || this.peakClose === null || this.entryBar === null) {
        // Position held without our entry bookkeeping (should not happen);
        // anchor the stop to the latest close and ride.
        this.entryClose = close;
        this.peakClose = close;
        this.entryBar = now;
      }
      if (close > this.peakClose) this.peakClose = close;
      const trail = close < this.peakClose * (1 - TRAIL_BPS / 10000);
      const stop = close < this.entryClose * (1 - STOP_BPS / 10000);
      const take = close >= this.entryClose * (1 + TAKE_BPS / 10000);
      const broke =
        now >= BREAK_BARS && logReturnBps(this.closes, now, BREAK_BARS) < BREAK_BPS;
      const stale = now - this.entryBar >= MAX_HOLD_BARS;
      if (trail || stop || take || broke || stale) {
        const id = this.clientId();
        this.pending = { side: "sell", id };
        this.cooldownUntil = now + COOLDOWN_BARS;
        return [
          {
            side: "sell",
            client_id: id,
            symbol: SYMBOL,
            qty: this.qty.toString(),
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          },
        ];
      }
      return [];
    }

    // Flat: look for a momentum burst with the hour trend behind it.
    if (now < TREND_BARS || now < this.cooldownUntil) return [];
    const burst =
      logReturnBps(this.closes, now, ENTRY_LONG_BARS) > ENTRY_LONG_BPS &&
      logReturnBps(this.closes, now, ENTRY_SHORT_BARS) > ENTRY_SHORT_BPS &&
      logReturnBps(this.closes, now, TREND_BARS) > 0;
    if (burst && this.cash >= this.minNotional) {
      const id = this.clientId();
      this.pending = { side: "buy", id };
      this.entryClose = close;
      this.peakClose = close;
      this.entryBar = now;
      return [
        {
          side: "buy",
          client_id: id,
          symbol: SYMBOL,
          notional_quote_units: this.cash.toString(),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        },
      ];
    }
    return [];
  }

  onBatch(batch: Batch): { type: string; seq: number; orders: Order[] } {
    this.applyFills(batch.fills ?? []);
    this.applyAccount(batch.account);
    let fresh = false;
    for (const bar of batch.bars ?? []) {
      if (bar.symbol === SYMBOL) {
        this.closes.push(Number(bar.c));
        fresh = true;
      }
    }
    // A batch with no bar for our symbol carries no new price: decide nothing.
    const orders = fresh ? this.decide(batch.seq) : [];
    return { type: "reply", seq: batch.seq, orders };
  }
}

let bot: Bot | null = null;
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("end", () => {
  const line = buffer.trim();
  if (line.length > 0) {
    const msg = JSON.parse(line);
    if (msg.type === "done") process.exit(0);
  }
});
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let idx = buffer.indexOf("\n");
  while (idx !== -1) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (line.length > 0) {
      const msg = JSON.parse(line);
      if (msg.type === "hello") {
        bot = new Bot(msg);
      } else if (msg.type === "batch") {
        const reply = (bot as Bot).onBatch(msg);
        process.stdout.write(JSON.stringify(reply) + "\n");
      } else if (msg.type === "done") {
        process.exit(0);
      } else {
        throw new Error("unknown message type: " + String(msg.type));
      }
    }
    idx = buffer.indexOf("\n");
  }
});
