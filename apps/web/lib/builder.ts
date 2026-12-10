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
  /** leg 1 cannot be bought right after the open: it waits for the next roll (06:00 UTC), like every other leg */
  leg1Waits: boolean;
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
  const errors: string[] = [];
  const notes: string[] = [];

  const v = validateBuild({ stake6: stake6 ?? 0n, legs: legs.length });
  errors.push(...v.errors);

  // Leg 1 is bought right after the open only while today's market is still open to it (StreakLogic._startLeg);
  // otherwise it waits for the next roll and is priced like legs 2 to 5.
  const first = legs[0];
  const waitWhy = first && board ? leg1WaitReason(marketOf(board, first.asset), first, now) : null;
  const leg1Waits = waitWhy !== null;
  if (waitWhy) notes.push(`${waitWhy} ${COPY_LEG1_WAITS}`);
  const prices = legs.map((l, i) => legPrice(board, l, i === 0 && leg1Waits ? 1 : i));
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
    if (estimate.cappedToBank6 > 0n) {
      notes.push(
        `At most ${usd(P.maxLegValue6, 0)} USDC rides on each leg: the daily markets are thin. The rest waits in your bank and is paid out at the end.`,
      );
    }
    if (stake6 < 50_000_000n && prices.some((p) => p! > 0.7)) {
      notes.push("Shares are whole units, so with a small stake a little USDC can be left over at each leg. It stays with the streak.");
    }
  }

  return { stake6, leg1Waits, prices, estimate, multipleAllHit, errors: [...new Set(errors)], notes, canOpen: errors.length === 0 && !!estimate };
}

const COPY_LEG1_WAITS = "Leg 1 waits for the next daily market and is bought from 06:00 UTC, like every other leg.";

/** Why leg 1 would wait for the next roll if the streak opened now, or null when it is bought right away. */
export function leg1WaitReason(m: BoardMarket | undefined, leg: LegChoice, now: number): string | null {
  const P = DEFAULT_PARAMS;
  const name = `${leg.asset} ${sideLabel(leg.side)}`;
  if (m && m.expiry - now < P.minTimeToExpiryMin * 60) return `Today's markets settle in under ${P.minTimeToExpiryMin} minutes.`;
  const ask = m ? m[leg.side].ask : null;
  const px = ask ? Number(ask) : null;
  if (px === null || !Number.isFinite(px)) return `No one is selling ${name} right now.`;
  const max = Number(P.maxLegPx8) / 1e8;
  const min = Number(P.minLegPx8) / 1e8;
  if (px > max) return `${name} costs ${pxFmt(px)} today, above ${pxFmt(max)}: today's market is nearly decided.`;
  if (px < min) return `${name} costs ${pxFmt(px)} today, below ${pxFmt(min)}: today's market is nearly decided.`;
  return null;
}

export const usd = (v6: bigint | null | undefined, digits = 2) =>
  v6 === null || v6 === undefined ? "" : (Number(v6) / 1e6).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
