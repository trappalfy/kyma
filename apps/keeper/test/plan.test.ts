import { describe, expect, it } from "vitest";
import type { HlBook } from "@kyma/sdk";
import { DAY, dutiesFor, planEntry, planRegistry, chunks, type StreakView, isStuck, dec8, accountMismatch, nextSettleTime, entryWindow, inShard, slicesFor, sliceDue } from "../src/plan";

// 2026-12-10 06:00 UTC
const EXP = Date.UTC(2026, 11, 10, 6) / 1000;
const OPEN = EXP - DAY;
const mk = (outcome: number, underlying = 0) => ({ asset: "BTC" as const, underlying, outcome, expiry: EXP });

describe("planRegistry", () => {
  it("registers inside the window", () => {
    const r = planRegistry(OPEN + 60, [mk(100)], 3600, () => null);
    expect(r.actions).toHaveLength(1);
    expect(r.actions[0]!.args).toEqual([Math.floor(EXP / DAY), 0, 100, EXP]);
  });
  it("waits outside the window", () => {
    expect(planRegistry(OPEN - 1, [mk(100)], 3600, () => null).actions).toHaveLength(0);
    expect(planRegistry(OPEN + 3600, [mk(100)], 3600, () => null).actions).toHaveLength(0);
  });
  it("skips registered markets and flags a mismatch", () => {
    expect(planRegistry(OPEN + 60, [mk(100)], 3600, () => 100).actions).toHaveLength(0);
    const r = planRegistry(OPEN + 60, [mk(100)], 3600, () => 99);
    expect(r.actions).toHaveLength(0);
    expect(r.notes.join()).toContain("MISMATCH");
  });
  it("rejects expiries that are not 06:00 UTC", () => {
    const r = planRegistry(OPEN + 60, [{ ...mk(100), expiry: EXP + 60 }], 3600, () => null);
    expect(r.actions).toHaveLength(0);
  });
});

const book = (asks: [string, string][]): HlBook => ({ coin: "#10", time: 0, levels: [[], asks.map(([px, sz]) => ({ px, sz, n: 1 }))] }) as HlBook;
const base = { slices: 4, windowStart: OPEN, windowSec: 3600, slipBps: 150n, minPx8: 10_000_000n, maxPx8: 85_000_000n, minFillBps: 5_000n };

describe("planEntry", () => {
  it("fills fully on a deep book in whole shares within the limit", () => {
    const e = planEntry({ ...base, book: book([["0.5", "1000"]]), capital6: 20_000_000n });
    expect(e.shares).toBe(40);
    expect(e.cost6).toBe(20_000_000n);
    expect(e.belowMinFill).toBe(false);
    expect(e.slices.map((s) => s.notBefore)).toEqual([OPEN, OPEN + 900, OPEN + 1800, OPEN + 2700]);
  });
  it("never pays above best ask x (1 + slip)", () => {
    // 0.50 * 1.015 = 0.5075: the 0.51 level is out of reach
    const e = planEntry({ ...base, slices: 1, book: book([["0.5", "10"], ["0.51", "1000"]]), capital6: 50_000_000n });
    expect(e.shares).toBe(10);
    expect(e.belowMinFill).toBe(true);
  });
  it("consumes the book across slices", () => {
    const e = planEntry({ ...base, slices: 2, book: book([["0.5", "30"]]), capital6: 40_000_000n });
    expect(e.slices[0]!.shares).toBe(30);
    expect(e.slices[1]!.shares).toBe(0);
    expect(e.shares).toBe(30);
  });
  it("skips when the ask is outside the price bounds", () => {
    const e = planEntry({ ...base, book: book([["0.9", "1000"]]), capital6: 20_000_000n });
    expect(e.shares).toBe(0);
    expect(e.slices[0]!.reason).toMatch(/outside/);
  });
});

const sv = (o: Partial<StreakView>): StreakView => ({
  id: 1n,
  status: 0,
  currentLeg: 0,
  nLegs: 3,
  capital6: 99_000_000n, // 8 x 12 USDC: all 4 slices of P
  legSlices: 0,
  slicesSent: 0,
  openTime: OPEN + 100,
  entryStart: 0,
  entryEnd: 0,
  lastSliceTime: 0,
  updateNonce: 0n,
  pushedNonce: 0n,
  legExpiry: EXP,
  prevExpiry: 0,
  ...o,
});
const P = { rollSlices: 4, rollWindowSec: 3600, confirmDelaySec: 2, minSliceValue6: 12_000_000n };

describe("dutiesFor", () => {
  it("buys leg 1 right after open", () => {
    expect(dutiesFor(sv({}), OPEN + 120, P)).toEqual([{ fn: "enterLeg", streakId: 1n, slice: 0, why: expect.any(String) }]);
  });
  it("sends the other leg-1 slices right away, not on a roll schedule", () => {
    // midday open: slice 0 went out, the rest follow tick by tick (the old planner waited for a 06:00 window)
    const t = OPEN + 6 * 3600;
    const s = sv({ status: 2, openTime: t, slicesSent: 0b1, legSlices: 4, entryStart: t + 30, entryEnd: t + 30 + 3600, lastSliceTime: t + 30, legExpiry: EXP });
    expect(dutiesFor(s, t + 45, P)).toEqual([{ fn: "enterLeg", streakId: 1n, slice: 1, why: expect.any(String) }]);
  });
  it("evening open: tries once after open, then waits for the next roll and spaces the slices there", () => {
    const t = EXP - 10 * 3600; // 20:00 UTC
    const s = sv({ openTime: t, legExpiry: EXP });
    expect(dutiesFor(s, t + 60, P).map((d) => d.fn)).toEqual(["enterLeg"]);
    // after the first window and before the roll: nothing to do, and no false "no entry" alarm
    expect(dutiesFor(s, t + 3600, P)).toEqual([]);
    expect(dutiesFor(s, EXP - 60, P)).toEqual([]);
    expect(entryWindow(s, t + 3600, 3600)).toBeNull();
    // next roll window, the market of the next day: slice 0 of 4 at 06:12, not into the empty 06:00 book
    expect(dutiesFor({ ...s, legExpiry: EXP + DAY }, EXP + 5, P)).toEqual([]);
    expect(dutiesFor({ ...s, legExpiry: EXP + DAY }, EXP + 720, P)).toEqual([{ fn: "enterLeg", streakId: 1n, slice: 0, why: expect.any(String) }]);
    const rolled = { ...s, status: 2, legExpiry: EXP + DAY, slicesSent: 0b1, legSlices: 4, entryStart: EXP, entryEnd: EXP + 3600, lastSliceTime: EXP + 720 };
    expect(dutiesFor(rolled, EXP + 1439, P)).toEqual([]);
    expect(dutiesFor(rolled, EXP + 1440, P).map((d) => d.fn)).toEqual(["enterLeg"]);
    // nothing bought by the end of the roll window: close
    expect(dutiesFor(s, EXP + 3600, P).map((d) => d.fn)).toEqual(["markOutOfBounds"]);
  });
  it("spreads rolling slices over the window and confirms once at the end", () => {
    const s = sv({ status: 2, currentLeg: 1, prevExpiry: EXP, legExpiry: EXP + DAY, slicesSent: 0b1, legSlices: 4, entryStart: EXP, entryEnd: EXP + 3600, lastSliceTime: EXP + 720 });
    expect(dutiesFor(s, EXP + 730, P)).toEqual([]);
    // slices at 06:12, 06:24, 06:36, 06:48: never before the contract's notBefore (06:00, 06:15, 06:30, 06:45)
    expect(dutiesFor(s, EXP + 1440, P).map((d) => d.fn)).toEqual(["enterLeg"]);
    const all = { ...s, slicesSent: 0b1111, lastSliceTime: EXP + 2700 };
    expect(dutiesFor(all, EXP + 2701, P)).toEqual([]);
    expect(dutiesFor(all, EXP + 2702, P).map((d) => d.fn)).toEqual(["confirmLeg"]);
    // entry window over with slices missing (sends failed): confirm what was bought
    expect(dutiesFor(s, EXP + 3600, P).map((d) => d.fn)).toEqual(["confirmLeg"]);
  });
  it("marks out of bounds when the window passes with nothing bought", () => {
    const s = sv({ status: 2, currentLeg: 1, prevExpiry: EXP, legExpiry: EXP + DAY });
    expect(dutiesFor(s, EXP + 3599, P).map((d) => d.fn)).toEqual(["enterLeg"]);
    expect(dutiesFor(s, EXP + 3600, P).map((d) => d.fn)).toEqual(["markOutOfBounds"]);
  });
  it("does not close a rolling streak while the registry entry is still missing", () => {
    // 06:01 UTC, keeper has not registered the new day yet: currentMarket has no expiry
    const s = sv({ status: 2, currentLeg: 1, prevExpiry: EXP, legExpiry: 0 });
    expect(dutiesFor(s, EXP + 60, P)).toEqual([]);
    expect(dutiesFor(s, EXP + 720, P).map((d) => d.fn)).toEqual(["enterLeg"]);
  });
  it("buys a small leg in one order at the middle of the roll window", () => {
    // 20 USDC stake: 19.8 USDC < 2 x 12, one order (HyperCore rejects orders under 10 USDC), sent at 06:30
    const s = sv({ status: 2, currentLeg: 1, prevExpiry: EXP, legExpiry: EXP + DAY, capital6: 19_800_000n });
    expect(dutiesFor(s, EXP + 1799, P)).toEqual([]);
    expect(dutiesFor(s, EXP + 1800, P)).toEqual([{ fn: "enterLeg", streakId: 1n, slice: 0, why: expect.stringContaining("1/1") }]);
  });
  it("counts slices like the vault", () => {
    expect(slicesFor(19_800_000n, 6, 12_000_000n)).toBe(1);
    expect(slicesFor(23_999_999n, 6, 12_000_000n)).toBe(1);
    expect(slicesFor(49_500_000n, 6, 12_000_000n)).toBe(4);
    expect(slicesFor(72_000_000n, 6, 12_000_000n)).toBe(6);
    expect(slicesFor(5_000_000_000n, 6, 12_000_000n)).toBe(6);
    expect(slicesFor(5_000_000n, 6, 12_000_000n)).toBe(1);
  });
  it("never schedules a slice before the vault's notBefore", () => {
    for (let n = 1; n <= 24; n++)
      for (let k = 0; k < n; k++) expect(sliceDue({ start: 0, end: 3600, spaced: true }, k, n)).toBeGreaterThanOrEqual(Math.floor((k * 3600) / n));
  });
  it("settles a live leg after expiry", () => {
    expect(dutiesFor(sv({ status: 1 }), EXP + 10, P)).toEqual([]);
    expect(dutiesFor(sv({ status: 1 }), EXP + 60, P).map((d) => d.fn)).toEqual(["settleLeg"]);
  });
  it("matches StreakLogic.nextSettleTime", () => {
    expect(nextSettleTime(EXP - 1)).toBe(EXP);
    expect(nextSettleTime(EXP)).toBe(EXP + DAY);
    expect(nextSettleTime(100)).toBe(21_600);
  });
  it("splits streaks between keeper shards", () => {
    const one = { k: 0, n: 1 };
    expect([1n, 2n, 3n].every((id) => inShard(id, one))).toBe(true);
    expect([1n, 2n, 3n, 4n].filter((id) => inShard(id, { k: 1, n: 2 }))).toEqual([1n, 3n]);
  });
  it("chunks batches", () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("isStuck", () => {
  const t = { ticketId: "0x01", createdAt: 1_000, pending: true };
  it("waits 10 minutes before calling a ticket stuck", () => {
    expect(isStuck(t, 1_000 + 599, 600)).toBe(false);
    expect(isStuck(t, 1_000 + 600, 600)).toBe(true);
  });
  it("never flags an executed ticket", () => {
    expect(isStuck({ ...t, pending: false }, 1_000_000, 600)).toBe(false);
  });
});

describe("dec8", () => {
  it("parses exact decimals", () => {
    expect(dec8("16.0")).toBe(1_600_000_000n);
    expect(dec8("240.58874212")).toBe(24_058_874_212n);
    expect(dec8("0.5")).toBe(50_000_000n);
    expect(dec8("7")).toBe(700_000_000n);
  });
});

describe("accountMismatch", () => {
  const held = { account: "0xa", token: "+647350", shares8: 1_600_000_000n, usdc8: 1_000_000_000n };
  it("passes when the account matches", () => {
    expect(accountMismatch(held, [{ coin: "USDC", total: "10.0" }, { coin: "+647350", total: "16.0" }])).toBeNull();
  });
  it("accepts extra USDC sent in", () => {
    expect(accountMismatch(held, [{ coin: "USDC", total: "12.5" }, { coin: "+647350", total: "16.0" }])).toBeNull();
  });
  it("flags missing shares", () => {
    expect(accountMismatch(held, [{ coin: "USDC", total: "10.0" }, { coin: "+647350", total: "15.0" }])).toMatch(/\+647350/);
    expect(accountMismatch(held, [{ coin: "USDC", total: "10.0" }])).toMatch(/0\.0000 \+647350/);
  });
  it("flags missing USDC beyond dust", () => {
    expect(accountMismatch(held, [{ coin: "USDC", total: "9.999999" }, { coin: "+647350", total: "16.0" }])).toBeNull();
    expect(accountMismatch(held, [{ coin: "USDC", total: "9.99" }, { coin: "+647350", total: "16.0" }])).toMatch(/USDC/);
  });
});
