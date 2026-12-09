/**
 * Pure mapping from on-chain structs to API DTOs. No I/O here, so it is unit tested.
 * Leg indexes in DTOs are 1-based (what people read); the contracts use 0-based.
 */
import { UNDERLYINGS, statusFromIndex, type Side, type Underlying } from "@kyma/core";
import type { FeedKind, ListingDto, StreakDto, StreakLegDto } from "@kyma/sdk";

export interface VaultStreak {
  owner: string;
  status: number;
  nLegs: number;
  currentLeg: number;
  bankBps: number;
  account: string;
  legsPacked: bigint;
  openTime: bigint;
  updateNonce: bigint;
  stake6: bigint;
  banked6: bigint;
  value6: bigint;
  payout6: bigint;
}

export interface VaultLeg {
  outcome: number;
  expiry: bigint;
  shares8: bigint;
  cost8: bigint;
  result: number;
  px8: bigint;
  payout8: bigint;
}

export interface ElysiumView {
  holder: string | null;
  redeemed: boolean;
  payout6: bigint | null;
}

export interface MarketListing {
  seller: string;
  expiry: bigint;
  feeBps: number;
  active: boolean;
  tokenId: bigint;
  price6: bigint;
  nonce: bigint;
}

const RESULTS = [null, "hit", "miss", "partial"] as const;
const REDEEMED = 8;

export function fmtFixed(v: bigint, decimals: number, keep: number): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  const frac = (a % base).toString().padStart(decimals, "0").slice(0, keep).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export const usdc6 = (v: bigint) => fmtFixed(v, 6, 6);
export const px8 = (v: bigint) => fmtFixed(v, 8, 4);
export const shares8 = (v: bigint) => fmtFixed(v, 8, 2);

export function legOf(legsPacked: bigint, i: number): { asset: Underlying; side: Side } {
  const v = Number((legsPacked >> BigInt(16 * i)) & 0xffffn);
  const asset = UNDERLYINGS[v >> 8];
  if (!asset) throw new Error(`unknown underlying ${v >> 8}`);
  return { asset, side: (v & 0xff) === 0 ? "up" : "down" };
}

export function toStreakDto(id: bigint, s: VaultStreak, legs: readonly VaultLeg[], e: ElysiumView, updatedAt: number): StreakDto {
  const out: StreakLegDto[] = [];
  for (let i = 0; i < s.nLegs; i++) {
    const { asset, side } = legOf(s.legsPacked, i);
    const l = legs[i];
    const started = !!l && l.expiry > 0n;
    out.push({
      index: i + 1,
      asset,
      side,
      outcome: started ? l.outcome : null,
      expiry: started ? Number(l.expiry) : null,
      px: started && l.px8 > 0n ? px8(l.px8) : null,
      shares: started && l.shares8 > 0n ? shares8(l.shares8) : null,
      result: started ? (RESULTS[l.result] ?? null) : null,
    });
  }
  const payout = e.payout6 ?? (s.payout6 > 0n ? s.payout6 : null);
  return {
    id: id.toString(),
    owner: e.holder ?? s.owner,
    account: s.account,
    status: statusFromIndex(e.redeemed ? REDEEMED : s.status),
    stake: usdc6(s.stake6),
    bankBps: s.bankBps,
    legs: out,
    currentLeg: s.currentLeg + 1,
    value: usdc6(s.value6),
    banked: usdc6(s.banked6),
    payout: payout !== null && payout > 0n ? usdc6(payout) : null,
    updateNonce: Number(s.updateNonce),
    openedAt: Number(s.openTime),
    updatedAt,
  };
}

export function toListingDto(id: bigint, l: MarketListing, streak: StreakDto | null, createdAt: number): ListingDto {
  return {
    id: id.toString(),
    tokenId: l.tokenId.toString(),
    seller: l.seller,
    price: usdc6(l.price6),
    expiry: Number(l.expiry),
    updateNonce: Number(l.nonce),
    streak,
    createdAt,
  };
}

/** Feed kind for a settled leg. A partial fill that won still counts as a hit. */
export function legFeedKind(result: number): FeedKind | null {
  if (result === 1 || result === 3) return "leg_hit";
  if (result === 2) return "leg_miss";
  return null;
}

/** Feed kind for a status change, or null when the change is not news. */
export function statusFeedKind(status: number): FeedKind | null {
  const name = statusFromIndex(status);
  if (name === "Won") return "won";
  if (name === "Busted") return "busted";
  return null;
}

/** Stable feed id: one entry per log, so replays after a restart do not duplicate. */
export const feedId = (chain: "h" | "e", tx: string, logIndex: number) => `${chain}:${tx}:${logIndex}`;
