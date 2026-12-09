/**
 * Today's board: the four live daily markets with Up/Down prices from the merged HIP-4 book.
 * Yes book only: Up ask = Yes ask, Down ask = 1 - Yes bid (books are merged, brief §3.1).
 * Live via Hyperliquid WS (l2Book per coin), with REST polling as a fallback.
 */
import WebSocket from "ws";
import { coinOf, encoding, nextSettlement, rollWindow, UNDERLYINGS, type DailyMarketSpec, type Underlying } from "@kyma/core";
import type { BoardMarket, BoardResponse, HlBook, HlInfo } from "@kyma/sdk";

interface Top {
  bid: number | null;
  ask: number | null;
  time: number;
}

const fmtPx = (x: number | null) => (x === null ? null : x.toFixed(5).replace(/0+$/, "").replace(/\.$/, ""));

export class BoardService {
  markets: DailyMarketSpec[] = [];
  private tops = new Map<string, Top>();
  private marks: Record<string, number> = {};
  private ws: WebSocket | null = null;
  private subscribed = new Set<string>();
  lastMetaPoll: number | null = null;
  lastBookUpdate: number | null = null;
  onChange: ((b: BoardResponse) => void) | null = null;
  onMarkets: ((m: DailyMarketSpec[]) => void) | null = null;
  /** roll-window BBO samples per asset for the p_est spread (brief §3.3) */
  spreadSamples: Record<string, number[]> = {};

  constructor(
    private readonly hl: HlInfo,
    private readonly wsUrl: string,
    private readonly log: (m: string) => void,
  ) {}

  async start() {
    await this.pollMeta();
    await this.pollMarks();
    await this.pollBooks();
    this.connect();
    // outcomeMeta: fast around the 06:00 UTC roll, slow otherwise
    const metaLoop = async () => {
      await this.pollMeta().catch((e) => this.log(`meta: ${e.message}`));
      const now = Date.now() / 1000;
      const sinceRoll = (now - 6 * 3600) % 86_400;
      setTimeout(metaLoop, sinceRoll < 900 || sinceRoll > 86_340 ? 5_000 : 60_000);
    };
    setTimeout(metaLoop, 5_000);
    setInterval(() => this.pollMarks().catch((e) => this.log(`marks: ${e.message}`)), 10_000).unref();
    setInterval(() => {
      if (!this.lastBookUpdate || Date.now() / 1000 - this.lastBookUpdate > 15) this.pollBooks().catch(() => {});
    }, 5_000).unref();
  }

  private async pollMeta() {
    const daily = await this.hl.dailyMarkets();
    // keep the soonest expiry per asset (the current market)
    const best = new Map<Underlying, DailyMarketSpec>();
    for (const m of daily) {
      const cur = best.get(m.underlying);
      if (!cur || m.expiry < cur.expiry) best.set(m.underlying, m);
    }
    const next = UNDERLYINGS.map((u) => best.get(u)).filter((x): x is DailyMarketSpec => !!x);
    const changed = next.map((m) => m.outcome).join() !== this.markets.map((m) => m.outcome).join();
    this.markets = next;
    this.lastMetaPoll = Math.floor(Date.now() / 1000);
    if (changed) {
      this.log(`daily markets: ${next.map((m) => `${m.underlying}#${m.outcome}`).join(" ")}`);
      this.onMarkets?.(next);
      this.resubscribe();
      await this.pollBooks();
    }
  }

  private async pollMarks() {
    this.marks = await this.hl.perpMarks();
    this.emit();
  }

  private async pollBooks() {
    await Promise.all(
      this.markets.map(async (m) => {
        const coin = coinOf(encoding(m.outcome, 0));
        try {
          this.applyBook(await this.hl.l2Book(coin));
        } catch {
          /* keep last */
        }
      }),
    );
    this.emit();
  }

  private applyBook(b: HlBook) {
    const bid = b.levels[0]?.[0];
    const ask = b.levels[1]?.[0];
    const top: Top = { bid: bid ? Number(bid.px) : null, ask: ask ? Number(ask.px) : null, time: Math.floor(b.time / 1000) };
    this.tops.set(b.coin, top);
    this.lastBookUpdate = Math.floor(Date.now() / 1000);
    const m = this.markets.find((x) => coinOf(encoding(x.outcome, 0)) === b.coin);
    if (m && top.bid !== null && top.ask !== null && rollWindow(this.lastBookUpdate, 60).inWindow) {
      const arr = (this.spreadSamples[m.underlying] ??= []);
      arr.push(top.ask - top.bid);
      if (arr.length > 5000) arr.shift();
    }
  }

  private connect() {
    try {
      this.ws = new WebSocket(this.wsUrl);
    } catch (e) {
      this.log(`ws connect: ${(e as Error).message}`);
      return;
    }
    const ws = this.ws;
    ws.on("open", () => {
      this.subscribed.clear();
      this.resubscribe();
      ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "outcomeMetaUpdates" } }));
    });
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.channel === "l2Book" && msg.data?.coin) {
          this.applyBook(msg.data as HlBook);
          this.emit();
        } else if (msg.channel === "outcomeMetaUpdates") {
          this.pollMeta().catch(() => {});
        }
      } catch {
        /* ignore */
      }
    });
    const ping = setInterval(() => ws.readyState === ws.OPEN && ws.send(JSON.stringify({ method: "ping" })), 30_000);
    ws.on("close", () => {
      clearInterval(ping);
      setTimeout(() => this.connect(), 3_000);
    });
    ws.on("error", (e) => this.log(`ws: ${e.message}`));
  }

  private resubscribe() {
    const ws = this.ws;
    if (!ws || ws.readyState !== ws.OPEN) return;
    const want = new Set(this.markets.map((m) => coinOf(encoding(m.outcome, 0))));
    for (const c of this.subscribed) {
      if (!want.has(c)) ws.send(JSON.stringify({ method: "unsubscribe", subscription: { type: "l2Book", coin: c } }));
    }
    for (const c of want) {
      if (!this.subscribed.has(c)) ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "l2Book", coin: c } }));
    }
    this.subscribed = want;
  }

  private emitTimer: NodeJS.Timeout | null = null;
  private emit() {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.onChange?.(this.snapshot());
    }, 250);
  }

  snapshot(now = Math.floor(Date.now() / 1000)): BoardResponse {
    const markets: BoardMarket[] = this.markets.map((m) => {
      const t = this.tops.get(coinOf(encoding(m.outcome, 0)));
      const upAsk = t?.ask ?? null;
      const upBid = t?.bid ?? null;
      const downAsk = upBid !== null ? 1 - upBid : null;
      const downBid = upAsk !== null ? 1 - upAsk : null;
      return {
        asset: m.underlying,
        outcome: m.outcome,
        expiry: m.expiry,
        targetPrice: m.targetPrice,
        markPrice: this.marks[m.underlying] ?? null,
        up: { ask: fmtPx(upAsk), bid: fmtPx(upBid), multiple: upAsk ? +(1 / upAsk).toFixed(4) : null },
        down: { ask: fmtPx(downAsk), bid: fmtPx(downBid), multiple: downAsk ? +(1 / downAsk).toFixed(4) : null },
        estNextPx: fmtPx(Math.min(0.99, 0.5 + this.spreadEstimate(m.underlying) / 2))!,
      };
    });
    const rw = rollWindow(now, 60);
    return { updatedAt: now, settlesAt: nextSettlement(now), roll: { inWindow: rw.inWindow, endsAt: rw.endsAt }, markets };
  }

  /** p_est spread per asset in price units (0.02 = 2 cents); default 0.02 until samples exist. */
  spreadEstimate(asset: Underlying): number {
    const s = this.spreadSamples[asset];
    if (!s || s.length < 20) return 0.02;
    const sorted = [...s].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  }
}
