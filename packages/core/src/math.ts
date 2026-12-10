/**
 * Kyma streak math (brief §3). Integer-only, mirrored 1:1 by contracts/hyperevm/src/lib/StreakMath.sol.
 *
 * Units (explicit in every name):
 *   *6  — USDC with 6 decimals (EVM USDC, the unit users see)
 *   *8  — HyperCore fixed point 1e8: prices (px8), shares (sz8), settle fraction (sf8)
 *   bps — basis points, 10_000 = 100%
 *
 * Rounding rules (same in Solidity):
 *   shares     floor to lot            (dust stays with the streak)
 *   cost       ceil to 1e-6 USDC       (never overstate what is left)
 *   payout     floor to 1e-6 USDC
 *   open fee   floor to 1e-6 USDC
 *   bank       floor to 1e-6 USDC
 */

export const ONE8 = 100_000_000n;
export const BPS = 10_000n;
/** sz8 * px8 / 1e8 gives USDC in 1e8; divide by another 1e2 to reach 1e6. */
const PX_SZ_TO_6 = 10_000_000_000n; // 1e10

export type LegResult = "hit" | "miss" | "partial";

export interface StreakParams {
  /** stake in USDC 1e6 */
  stake6: bigint;
  /** Kyma open fee, bps (100 = 1%) */
  openFeeBps: bigint;
  /** share of every win kept aside: 0, 2500, 5000 */
  bankBps: bigint;
  /** HyperCore fee on settlement, bps of the settled value (14 = 0.14%) */
  settleFeeBps: bigint;
  /** lot size in sz8 units (0.01 share = 1_000_000n, 1 share = 100_000_000n) */
  lot8: bigint;
  /** capital above this goes straight to Bank before a leg is bought (0 = no cap) */
  maxLegValue6?: bigint;
  /** after a fractional settlement the streak keeps rolling only if value >= this (0 = always) */
  minContinue6?: bigint;
}

export interface LegInput {
  /** average fill price, 1e8 */
  px8: bigint;
  /** settle fraction 1e8: 1e8 = hit, 0 = miss, anything between = fractional; undefined = not settled yet */
  sf8?: bigint;
  /** share of capital actually filled, bps (default 10_000). Unfilled part stays as USDC. */
  fillBps?: bigint;
}

export interface LegRow {
  index: number; // 1-based
  capital6: bigint; // C_i, money riding into the leg
  cappedToBank6: bigint; // part of C_i moved to Bank by MAX_LEG_VALUE
  px8: bigint;
  shares8: bigint; // q_i
  cost6: bigint;
  rest6: bigint; // r_i
  settled: boolean;
  result?: LegResult;
  payout6: bigint; // W_i (0 until settled)
  settleFee6: bigint; // HyperCore fee taken from W_i
  total6: bigint; // T_i = W_i + r_i
  bankAdd6: bigint; // b * T_i (0 on the last leg)
  banked6: bigint; // B_i cumulative
  /** what the streak is worth after this leg: rolling capital + bank */
  value6: bigint;
}

export type StreakStatus = "live" | "won" | "busted" | "closed";

export interface StreakRun {
  fee6: bigint;
  rows: LegRow[];
  status: StreakStatus;
  /** final payout when status != live; current value otherwise */
  value6: bigint;
  bustedOn?: number;
  closedOn?: number;
}

export function floorTo(x: bigint, step: bigint): bigint {
  if (step <= 0n) throw new Error("step must be > 0");
  return (x / step) * step;
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error("division by zero");
  return a === 0n ? 0n : (a - 1n) / b + 1n;
}

export function openFee6(stake6: bigint, feeBps: bigint): bigint {
  return (stake6 * feeBps) / BPS;
}

/** Buy shares with `capital6` at average price `px8`, floored to `lot8`. */
export function buyLeg(capital6: bigint, px8: bigint, lot8: bigint): { shares8: bigint; cost6: bigint; rest6: bigint } {
  if (px8 <= 0n || px8 >= ONE8) throw new Error("price must be in (0, 1)");
  const raw8 = (capital6 * PX_SZ_TO_6) / px8;
  const shares8 = floorTo(raw8, lot8);
  const cost6 = ceilDiv(shares8 * px8, PX_SZ_TO_6);
  return { shares8, cost6, rest6: capital6 - cost6 };
}

/** Value of `shares8` at settlement after the HyperCore fee. */
export function legPayout(shares8: bigint, sf8: bigint, settleFeeBps: bigint): { payout6: bigint; fee6: bigint } {
  const gross = (shares8 * sf8) / PX_SZ_TO_6; // 1e8*1e8/1e10 = 1e6
  const payout6 = (shares8 * sf8 * (BPS - settleFeeBps)) / (PX_SZ_TO_6 * BPS);
  return { payout6, fee6: gross - payout6 };
}

export function resultOf(sf8: bigint): LegResult {
  if (sf8 >= ONE8) return "hit";
  if (sf8 <= 0n) return "miss";
  return "partial";
}

/**
 * Run a streak over known legs. Legs with `sf8 === undefined` are bought but not settled
 * (the streak is live on that leg). Legs after a live leg are ignored.
 */
export function runStreak(p: StreakParams, legs: LegInput[]): StreakRun {
  if (legs.length < 1) throw new Error("no legs");
  const fee6 = openFee6(p.stake6, p.openFeeBps);
  let capital6 = p.stake6 - fee6;
  let banked6 = 0n;
  const rows: LegRow[] = [];
  const n = legs.length;

  for (let i = 0; i < n; i++) {
    const leg = legs[i]!;
    const isLast = i === n - 1;

    let cappedToBank6 = 0n;
    if (p.maxLegValue6 && p.maxLegValue6 > 0n && capital6 > p.maxLegValue6) {
      cappedToBank6 = capital6 - p.maxLegValue6;
      banked6 += cappedToBank6;
      capital6 = p.maxLegValue6;
    }

    const fillBps = leg.fillBps ?? BPS;
    const spend6 = (capital6 * fillBps) / BPS;
    const buy = buyLeg(spend6, leg.px8, p.lot8);
    const rest6 = capital6 - buy.cost6;

    const row: LegRow = {
      index: i + 1,
      capital6,
      cappedToBank6,
      px8: leg.px8,
      shares8: buy.shares8,
      cost6: buy.cost6,
      rest6,
      settled: false,
      payout6: 0n,
      settleFee6: 0n,
      total6: 0n,
      bankAdd6: 0n,
      banked6,
      value6: capital6 + banked6,
    };
    rows.push(row);

    if (leg.sf8 === undefined) {
      return { fee6, rows, status: "live", value6: capital6 + banked6 };
    }

    const { payout6, fee6: sFee6 } = legPayout(buy.shares8, leg.sf8, p.settleFeeBps);
    const total6 = payout6 + rest6;
    row.settled = true;
    row.result = resultOf(leg.sf8);
    row.payout6 = payout6;
    row.settleFee6 = sFee6;
    row.total6 = total6;

    if (row.result === "miss") {
      row.value6 = banked6 + rest6;
      return { fee6, rows, status: "busted", value6: banked6 + rest6, bustedOn: i + 1 };
    }

    if (isLast) {
      row.value6 = total6 + banked6;
      return { fee6, rows, status: "won", value6: total6 + banked6 };
    }

    if (row.result === "partial" && p.minContinue6 && total6 < p.minContinue6) {
      row.value6 = total6 + banked6;
      return { fee6, rows, status: "closed", value6: total6 + banked6, closedOn: i + 1 };
    }

    const bankAdd6 = (total6 * p.bankBps) / BPS;
    banked6 += bankAdd6;
    capital6 = total6 - bankAdd6;
    row.bankAdd6 = bankAdd6;
    row.banked6 = banked6;
    row.value6 = capital6 + banked6;
  }
  // unreachable: loop always returns on the last leg
  throw new Error("unreachable");
}

export interface StreakEstimate {
  fee6: bigint;
  /** payout if every leg hits */
  ifAllHit6: bigint;
  /** ifMissAt6[k-1] = payout if leg k misses (all before it hit) */
  ifMissAt6: bigint[];
  /** sum of HyperCore settlement fees if every leg hits */
  settleFees6: bigint;
  /** banked total right before the last leg (what a late miss still pays, minus dust) */
  bankedBeforeLast6: bigint;
  /** if every leg hits: money moved to the bank by the per-leg cap instead of riding (0 when the cap never binds) */
  cappedToBank6: bigint;
}

/** Estimate a streak for the builder/calculator: one price per leg (live price for leg 1, est. for later legs). */
export function estimateStreak(p: StreakParams, px8s: bigint[]): StreakEstimate {
  const allHit = runStreak(
    p,
    px8s.map((px8) => ({ px8, sf8: ONE8 })),
  );
  const ifMissAt6: bigint[] = [];
  for (let k = 1; k <= px8s.length; k++) {
    const legs: LegInput[] = px8s.slice(0, k).map((px8, i) => ({ px8, sf8: i === k - 1 ? 0n : ONE8 }));
    ifMissAt6.push(runStreak(p, legs).value6);
  }
  const settleFees6 = allHit.rows.reduce((s, r) => s + r.settleFee6, 0n);
  const beforeLast = allHit.rows.length >= 2 ? allHit.rows[allHit.rows.length - 2]!.banked6 : 0n;
  const cappedToBank6 = allHit.rows.reduce((s, r) => s + r.cappedToBank6, 0n);
  return { fee6: allHit.fee6, ifAllHit6: allHit.value6, ifMissAt6, settleFees6, bankedBeforeLast6: beforeLast, cappedToBank6 };
}

/** Multiplier M = value / stake, as a float for display. */
export function multiplier(value6: bigint, stake6: bigint): number {
  if (stake6 === 0n) return 0;
  return Number((value6 * 1_000_000n) / stake6) / 1_000_000;
}

/** Pre-trade estimate for future legs: p_est = 0.50 + spread/2 (brief §3.3). */
export function estimateFuturePx8(spread8: bigint): bigint {
  const px = ONE8 / 2n + spread8 / 2n;
  return px >= ONE8 ? ONE8 - 1n : px;
}

/** Limit price for a slice: best ask × (1 + slip), capped at maxPx (brief §3.4). Rounded to 5 significant figures down. */
export function limitPx8(bestAsk8: bigint, slipBps: bigint, maxPx8: bigint): bigint {
  const raw = (bestAsk8 * (BPS + slipBps)) / BPS;
  const capped = raw > maxPx8 ? maxPx8 : raw;
  return roundSigFigsDown(capped, 5);
}

/** HyperCore prices allow at most 5 significant figures. */
export function roundSigFigsDown(px8: bigint, sig: number): bigint {
  if (px8 <= 0n) return 0n;
  const digits = px8.toString().length;
  if (digits <= sig) return px8;
  const step = 10n ** BigInt(digits - sig);
  return (px8 / step) * step;
}

/** Split capital into `slices` equal parts; the remainder goes to the last slice. */
export function slicePlan(capital6: bigint, slices: number): bigint[] {
  if (slices < 1) throw new Error("slices >= 1");
  const part = capital6 / BigInt(slices);
  const out = Array.from({ length: slices }, () => part);
  out[slices - 1] = capital6 - part * BigInt(slices - 1);
  return out;
}

/** Price as implied multiplier 1/p for a single leg (board display). */
export function impliedMultiple(px8: bigint): number {
  if (px8 <= 0n) return 0;
  return Number(ONE8 * 10_000n / px8) / 10_000;
}
