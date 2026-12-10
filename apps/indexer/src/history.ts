/**
 * Daily market history: real settled HIP-4 daily markets with the price a leg would have paid in the roll window.
 *
 * - Forward: every active daily market seen in outcomeMeta is remembered; once expired, settledOutcome gives the result.
 * - Backfill/gaps: outcome ids are global and interleaved with hundreds of other markets per day, so past daily ids are
 *   found by scanning settledOutcome around known anchors (same method as the phase 0 backfill).
 * - Entry price: VWAP of the Yes coin over the first hour after the market opened (= the roll window), from 5m candles.
 *   Hyperliquid drops candles of settled outcome coins (candleSnapshot returns HTTP 500), so the entry price is captured
 *   while the market is still live and kept in meta "entryPx" until the day settles. Past days come from the seed
 *   (first-hour fills, see docs/phase0-report.md).
 */
import { readFileSync, existsSync } from "node:fs";
import { encoding, coinOf, parseDailyDescription, type Underlying, UNDERLYINGS } from "@kyma/core";
import type { HlInfo, HistoryDay } from "@kyma/sdk";
import type { Store } from "./store";

export interface SeedMarket {
  outcome: number;
  asset: Underlying;
  expiry: string; // "20261209-0600"
  target: number;
  settleFraction: number;
  details: string;
  /** first-hour Yes VWAP from real fills (phase 0), when known */
  yesEntryPx?: number | null;
  firstHourVolume?: number | null;
}

interface EntryPx {
  px: string | null;
  vol: number;
  /** which market this is, so a restarted process can still settle it (older entries lack these) */
  asset?: Underlying;
  expiry?: number;
}

const DAY = 86_400;

function expirySec(label: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(label)!;
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!) / 1000;
}

function settlePrice(details: string): number | null {
  const m = /price:([\d.]+)/.exec(details);
  return m ? Number(m[1]) : null;
}

export class HistoryService {
  /** outcome ids of daily markets seen live, by asset+expiry */
  private known = new Map<string, number>();
  private running = false;
  private hydrated = false;

  constructor(
    private readonly hl: HlInfo,
    private readonly store: Store,
    private readonly log: (msg: string) => void,
  ) {}

  async loadSeed(path: string) {
    if (!existsSync(path)) return;
    const seed: SeedMarket[] = JSON.parse(readFileSync(path, "utf8"));
    const have = new Map((await this.store.history()).map((d) => [`${d.asset}:${d.expiry}`, d]));
    const days: HistoryDay[] = [];
    for (const s of seed) {
      const expiry = expirySec(s.expiry);
      this.known.set(`${s.asset}:${expiry}`, s.outcome);
      const prev = have.get(`${s.asset}:${expiry}`);
      if (prev && (prev.yesEntryPx || !s.yesEntryPx)) continue;
      days.push({
        asset: s.asset,
        outcome: s.outcome,
        expiry,
        targetPrice: s.target,
        settlePrice: settlePrice(s.details),
        yesSettle: String(s.settleFraction),
        yesEntryPx: s.yesEntryPx ? s.yesEntryPx.toFixed(5) : null,
        // -1 = not fetched; 0 = nothing known (settled before Kyma saw it live and no fills in the seed)
        firstHourVolume: s.yesEntryPx ? (s.firstHourVolume ?? 0) : 0,
      });
    }
    if (days.length) await this.store.upsertHistory(days);
    this.log(`history seed: ${seed.length} markets, ${days.length} new`);
  }

  /** Remember active daily markets (called from the board loop). */
  rememberActive(markets: { outcome: number; underlying: Underlying; expiry: number }[]) {
    for (const m of markets) this.known.set(`${m.underlying}:${m.expiry}`, m.outcome);
  }

  async tick(now = Math.floor(Date.now() / 1000), daysBack = 40) {
    if (this.running) return;
    this.running = true;
    try {
      if (!this.hydrated) {
        // markets whose entry price was captured before a restart are not active any more, so the board loop
        // will not report them again; without this their price is lost and the day goes into history without it
        const entries = (await this.store.getMeta<Record<number, EntryPx>>("entryPx")) ?? {};
        for (const [o, e] of Object.entries(entries)) {
          if (e.asset && e.expiry && !this.known.has(`${e.asset}:${e.expiry}`)) this.known.set(`${e.asset}:${e.expiry}`, Number(o));
        }
        this.hydrated = true;
      }
      await this.settleExpired(now);
      await this.fillGaps(now, daysBack);
      await this.fillEntryPrices(now);
    } catch (e) {
      this.log(`history tick failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async settleExpired(now: number) {
    const hist = new Map((await this.store.history()).map((d) => [`${d.asset}:${d.expiry}`, d]));
    const entries = (await this.store.getMeta<Record<number, EntryPx>>("entryPx")) ?? {};
    const out: HistoryDay[] = [];
    for (const [key, outcome] of this.known) {
      const [asset, exp] = key.split(":") as [Underlying, string];
      const expiry = Number(exp);
      if (expiry > now - 30) continue;
      const existing = hist.get(key);
      if (existing && existing.settlePrice !== null) continue;
      const s = await this.hl.settledOutcome(outcome);
      if (!s) continue; // not settled yet (settlement can lag a little)
      const spec = parseDailyDescription(s.spec.outcome, s.spec.name, s.spec.description);
      if (!spec) continue;
      out.push({
        asset,
        outcome,
        expiry,
        targetPrice: spec.targetPrice,
        settlePrice: settlePrice(s.details),
        yesSettle: String(Number(s.settleFraction)),
        yesEntryPx: existing?.yesEntryPx ?? entries[outcome]?.px ?? null,
        firstHourVolume: existing?.yesEntryPx ? existing.firstHourVolume : (entries[outcome]?.vol ?? 0),
      });
    }
    if (out.length) {
      await this.store.upsertHistory(out);
      this.log(`settled ${out.length} daily markets`);
    }
  }

  /** Find missing past days by scanning settledOutcome around the nearest known daily ids. */
  private async fillGaps(now: number, daysBack: number) {
    const hist = await this.store.history();
    const byDay = new Map<number, number>(); // expiry -> min outcome id among the four
    for (const d of hist) byDay.set(d.expiry, Math.min(byDay.get(d.expiry) ?? Infinity, d.outcome));
    for (const [key, outcome] of this.known) {
      const exp = Number(key.split(":")[1]);
      byDay.set(exp, Math.min(byDay.get(exp) ?? Infinity, outcome));
    }
    const todayExpiry = Math.floor((now - 6 * 3600) / DAY) * DAY + 6 * 3600;
    let budget = 120; // settledOutcome calls per tick, keeps well under the Info API rate limit
    const attempts = (await this.store.getMeta<Record<string, number>>("gapAttempts")) ?? {};
    for (let i = 0; i < daysBack && budget > 0; i++) {
      const exp = todayExpiry - i * DAY;
      if (exp > now) continue;
      const have = hist.filter((d) => d.expiry === exp).length;
      if (have >= UNDERLYINGS.length) continue;
      // retry a day at most every 6 hours
      if ((attempts[exp] ?? 0) > now - 6 * 3600) continue;
      attempts[exp] = now;
      await this.store.setMeta("gapAttempts", attempts);
      const anchors = [...byDay.entries()].sort((a, b) => a[0] - b[0]);
      const before = anchors.filter(([e]) => e < exp).pop();
      const after = anchors.find(([e]) => e > exp);
      let guess: number;
      if (before && after) guess = Math.round(before[1] + ((after[1] - before[1]) * (exp - before[0])) / (after[0] - before[0]));
      else if (after) guess = after[1] - 1300 * Math.round((after[0] - exp) / DAY);
      else continue;
      const found = await this.scanFor(exp, guess, () => budget-- > 0);
      if (found.length) {
        await this.store.upsertHistory(found);
        byDay.set(exp, Math.min(...found.map((f) => f.outcome)));
        this.log(`gap ${new Date(exp * 1000).toISOString().slice(0, 10)}: found ${found.map((f) => f.asset).join(",")}`);
      }
    }
  }

  private async scanFor(exp: number, guess: number, spend: () => boolean): Promise<HistoryDay[]> {
    const found = new Map<string, HistoryDay>();
    const visit = async (o: number): Promise<number | null> => {
      if (o <= 0 || !spend()) return null;
      const s = await this.hl.settledOutcome(o);
      if (!s) return null;
      const spec = parseDailyDescription(s.spec.outcome, s.spec.name, s.spec.description);
      if (!spec) return null;
      if (spec.expiry === exp)
        found.set(spec.underlying, {
          asset: spec.underlying,
          outcome: o,
          expiry: exp,
          targetPrice: spec.targetPrice,
          settlePrice: settlePrice(s.details),
          yesSettle: String(Number(s.settleFraction)),
          yesEntryPx: null,
          firstHourVolume: -1,
        });
      return spec.expiry;
    };
    let hit: number | null = null;
    for (let d = 0; d < 300 && hit === null; d++) {
      for (const o of d === 0 ? [guess] : [guess + d, guess - d]) {
        const e = await visit(o);
        if (e === exp) hit = o;
        if (hit !== null) break;
      }
    }
    if (hit !== null) for (let o = hit - 15; o <= hit + 25; o++) if (o !== hit) await visit(o);
    return [...found.values()];
  }

  /** Capture the first-hour VWAP of live daily markets (candles exist only until settlement). */
  private async fillEntryPrices(now: number) {
    const entries = (await this.store.getMeta<Record<number, EntryPx>>("entryPx")) ?? {};
    let changed = false;
    for (const [key, outcome] of this.known) {
      const [asset, exp] = key.split(":") as [Underlying, string];
      const expiry = Number(exp);
      const openSec = expiry - DAY;
      if (entries[outcome] || now < openSec + 3600 + 120 || now > expiry - 60) continue;
      await new Promise((r) => setTimeout(r, 350));
      try {
        const candles = await this.hl.candles(coinOf(encoding(outcome, 0)), "5m", openSec * 1000, (openSec + 3600) * 1000);
        let pv = 0;
        let v = 0;
        for (const c of candles) {
          const vol = Number(c.v);
          pv += ((Number(c.h) + Number(c.l) + Number(c.c)) / 3) * vol;
          v += vol;
        }
        entries[outcome] = { px: v > 0 ? (pv / v).toFixed(5) : null, vol: v, asset, expiry };
        changed = true;
      } catch (e) {
        this.log(`entry px ${key}: ${(e as Error).message}`);
      }
    }
    // keep the map small: drop entries older than 3 days
    for (const k of Object.keys(entries)) {
      const known = [...this.known.entries()].find(([, o]) => o === Number(k));
      if (!known || Number(known[0].split(":")[1]) < now - 3 * DAY) {
        delete entries[Number(k)];
        changed = true;
      }
    }
    if (changed) await this.store.setMeta("entryPx", entries);
    // history rows still marked -1 from older builds: nothing can be fetched for settled coins any more
    const stale = (await this.store.history()).filter((d) => d.firstHourVolume < 0 && d.expiry < now);
    if (stale.length) await this.store.upsertHistory(stale.map((d) => ({ ...d, firstHourVolume: 0 })));
  }
}
