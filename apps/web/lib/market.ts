import { DEFAULT_PARAMS } from "@kyma/core";
import type { BoardResponse, ListingDto, StreakDto } from "@kyma/sdk";
import { DEFAULT_EST_PX } from "./builder";

const FEE = Number(DEFAULT_PARAMS.settleFeeEstBps) / 10_000;

/**
 * What the holder gets if every remaining leg hits, est. (display only; float math is fine here).
 * The live leg pays its shares (1 USDC each, minus the HyperCore fee). Later legs are bought at p_est.
 * Bank keeps its share of every win except the last.
 */
export function payoutIfAllHit(s: StreakDto, board?: BoardResponse): number {
  const remaining = s.legs.filter((l) => l.result === null);
  if (!remaining.length) return Number(s.payout ?? s.value);
  const b = s.bankBps / 10_000;
  let banked = Number(s.banked);
  let capital = Math.max(0, Number(s.value) - banked);
  remaining.forEach((l, k) => {
    const last = k === remaining.length - 1;
    const est = Number(board?.markets.find((m) => m.asset === l.asset)?.estNextPx ?? DEFAULT_EST_PX) || DEFAULT_EST_PX;
    const shares = l.shares !== null && l.px !== null ? Number(l.shares) : capital / (l.px ? Number(l.px) : est);
    let w = shares * (1 - FEE);
    if (!last) {
      banked += w * b;
      w -= w * b;
    }
    capital = w;
  });
  return banked + capital;
}

export function impliedFor(l: ListingDto, board?: BoardResponse): number | null {
  if (!l.streak || Number(l.price) <= 0) return null;
  return payoutIfAllHit(l.streak, board) / Number(l.price);
}

export function currentLeg(s: StreakDto) {
  return s.legs.find((l) => l.result === null) ?? null;
}
