/**
 * "What if you'd called it" (brief §7.2): replay the last N settled daily markets for one (asset, side)
 * with real entry prices from the roll window and real results. No smoothing, no cherry-picking.
 */
import { DEFAULT_PARAMS, type ProtocolParams } from "./params";
import { ONE8, impliedMultiple, multiplier, runStreak, type LegRow } from "./math";
import type { Side, Underlying } from "./markets";

export interface HistoricalLeg {
  /** expiry of the market, unix seconds */
  expiry: number;
  outcome: number;
  /** Yes-side entry price at the roll (1e8). Down legs use 1e8 - yesPx8. */
  yesEntryPx8: bigint;
  /** Yes settle fraction (1e8 = Yes) */
  yesSf8: bigint;
}

export interface SampleCell {
  index: number;
  expiry: number;
  outcome: number;
  side: Side;
  px8: bigint;
  /** single-leg multiplier 1/p */
  legMultiple: number;
  state: "hit" | "miss" | "partial" | "void";
}

export interface SampleStreak {
  asset: Underlying;
  side: Side;
  cells: SampleCell[];
  status: "won" | "busted" | "closed" | "live";
  bustedOn?: number;
  /** final multiplier with Kyma and HyperCore fees */
  multiple: number;
  rows: LegRow[];
}

export function sidePx8(yesPx8: bigint, side: Side): bigint {
  return side === "up" ? yesPx8 : ONE8 - yesPx8;
}

export function sideSf8(yesSf8: bigint, side: Side): bigint {
  return side === "up" ? yesSf8 : ONE8 - yesSf8;
}

export function sampleStreak(
  asset: Underlying,
  side: Side,
  history: HistoricalLeg[],
  params: ProtocolParams = DEFAULT_PARAMS,
  stake6 = 100_000_000n,
): SampleStreak {
  const legs = [...history].sort((a, b) => a.expiry - b.expiry);
  const inputs = legs.map((h) => ({ px8: sidePx8(h.yesEntryPx8, side), sf8: sideSf8(h.yesSf8, side) }));
  const run = runStreak(
    {
      stake6,
      openFeeBps: params.openFeeBps,
      bankBps: 0n,
      settleFeeBps: params.settleFeeEstBps,
      lot8: params.lot8,
    },
    inputs,
  );
  const cells: SampleCell[] = legs.map((h, i) => {
    const row = run.rows[i];
    const px8 = inputs[i]!.px8;
    return {
      index: i + 1,
      expiry: h.expiry,
      outcome: h.outcome,
      side,
      px8,
      legMultiple: impliedMultiple(px8),
      state: row?.result ?? "void",
    };
  });
  return {
    asset,
    side,
    cells,
    status: run.status,
    bustedOn: run.bustedOn,
    multiple: multiplier(run.value6, stake6),
    rows: run.rows,
  };
}
