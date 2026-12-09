/**
 * Hyperliquid Info API client (read-only). Shapes checked against mainnet responses on 2026-12-09.
 * Weight/rate limits: keep polling modest; prefer the WS for books and mids.
 */
import { parseDailyDescription, type DailyMarketSpec } from "@kyma/core";

export interface HlOutcome {
  outcome: number;
  name: string;
  description: string;
  sideSpecs: { name: string }[];
  quoteToken: string;
  venue?: string;
  deployerFeeScale?: string;
}

export interface HlOutcomeMeta {
  outcomes: HlOutcome[];
  questions: unknown[];
  deployers: unknown[];
  feeScale: string;
}

export interface HlSettledOutcome {
  spec: HlOutcome;
  settleFraction: string;
  details: string;
}

export interface HlLevel {
  px: string;
  sz: string;
  n: number;
}

export interface HlBook {
  coin: string;
  time: number;
  levels: [HlLevel[], HlLevel[]];
}

export interface HlCandle {
  t: number;
  T: number;
  s: string;
  i: string;
  o: string;
  c: string;
  h: string;
  l: string;
  v: string;
  n: number;
}

export interface HlTrade {
  coin: string;
  side: "A" | "B";
  px: string;
  sz: string;
  time: number;
  hash: string;
  tid: number;
}

export interface HlSpotBalance {
  coin: string;
  token?: number;
  total: string;
  hold: string;
  entryNtl: string;
}

export class HlInfo {
  constructor(
    private readonly url = "https://api.hyperliquid.xyz/info",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async post<T>(body: unknown, retries = 3): Promise<T> {
    let last: unknown;
    for (let i = 0; i <= retries; i++) {
      try {
        const res = await this.fetchImpl(this.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (res.status === 429) throw new Error("rate limited");
        if (!res.ok) throw new Error(`HL info ${res.status}`);
        return (await res.json()) as T;
      } catch (e) {
        last = e;
        await new Promise((r) => setTimeout(r, 400 * 2 ** i));
      }
    }
    throw last instanceof Error ? last : new Error(String(last));
  }

  outcomeMeta() {
    return this.post<HlOutcomeMeta>({ type: "outcomeMeta" });
  }

  async settledOutcome(outcome: number): Promise<HlSettledOutcome | null> {
    const r = await this.post<HlSettledOutcome | null>({ type: "settledOutcome", outcome });
    return r && typeof r === "object" && "spec" in r ? r : null;
  }

  l2Book(coin: string) {
    return this.post<HlBook>({ type: "l2Book", coin });
  }

  allMids() {
    return this.post<Record<string, string>>({ type: "allMids" });
  }

  candles(coin: string, interval: "1m" | "5m" | "15m" | "1h" | "1d", startTime: number, endTime: number) {
    return this.post<HlCandle[]>({ type: "candleSnapshot", req: { coin, interval, startTime, endTime } });
  }

  recentTrades(coin: string) {
    return this.post<HlTrade[]>({ type: "recentTrades", coin });
  }

  spotClearinghouseState(user: string) {
    return this.post<{ balances: HlSpotBalance[] }>({ type: "spotClearinghouseState", user });
  }

  /** Perp mark prices: [meta, assetCtxs]. */
  async perpMarks(): Promise<Record<string, number>> {
    const [meta, ctxs] = await this.post<[{ universe: { name: string }[] }, { markPx: string }[]]>({ type: "metaAndAssetCtxs" });
    const out: Record<string, number> = {};
    meta.universe.forEach((u, i) => {
      const c = ctxs[i];
      if (c) out[u.name] = Number(c.markPx);
    });
    return out;
  }

  /** Active daily priceBinary markets (Recurring, period 1d) for BTC/ETH/HYPE/SOL. */
  async dailyMarkets(): Promise<DailyMarketSpec[]> {
    const meta = await this.outcomeMeta();
    return meta.outcomes
      .map((o) => parseDailyDescription(o.outcome, o.name, o.description))
      .filter((x): x is DailyMarketSpec => x !== null);
  }
}

/** Best ask / bid in 1e8 from an outcome book. levels[0] = bids, levels[1] = asks. */
export function topOfBook(book: HlBook): { bid8: bigint | null; ask8: bigint | null } {
  const toPx8 = (s: string) => BigInt(Math.round(Number(s) * 1e8));
  const bid = book.levels[0]?.[0];
  const ask = book.levels[1]?.[0];
  return { bid8: bid ? toPx8(bid.px) : null, ask8: ask ? toPx8(ask.px) : null };
}

/** USDC cost to buy `shares` walking the ask side; returns null if depth is insufficient. */
export function costToBuy(book: HlBook, shares: number): { avgPx: number; cost: number; filled: number } {
  let left = shares;
  let cost = 0;
  for (const lvl of book.levels[1] ?? []) {
    const sz = Number(lvl.sz);
    const take = Math.min(sz, left);
    cost += take * Number(lvl.px);
    left -= take;
    if (left <= 0) break;
  }
  const filled = shares - Math.max(left, 0);
  return { avgPx: filled > 0 ? cost / filled : 0, cost, filled };
}

/** Shares buyable with `usdc` within `maxPx` on the ask side. */
export function depthWithin(book: HlBook, usdc: number, maxPx: number): { shares: number; cost: number } {
  let left = usdc;
  let shares = 0;
  let cost = 0;
  for (const lvl of book.levels[1] ?? []) {
    const px = Number(lvl.px);
    if (px > maxPx) break;
    const can = Math.min(Number(lvl.sz), Math.floor(left / px));
    if (can <= 0) break;
    shares += can;
    cost += can * px;
    left -= can * px;
  }
  return { shares, cost };
}
