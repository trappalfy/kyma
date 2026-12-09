/**
 * HIP-4 daily outcome markets (brief §3.1), checked against mainnet on 2026-12-09:
 *   outcomeMeta → outcomes[].name === "Recurring",
 *   description "class:priceBinary|underlying:BTC|expiry:20261210-0600|targetPrice:47544|period:1d"
 *   side 0 = Yes (Kyma "Up"), side 1 = No (Kyma "Down")
 *   encoding = 10 * outcome + side; coin "#<enc>", token "+<enc>", asset id 100_000_000 + enc
 *   precompile spot-balance token index = 100_000_000 + enc (same as asset id)
 */

export const UNDERLYINGS = ["BTC", "ETH", "HYPE", "SOL"] as const;
export type Underlying = (typeof UNDERLYINGS)[number];
export type Side = "up" | "down";

export const OUTCOME_ASSET_OFFSET = 100_000_000;
export const SETTLE_HOUR_UTC = 6;

export function sideIndex(side: Side): 0 | 1 {
  return side === "up" ? 0 : 1;
}

export function encoding(outcome: number, side: Side | 0 | 1): number {
  const s = typeof side === "number" ? side : sideIndex(side);
  return 10 * outcome + s;
}

export function coinOf(enc: number): string {
  return `#${enc}`;
}

export function tokenNameOf(enc: number): string {
  return `+${enc}`;
}

export function assetIdOf(enc: number): number {
  return OUTCOME_ASSET_OFFSET + enc;
}

/** Underlying index used on-chain (OutcomeRegistry, StreakAccount legs). Order is fixed forever. */
export function underlyingIndex(u: Underlying): number {
  return UNDERLYINGS.indexOf(u);
}

export function isUnderlying(x: string): x is Underlying {
  return (UNDERLYINGS as readonly string[]).includes(x);
}

export interface DailyMarketSpec {
  outcome: number;
  underlying: Underlying;
  /** unix seconds */
  expiry: number;
  /** "20261210-0600" */
  expiryLabel: string;
  targetPrice: number;
  period: "1d";
}

/** Parse a `Recurring` priceBinary 1d description. Returns null for anything else. */
export function parseDailyDescription(outcome: number, name: string, description: string): DailyMarketSpec | null {
  if (name !== "Recurring") return null;
  const kv: Record<string, string> = {};
  for (const part of description.split("|")) {
    const i = part.indexOf(":");
    if (i > 0) kv[part.slice(0, i)] = part.slice(i + 1);
  }
  if (kv.class !== "priceBinary" || kv.period !== "1d") return null;
  const u = kv.underlying;
  if (!u || !isUnderlying(u)) return null;
  const exp = kv.expiry;
  const tp = kv.targetPrice;
  if (!exp || !tp) return null;
  const expiry = parseExpiry(exp);
  if (expiry === null) return null;
  return { outcome, underlying: u, expiry, expiryLabel: exp, targetPrice: Number(tp), period: "1d" };
}

/** "20261210-0600" → unix seconds (UTC). */
export function parseExpiry(s: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(s);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)) / 1000;
}

/** Next 06:00 UTC strictly after `nowSec`. */
export function nextSettlement(nowSec: number): number {
  const d = new Date(nowSec * 1000);
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), SETTLE_HOUR_UTC, 0, 0) / 1000;
  return t > nowSec ? t : t + 86_400;
}

/** Roll window: [settlement, settlement + windowMin). */
export function rollWindow(nowSec: number, windowMin: number): { inWindow: boolean; endsAt: number; startsAt: number } {
  const next = nextSettlement(nowSec);
  const last = next - 86_400;
  const endsAt = last + windowMin * 60;
  return { inWindow: nowSec >= last && nowSec < endsAt, endsAt, startsAt: next };
}

/** Kyma day index: days since unix epoch of the market's expiry date (expiry 06:00 UTC). */
export function dayIndexOfExpiry(expirySec: number): number {
  return Math.floor(expirySec / 86_400);
}
