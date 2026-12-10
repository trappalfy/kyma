import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  ONE8,
  buyLeg,
  estimateStreak,
  legPayout,
  limitPx8,
  multiplier,
  roundSigFigsDown,
  runStreak,
  slicePlan,
  type StreakParams,
} from "../src/math";
import { formatFixed, parseFixed } from "../src/units";
import { validateBuild, DEFAULT_PARAMS } from "../src/params";

const STATUS = { live: 0, won: 1, busted: 2, closed: 3 } as const;

interface VectorCase {
  name: string;
  stake6: number;
  openFeeBps: number;
  bankBps: number;
  settleFeeBps: number;
  lot8: number;
  maxLegValue6?: number;
  px8: number[];
  sf8: number[];
  fillBps?: number[];
  expectShares8: number[];
  expectRest6: number[];
  expectPayout6: number[];
  expectValue6: number[];
  expectFinal6: number;
  expectStatus: number;
}

function load(name: string): VectorCase[] {
  const p = fileURLToPath(new URL(`../vectors/${name}`, import.meta.url));
  return JSON.parse(readFileSync(p, "utf8")).cases;
}

function run(c: VectorCase) {
  const p: StreakParams = {
    stake6: BigInt(c.stake6),
    openFeeBps: BigInt(c.openFeeBps),
    bankBps: BigInt(c.bankBps),
    settleFeeBps: BigInt(c.settleFeeBps),
    lot8: BigInt(c.lot8),
    maxLegValue6: c.maxLegValue6 ? BigInt(c.maxLegValue6) : undefined,
  };
  return runStreak(
    p,
    c.px8.map((px, i) => ({ px8: BigInt(px), sf8: BigInt(c.sf8[i]!), fillBps: c.fillBps ? BigInt(c.fillBps[i]!) : undefined })),
  );
}

function check(c: VectorCase) {
  const r = run(c);
  expect(r.rows.map((x) => Number(x.shares8)), `${c.name} shares`).toEqual(c.expectShares8);
  expect(r.rows.map((x) => Number(x.rest6)), `${c.name} rest`).toEqual(c.expectRest6);
  expect(r.rows.map((x) => Number(x.payout6)), `${c.name} payout`).toEqual(c.expectPayout6);
  expect(r.rows.map((x) => Number(x.value6)), `${c.name} value`).toEqual(c.expectValue6);
  expect(Number(r.value6), `${c.name} final`).toBe(c.expectFinal6);
  expect(STATUS[r.status], `${c.name} status`).toBe(c.expectStatus);
}

describe("brief §3.7 example", () => {
  for (const c of load("example-3-7.json")) it(c.name, () => check(c));

  it("multiplier after leg 1..3 (b = 0)", () => {
    const r = run(load("example-3-7.json")[0]!);
    expect(r.rows.map((x) => multiplier(x.value6, 100_000_000n).toFixed(4))).toEqual(["1.9012", "3.8745", "7.0346"]);
  });

  it("b = 0.5 bank and rolling capital", () => {
    const r = run(load("example-3-7.json")[2]!);
    expect(r.rows[0]!.bankAdd6).toBe(95_057_934n);
    expect(r.rows[1]!.capital6).toBe(95_057_934n);
    expect(r.rows[1]!.banked6).toBe(191_918_558n);
    expect(r.rows[2]!.capital6).toBe(96_860_624n);
  });
});

describe("generated parity vectors (same file is read by Foundry)", () => {
  for (const c of load("random.json")) it(c.name, () => check(c));
});

describe("math units", () => {
  it("buyLeg floors to lot and rounds cost up", () => {
    const b = buyLeg(99_000_000n, 52_000_000n, 1_000_000n);
    expect(b.shares8).toBe(19_038_000_000n);
    expect(b.cost6).toBe(98_997_600n);
    expect(b.rest6).toBe(2_400n);
    // whole-share lot (observed on mainnet)
    const w = buyLeg(20_000_000n, 49_123_000n, ONE8);
    expect(w.shares8).toBe(40n * ONE8);
    expect(w.cost6).toBe(19_649_200n);
  });

  it("cost never exceeds capital", () => {
    for (let i = 0; i < 2000; i++) {
      const cap = BigInt(1 + Math.floor(Math.random() * 1e11));
      const px = BigInt(1 + Math.floor(Math.random() * (1e8 - 2)));
      const lot = [1n, 1_000_000n, ONE8][i % 3]!;
      const b = buyLeg(cap, px, lot);
      expect(b.cost6 <= cap).toBe(true);
      expect(b.rest6 >= 0n).toBe(true);
    }
  });

  it("legPayout applies settlement fee only to what settles", () => {
    expect(legPayout(19_038_000_000n, ONE8, 14n).payout6).toBe(190_113_468n);
    expect(legPayout(19_038_000_000n, 0n, 14n).payout6).toBe(0n);
    expect(legPayout(19_038_000_000n, ONE8 / 2n, 0n).payout6).toBe(95_190_000n);
  });

  it("fractional settlement rolls value, or closes under the minimum", () => {
    const p: StreakParams = { stake6: 100_000_000n, openFeeBps: 100n, bankBps: 0n, settleFeeBps: 14n, lot8: ONE8, minContinue6: 20_000_000n };
    const half = runStreak(p, [{ px8: 50_000_000n, sf8: ONE8 / 2n }, { px8: 50_000_000n, sf8: ONE8 }]);
    expect(half.rows[0]!.result).toBe("partial");
    expect(half.status).toBe("won");
    const tiny = runStreak({ ...p, stake6: 21_000_000n, minContinue6: 20_000_000n }, [{ px8: 50_000_000n, sf8: ONE8 / 10n }, { px8: 50_000_000n, sf8: ONE8 }]);
    expect(tiny.status).toBe("closed");
  });

  it("MAX_LEG_VALUE moves the excess to Bank", () => {
    const p: StreakParams = { stake6: 1_000_000_000n, openFeeBps: 0n, bankBps: 0n, settleFeeBps: 0n, lot8: 1n, maxLegValue6: 600_000_000n };
    const r = runStreak(p, [{ px8: 50_000_000n, sf8: ONE8 }, { px8: 50_000_000n, sf8: 0n }]);
    expect(r.rows[0]!.cappedToBank6).toBe(400_000_000n);
    expect(r.rows[1]!.cappedToBank6).toBe(600_000_000n); // 1200 rolling, capped to 600
    expect(r.status).toBe("busted");
    expect(r.value6).toBe(1_000_000_000n);
  });

  it("partial fill keeps the unfilled part as USDC", () => {
    const p: StreakParams = { stake6: 100_000_000n, openFeeBps: 0n, bankBps: 0n, settleFeeBps: 0n, lot8: ONE8 };
    const r = runStreak(p, [{ px8: 50_000_000n, sf8: 0n, fillBps: 6_000n }]);
    expect(r.rows[0]!.shares8).toBe(120n * ONE8);
    expect(r.value6).toBe(40_000_000n);
  });

  it("live leg stops the run", () => {
    const p: StreakParams = { stake6: 100_000_000n, openFeeBps: 100n, bankBps: 0n, settleFeeBps: 14n, lot8: 1_000_000n };
    const r = runStreak(p, [{ px8: 52_000_000n, sf8: ONE8 }, { px8: 49_000_000n }]);
    expect(r.status).toBe("live");
    expect(r.rows.length).toBe(2);
    expect(r.value6).toBe(190_115_868n);
  });

  it("estimateStreak gives all-hit and every miss point", () => {
    const p: StreakParams = { stake6: 100_000_000n, openFeeBps: 100n, bankBps: 5_000n, settleFeeBps: 14n, lot8: 1_000_000n };
    const e = estimateStreak(p, [52_000_000n, 49_000_000n, 55_000_000n]);
    expect(e.ifAllHit6).toBe(367_782_128n);
    expect(e.ifMissAt6[2]).toBe(191_918_682n);
    expect(e.ifMissAt6[0]).toBe(2_400n);
    expect(e.fee6).toBe(1_000_000n);
    expect(e.bankedBeforeLast6).toBe(191_918_558n);
  });

  it("limit price respects slip, cap and 5 significant figures", () => {
    expect(limitPx8(50_000_000n, 150n, 85_000_000n)).toBe(50_750_000n);
    expect(limitPx8(84_000_000n, 150n, 85_000_000n)).toBe(85_000_000n);
    expect(roundSigFigsDown(93_563_999n, 5)).toBe(93_563_000n);
  });

  it("slicePlan sums to capital", () => {
    const s = slicePlan(99_999_999n, 6);
    expect(s.reduce((a, b) => a + b, 0n)).toBe(99_999_999n);
  });

  it("fixed point parse/format", () => {
    expect(parseFixed("0.52", 8)).toBe(52_000_000n);
    expect(parseFixed("703.463852", 6)).toBe(703_463_852n);
    expect(formatFixed(703_463_852n, 6)).toBe("703.463852");
    expect(formatFixed(1_234_500_000n, 6, 2, 2)).toBe("1,234.50");
  });

  it("estimate reports what the per-leg cap moves to the bank", () => {
    const P = DEFAULT_PARAMS;
    const base = { openFeeBps: P.openFeeBps, bankBps: 0n, settleFeeBps: P.settleFeeEstBps, lot8: P.lot8, maxLegValue6: P.maxLegValue6 };
    const px = [50_000_000n, 50_000_000n, 50_000_000n];
    expect(estimateStreak({ ...base, stake6: 20_000_000n }, px).cappedToBank6).toBe(0n);
    // 1,000 USDC: 990 after the fee, only 250 rides leg 1, 740 waits in the bank from the start
    const big = estimateStreak({ ...base, stake6: 1_000_000_000n }, px);
    expect(big.cappedToBank6 >= 740_000_000n).toBe(true);
    expect(big.bankedBeforeLast6 >= 740_000_000n).toBe(true);
  });

  it("validateBuild uses brief copy", () => {
    expect(validateBuild({ stake6: 10_000_000n, legs: 1 }).errors).toEqual([
      "A streak needs at least two legs.",
      "Stake at least 20 USDC.",
    ]);
    // no stake cap by default (owner decision 2026-12-10); the copy stays for a cap the admin may set later
    expect(validateBuild({ stake6: 60_000_000n, legs: 6 }).errors).toEqual(["Five legs is the limit."]);
    expect(validateBuild({ stake6: 1_000_000_000_000n, legs: 3 }).ok).toBe(true);
    expect(validateBuild({ stake6: 60_000_000n, legs: 3, maxStakeNow6: 50_000_000n }).errors).toEqual([
      `The most you can stake right now is 50 USDC.`,
    ]);
    expect(validateBuild({ stake6: 30_000_000n, legs: 3 }, DEFAULT_PARAMS).ok).toBe(true);
  });
});
