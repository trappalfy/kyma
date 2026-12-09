/**
 * Builder state and pure helpers. All money math goes through packages/core (the same integer math the contract uses).
 */
import {
  DEFAULT_PARAMS,
  estimateStreak,
  multiplier,
  parseFixed,
  validateBuild,
  type Side,
  type StreakEstimate,
  type Underlying,
} from "@kyma/core";
import type { BoardMarket, BoardResponse } from "@kyma/sdk";
import { ERRORS } from "./copy";

export interface LegChoice {
  asset: Underlying;
  side: Side;
}

export const BANK_BPS = [0n, 2_500n, 5_000n] as const;
export const DEFAULT_EST_PX = 0.51;

export const pxFmt = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "" : x.toFixed(2));
export const sideLabel = (s: Side) => (s === "up" ? "Up" : "Down");

export function marketOf(board: BoardResponse | undefined, asset: Underlying): BoardMarket | undefined {
  return board?.markets.find((m) => m.asset === asset);
}

/** Leg 1: the live ask. Legs 2..5: p_est from the indexer (0.50 + spread / 2), default 0.51. */
export function legPrice(board: BoardResponse | undefined, leg: LegChoice, index: number): number | null {
  const m = marketOf(board, leg.asset);
  if (index === 0) {
    const ask = m ? m[leg.side].ask : null;
    return ask ? Number(ask) : null;
  }
  const est = m?.estNextPx ? Number(m.estNextPx) : DEFAULT_EST_PX;
  return Number.isFinite(est) && est > 0 && est < 1 ? est : DEFAULT_EST_PX;
}

export interface TicketCalc {
  stake6: bigint | null;
  prices: (number | null)[];
  estimate: StreakEstimate | null;
  multipleAllHit: number | null;
  errors: string[];
  notes: string[];
  canOpen: boolean;
}

export function calcTicket(args: {
  board: BoardResponse | undefined;
  legs: LegChoice[];
  stake: string;
  bankIndex: number;
  now: number;
  balance6?: bigint | null;
  payFromLabel: string;
}): TicketCalc {
  const { board, legs, stake, bankIndex, now } = args;
  const P = DEFAULT_PARAMS;
  let stake6: bigint | null = null;
  try {
    const s = stake.trim();
    if (s && /^\d{0,9}(\.\d{0,6})?$/.test(s)) stake6 = parseFixed(s, 6);
  } catch {
    stake6 = null;
  }
  const prices = legs.map((l, i) => legPrice(board, l, i));
  const errors: string[] = [];
  const notes: string[] = [];

  const v = validateBuild({ stake6: stake6 ?? 0n, legs: legs.length });
  errors.push(...v.errors);

  const first = legs[0];
  const m1 = first ? marketOf(board, first.asset) : undefined;
  const p1 = prices[0] ?? null;
  if (first && board) {
    if (p1 === null) errors.push(`No one is selling ${first.asset} ${sideLabel(first.side)} right now. Pick another call or try again in a minute.`);
    else if (p1 > Number(P.maxLegPx8) / 1e8) errors.push(ERRORS.tooPricey(first.asset, sideLabel(first.side), pxFmt(Number(P.maxLegPx8) / 1e8)));
    else if (p1 < Number(P.minLegPx8) / 1e8)
      errors.push(`${first.asset} ${sideLabel(first.side)} costs less than ${pxFmt(Number(P.minLegPx8) / 1e8)} right now, too long a shot for a first leg. Pick another call.`);
  }
  if (m1 && m1.expiry - now < P.minTimeToExpiryMin * 60) {
    errors.push(`Today's markets settle in under ${P.minTimeToExpiryMin} minutes. New streaks open again after 06:00 UTC.`);
  }
  if (!board) errors.push(ERRORS.catchingUp);
  if (stake6 !== null && args.balance6 !== undefined && args.balance6 !== null && args.balance6 < stake6) {
    errors.push(`Not enough USDC on ${args.payFromLabel}. You have ${(Number(args.balance6) / 1e6).toFixed(2)}.`);
  }

  let estimate: StreakEstimate | null = null;
  let multipleAllHit: number | null = null;
  if (stake6 !== null && stake6 > 0n && prices.every((p) => p !== null && p > 0 && p < 1)) {
    estimate = estimateStreak(
      {
        stake6,
        openFeeBps: P.openFeeBps,
        bankBps: BANK_BPS[bankIndex] ?? 0n,
        settleFeeBps: P.settleFeeEstBps,
        lot8: P.lot8,
        maxLegValue6: P.maxLegValue6,
      },
      prices.map((p) => BigInt(Math.round(p! * 1e8))),
    );
    multipleAllHit = multiplier(estimate.ifAllHit6, stake6);
    if (stake6 < 50_000_000n && prices.some((p) => p! > 0.7)) {
      notes.push("Shares are whole units, so with a small stake a little USDC can be left over at each leg. It stays with the streak.");
    }
  }

  return { stake6, prices, estimate, multipleAllHit, errors: [...new Set(errors)], notes, canOpen: errors.length === 0 && !!estimate };
}

export const usd = (v6: bigint | null | undefined, digits = 2) =>
  v6 === null || v6 === undefined ? "" : (Number(v6) / 1e6).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
