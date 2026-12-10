/** Protocol parameters (brief §12) with the hard bounds the contracts enforce (brief §4.1). */

export interface ProtocolParams {
  openFeeBps: bigint;
  marketFeeBps: bigint;
  minStake6: bigint;
  maxStake6: bigint;
  tvlCap6: bigint;
  maxActiveStreaks: number;
  minLegs: number;
  maxLegs: number;
  bankOptionsBps: bigint[];
  minLegPx8: bigint;
  maxLegPx8: bigint;
  slipBps: bigint;
  rollWindowMin: number;
  rollSlices: number;
  minFillBps: bigint;
  minTimeToExpiryMin: number;
  maxLegValue6: bigint;
  settleFeeEstBps: bigint;
  lot8: bigint;
}

/** "No limit" for a USDC cap (the vault compares against type(uint128).max). */
export const NO_LIMIT_6 = (1n << 128n) - 1n;
export const isNoLimit = (v6: bigint) => v6 >= NO_LIMIT_6;

/**
 * Owner decisions 2026-12-10: no stake cap and no TVL cap from day one. The per-leg cap stays: it is not a stake limit
 * but the size the thin HIP-4 books can fill (phase 0 §5.2); anything above it waits in the bank and pays out at the end.
 */
export const DEFAULT_PARAMS: ProtocolParams = {
  openFeeBps: 100n,
  marketFeeBps: 50n,
  minStake6: 20_000_000n,
  maxStake6: NO_LIMIT_6,
  tvlCap6: NO_LIMIT_6,
  maxActiveStreaks: 1_000, // keeper capacity in one 06:00 roll window, not a money limit; raise with a second keeper shard
  minLegs: 2,
  maxLegs: 5,
  bankOptionsBps: [0n, 2_500n, 5_000n],
  minLegPx8: 10_000_000n, // 0.10
  maxLegPx8: 85_000_000n, // 0.85
  slipBps: 150n,
  rollWindowMin: 60,
  rollSlices: 6,
  minFillBps: 5_000n,
  minTimeToExpiryMin: 30,
  maxLegValue6: 250_000_000n, // 250 USDC per leg; raise with real fill data (admin setParams, no redeploy)
  settleFeeEstBps: 14n,
  lot8: 100_000_000n, // 1 share, observed on mainnet books/balances (phase 0)
};

/** Hard bounds — mirrored in KymaVault.setParams. */
export const BOUNDS = {
  openFeeBpsMax: 200n, // 2%
  marketFeeBpsMax: 200n,
  slipBpsMax: 500n,
  maxLegPx8Max: 95_000_000n,
  minLegPx8Min: 1_000_000n,
  rollWindowMinMax: 180,
  rollSlicesMax: 24,
} as const;

export const STREAK_STATUSES = [
  "Pending",
  "Live",
  "Rolling",
  "Won",
  "Busted",
  "Closing",
  "Closed",
  "Paid",
  "Redeemed",
] as const;
export type StreakStatusName = (typeof STREAK_STATUSES)[number];

/** On-chain enum order (KymaVault.Status / KymaStreaks.Status). Never reorder. */
export function statusFromIndex(i: number): StreakStatusName {
  const s = STREAK_STATUSES[i];
  if (!s) throw new Error(`bad status ${i}`);
  return s;
}

export interface BuildValidation {
  ok: boolean;
  errors: string[];
}

/** Builder validation with the exact copy from brief §11. */
export function validateBuild(
  input: { stake6: bigint; legs: number; maxStakeNow6?: bigint; tvlLeft6?: bigint; opensPaused?: boolean },
  params: ProtocolParams = DEFAULT_PARAMS,
): BuildValidation {
  const errors: string[] = [];
  const fmt = (v: bigint) => (Number(v) / 1e6).toString();
  if (input.opensPaused) errors.push("New streaks are paused. Live streaks keep running.");
  if (input.legs < params.minLegs) errors.push("A streak needs at least two legs.");
  if (input.legs > params.maxLegs) errors.push("Five legs is the limit.");
  if (input.stake6 < params.minStake6) errors.push(`Stake at least ${fmt(params.minStake6)} USDC.`);
  const max = input.maxStakeNow6 ?? params.maxStake6;
  if (!isNoLimit(max) && input.stake6 > max) errors.push(`The most you can stake right now is ${fmt(max)} USDC.`);
  if (input.tvlLeft6 !== undefined && input.stake6 > input.tvlLeft6) errors.push("Kyma is full for now. Try a smaller stake later.");
  return { ok: errors.length === 0, errors };
}
