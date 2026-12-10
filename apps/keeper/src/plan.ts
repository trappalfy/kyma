/**
 * Pure planning: what the keeper would send and when. No I/O here, so every rule is unit-tested.
 */
import { BPS, limitPx8, type Underlying } from "@kyma/core";
import type { HlBook } from "@kyma/sdk";

export const DAY = 86_400;
export const SETTLE_OFFSET = 21_600; // 06:00 UTC

/** First 06:00 UTC strictly after `t` (StreakLogic.nextSettleTime). */
export function nextSettleTime(t: number): number {
  if (t < SETTLE_OFFSET) return SETTLE_OFFSET;
  return (Math.floor((t - SETTLE_OFFSET) / DAY) + 1) * DAY + SETTLE_OFFSET;
}

// ---------------------------------------------------------------- registry

export interface DailyMarket {
  asset: Underlying;
  underlying: number; // index in UNDERLYINGS
  outcome: number;
  expiry: number;
}

export interface RegistryAction {
  fn: "register";
  args: [day: number, underlying: number, outcome: number, expiry: number];
  asset: Underlying;
  note: string;
}

/**
 * OutcomeRegistry.register(day, underlying, outcome, expiry) is accepted only inside [expiry - 1 day, + window).
 * `registered(day, u)` returns the outcome already stored, or null.
 */
export function planRegistry(
  now: number,
  markets: DailyMarket[],
  windowSec: number,
  registered: (day: number, underlying: number) => number | null,
): { actions: RegistryAction[]; notes: string[] } {
  const actions: RegistryAction[] = [];
  const notes: string[] = [];
  for (const m of markets) {
    if (m.expiry % DAY !== 6 * 3600) {
      notes.push(`${m.asset}: expiry ${m.expiry} is not 06:00 UTC, skipped`);
      continue;
    }
    const day = Math.floor(m.expiry / DAY);
    const start = m.expiry - DAY;
    const have = registered(day, m.underlying);
    if (have !== null) {
      if (have !== m.outcome) notes.push(`${m.asset}: MISMATCH registry has #${have}, outcomeMeta has #${m.outcome}`);
      continue;
    }
    if (now < start || now >= start + windowSec) {
      notes.push(`${m.asset}: #${m.outcome} not registered; window is ${iso(start)} to ${iso(start + windowSec)}`);
      continue;
    }
    actions.push({ fn: "register", args: [day, m.underlying, m.outcome, m.expiry], asset: m.asset, note: `window ends ${iso(start + windowSec)}` });
  }
  return { actions, notes };
}

// ---------------------------------------------------------------- slices against a real book

export interface SlicePlan {
  slice: number;
  notBefore: number;
  capital6: bigint;
  limitPx8: bigint | null;
  shares: number;
  cost6: bigint;
  avgPx: number;
  /** why nothing was bought */
  reason?: string;
}

export interface EntryPlan {
  capital6: bigint;
  slices: SlicePlan[];
  shares: number;
  cost6: bigint;
  fillBps: bigint;
  belowMinFill: boolean;
}

/**
 * Split `capital6` into `slices` IOC buys over the roll window and walk the ask side of `book` for each one.
 * Conservative: the book is consumed across slices and never refills. Whole shares only (lot = 1 share).
 * The limit per slice is min(bestAsk * (1 + slip), maxPx) at 5 significant figures, as the vault computes it on chain.
 */
export function planEntry(args: {
  book: HlBook;
  capital6: bigint;
  slices: number;
  windowStart: number;
  windowSec: number;
  slipBps: bigint;
  minPx8: bigint;
  maxPx8: bigint;
  minFillBps: bigint;
}): EntryPlan {
  const asks = (args.book.levels[1] ?? []).map((l) => ({ px8: BigInt(Math.round(Number(l.px) * 1e8)), sz: Math.floor(Number(l.sz)) }));
  const n = Math.max(1, args.slices);
  const part = args.capital6 / BigInt(n);
  const out: SlicePlan[] = [];
  let totalShares = 0;
  let totalCost6 = 0n;
  let carry = 0n; // unspent capital from earlier slices rolls into the next
  for (let k = 0; k < n; k++) {
    const capital6 = (k === n - 1 ? args.capital6 - part * BigInt(n - 1) : part) + carry;
    const notBefore = args.windowStart + Math.floor((k * args.windowSec) / n);
    const best = asks.find((a) => a.sz > 0);
    if (!best) {
      out.push({ slice: k, notBefore, capital6, limitPx8: null, shares: 0, cost6: 0n, avgPx: 0, reason: "no asks" });
      carry = capital6;
      continue;
    }
    if (best.px8 < args.minPx8 || best.px8 > args.maxPx8) {
      out.push({ slice: k, notBefore, capital6, limitPx8: null, shares: 0, cost6: 0n, avgPx: 0, reason: `best ask ${fmt8(best.px8)} outside ${fmt8(args.minPx8)}..${fmt8(args.maxPx8)}` });
      carry = capital6;
      continue;
    }
    const limit = limitPx8(best.px8, args.slipBps, args.maxPx8);
    // IOC at `limit`: buy whole shares, never spend more than the slice capital (cost rounded up to 1e-6 like the core math)
    let left6 = capital6;
    let shares = 0;
    let cost6 = 0n;
    for (const a of asks) {
      if (a.sz <= 0) continue;
      if (a.px8 > limit) break;
      const costPer6 = (a.px8 + 99n) / 100n; // px8 -> 1e6, ceil
      const can = Math.min(a.sz, Number(left6 / costPer6));
      if (can <= 0) break;
      a.sz -= can;
      shares += can;
      cost6 += BigInt(can) * costPer6;
      left6 -= BigInt(can) * costPer6;
    }
    out.push({ slice: k, notBefore, capital6, limitPx8: limit, shares, cost6, avgPx: shares ? Number(cost6) / 1e6 / shares : 0 });
    carry = left6;
    totalShares += shares;
    totalCost6 += cost6;
  }
  const fillBps = args.capital6 > 0n ? (totalCost6 * BPS) / args.capital6 : 0n;
  return { capital6: args.capital6, slices: out, shares: totalShares, cost6: totalCost6, fillBps, belowMinFill: fillBps < args.minFillBps };
}

// ---------------------------------------------------------------- streak duties

/** Mirrors KymaShared.StreakStatus. Never reorder. */
export const STATUS = ["Pending", "Live", "Rolling", "Won", "Busted", "Closing", "Closed", "Paid", "Redeemed"] as const;

export interface StreakView {
  id: bigint;
  status: number;
  currentLeg: number; // 0-based
  nLegs: number;
  /** USDC that rides on the current leg (fixes the slice count at slice 0) */
  capital6: bigint;
  legSlices: number;
  slicesSent: number; // bitmap
  openTime: number;
  entryStart: number;
  entryEnd: number;
  lastSliceTime: number;
  updateNonce: bigint;
  pushedNonce: bigint;
  /** expiry of the current leg's market (0 if not known yet) */
  legExpiry: number;
  /** expiry of the previous leg (its settle time starts this leg's roll window); 0 for leg 1 */
  prevExpiry: number;
  /** set while the current leg's shares sit on HyperCore (Live or Closing, before expiry): what the account must hold */
  held?: HeldLeg;
}

export interface HeldLeg {
  account: string;
  /** spot token name of the outcome side, `+<encoding>` */
  token: string;
  shares8: bigint;
  /** USDC the vault recorded on the account right after the entry */
  usdc8: bigint;
}

export type Duty =
  | { fn: "enterLeg"; streakId: bigint; slice: number; why: string }
  | { fn: "confirmLeg"; streakId: bigint; why: string }
  | { fn: "settleLeg"; streakId: bigint; why: string }
  | { fn: "markOutOfBounds"; streakId: bigint; why: string };

export interface EntryWindow {
  start: number;
  end: number;
  /** roll windows: slices spread over the window (see sliceDue); right after an open: every slice right away */
  spaced: boolean;
}

/**
 * Entry window of the current leg, mirroring StreakLogic._startLeg:
 * - after the first slice the contract has fixed it (entryStart, entryEnd);
 * - legs 2+: the roll window at the previous leg's expiry;
 * - leg 1: one window right after the open (today's market), else the next roll window (that day's market).
 * Null while the leg cannot start yet (waiting for the roll, previous expiry unknown).
 */
export function entryWindow(s: StreakView, now: number, rollWindowSec: number): EntryWindow | null {
  const roll = nextSettleTime(s.openTime);
  if (s.slicesSent !== 0) return { start: s.entryStart, end: s.entryEnd, spaced: s.currentLeg > 0 || s.entryStart >= roll };
  if (s.currentLeg > 0) return s.prevExpiry ? { start: s.prevExpiry, end: s.prevExpiry + rollWindowSec, spaced: true } : null;
  if (now >= roll) return { start: roll, end: roll + rollWindowSec, spaced: true };
  const openEnd = s.openTime + rollWindowSec;
  return now < openEnd ? { start: s.openTime, end: Math.min(openEnd, roll), spaced: false } : null;
}

/** Latest time a leg with no slice sent can still start; after it `markOutOfBounds` closes the streak. */
export function entryDeadline(s: StreakView, rollWindowSec: number): number | null {
  if (STATUS[s.status] === "Pending") return nextSettleTime(s.openTime) + rollWindowSec;
  if (STATUS[s.status] === "Rolling" && s.currentLeg > 0 && s.prevExpiry) return s.prevExpiry + rollWindowSec;
  return null;
}

/** Mirrors StreakLogic._startLeg: slices of at least `minSlice6` (HyperCore rejects orders under 10 USDC), at most `rollSlices`. */
export function slicesFor(capital6: bigint, rollSlices: number, minSlice6: bigint): number {
  if (minSlice6 <= 0n) return rollSlices;
  const bySize = Number(capital6 / minSlice6);
  return bySize >= rollSlices ? rollSlices : Math.max(1, bySize);
}

/**
 * When the keeper sends slice k of n in a roll window: start + (k + 1) * window / (n + 1). The books are thinnest in the
 * first minutes after 06:00, so even slice 0 waits (a one-order leg goes at 06:30). Always at or after the contract's
 * notBefore (start + k * window / n), since (k + 1) / (n + 1) >= k / n for k < n.
 */
export function sliceDue(w: EntryWindow, k: number, n: number): number {
  return w.spaced ? w.start + Math.floor(((k + 1) * (w.end - w.start)) / (n + 1)) : w.start;
}

export interface DutyParams {
  rollSlices: number;
  rollWindowSec: number;
  confirmDelaySec: number;
  minSliceValue6: bigint;
}

export function dutiesFor(s: StreakView, now: number, p: DutyParams): Duty[] {
  const st = STATUS[s.status];
  const out: Duty[] = [];
  if (st === "Pending" || st === "Rolling") {
    const sentAny = s.slicesSent !== 0;
    if (!sentAny) {
      const deadline = entryDeadline(s, p.rollWindowSec);
      if (deadline !== null && now >= deadline) {
        out.push({ fn: "markOutOfBounds", streakId: s.id, why: "entry window ended with no slice sent" });
        return out;
      }
    }
    const w = entryWindow(s, now, p.rollWindowSec);
    if (w && now >= w.start && now < w.end) {
      // the contract fixes the count at slice 0, which always goes first; before that, compute it the same way
      const slices = s.legSlices || slicesFor(s.capital6, p.rollSlices, p.minSliceValue6);
      for (let k = 0; k < slices; k++) {
        if (s.slicesSent & (1 << k)) continue;
        const due = sliceDue(w, k, slices);
        if (now >= due) out.push({ fn: "enterLeg", streakId: s.id, slice: k, why: `slice ${k + 1}/${slices} due ${iso(due)}` });
        break; // one slice per tick, in order
      }
    }
    // final confirm only: after every slice (or the entry end) and the confirm delay. Interim confirms cost a tx each.
    const allSent = s.legSlices > 0 && s.slicesSent === (1 << s.legSlices) - 1;
    if (sentAny && (allSent || now >= s.entryEnd) && now >= s.lastSliceTime + p.confirmDelaySec) {
      out.push({ fn: "confirmLeg", streakId: s.id, why: "record the fill from HyperCore balances" });
    }
  } else if (st === "Closing") {
    out.push({ fn: "confirmLeg", streakId: s.id, why: "finish closing" });
  } else if (st === "Live" && s.legExpiry > 0 && now >= s.legExpiry + 30) {
    out.push({ fn: "settleLeg", streakId: s.id, why: `leg ${s.currentLeg + 1} expired ${iso(s.legExpiry)}` });
  }
  return out;
}

/** Streak `id` belongs to keeper shard `k` of `n` (several keepers split the streaks; all calls are permissionless). */
export const inShard = (id: bigint, shard: { k: number; n: number }) => shard.n <= 1 || Number(id % BigInt(shard.n)) === shard.k;

export function needsPayout(s: StreakView) {
  const st = STATUS[s.status];
  return st === "Won" || st === "Busted" || st === "Closed";
}

export function needsPush(s: StreakView) {
  return s.updateNonce > s.pushedNonce;
}

/** Chunk ids for batched calls (vault MAX_PUSH = 32). */
export function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export const iso = (t: number) => new Date(t * 1000).toISOString().replace(".000Z", "Z");
export const fmt8 = (v: bigint) => (Number(v) / 1e8).toFixed(4);

/** A retryable ticket the keeper is watching until Elysium executes it. */
export interface WatchedTicket {
  ticketId: string;
  /** parent (HyperEVM) block time of the ticket, unix seconds */
  createdAt: number;
  /** still open on Elysium */
  pending: boolean;
}

/**
 * Auto-redeem normally runs within seconds; a ticket counts as stuck only after `stuckSec` (brief §5.3: 10 minutes),
 * so the keeper never races the auto-redeem of a fresh ticket.
 */
export function isStuck(t: WatchedTicket, now: number, stuckSec: number): boolean {
  return t.pending && now - t.createdAt >= stuckSec;
}

/** Exact decimal string to 1e8 fixed point ("16.0" -> 1_600_000_000n). */
export function dec8(s: string): bigint {
  const [w, f = ""] = s.trim().split(".");
  const neg = w!.startsWith("-");
  const v = BigInt(w!.replace("-", "") || "0") * 100_000_000n + BigInt((f + "00000000").slice(0, 8));
  return neg ? -v : v;
}

/**
 * Brief §5.3: while a leg is held, the streak account's HyperCore balances must match the vault's accounting.
 * Shares must be exact (whole-share fills, nothing else trades them). USDC may only be higher (a transfer in is harmless
 * and pays out with the streak); lower by more than 0.000001 means money left by a route the vault does not know.
 */
export function accountMismatch(h: HeldLeg, balances: ReadonlyArray<{ coin: string; total: string }>): string | null {
  const bal = (coin: string) => {
    const b = balances.find((x) => x.coin === coin);
    return b ? dec8(b.total) : 0n;
  };
  const shares = bal(h.token);
  if (shares !== h.shares8) return `holds ${fmt8(shares)} ${h.token}, vault recorded ${fmt8(h.shares8)}`;
  const usdc = bal("USDC");
  if (usdc + 100n < h.usdc8) return `holds ${fmt8(usdc)} USDC, vault recorded ${fmt8(h.usdc8)}`;
  return null;
}
