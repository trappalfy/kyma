import { describe, expect, it } from "vitest";
import { feedId, fmtFixed, legFeedKind, legOf, statusFeedKind, toListingDto, toStreakDto, type VaultLeg, type VaultStreak } from "../src/chain-map";

// leg i at bits [16i, 16i+16): underlying << 8 | side
const pack = (legs: Array<[number, number]>) => legs.reduce((acc, [u, s], i) => acc | (BigInt((u << 8) | s) << BigInt(16 * i)), 0n);

const emptyLeg: VaultLeg = { outcome: 0, expiry: 0n, shares8: 0n, cost8: 0n, result: 0, px8: 0n, payout8: 0n };

const streak = (over: Partial<VaultStreak> = {}): VaultStreak => ({
  owner: "0x00000000000000000000000000000000000000a1",
  status: 1,
  nLegs: 3,
  currentLeg: 1,
  bankBps: 2500,
  account: "0x00000000000000000000000000000000000000c1",
  legsPacked: pack([
    [0, 0],
    [1, 1],
    [3, 0],
  ]),
  openTime: 1_765_000_000n,
  updateNonce: 4n,
  stake6: 50_000_000n,
  banked6: 12_500_000n,
  value6: 71_250_000n,
  payout6: 0n,
  ...over,
});

describe("fmtFixed", () => {
  it("formats fixed point without float error", () => {
    expect(fmtFixed(50_000_000n, 6, 6)).toBe("50");
    expect(fmtFixed(1_234_567n, 6, 6)).toBe("1.234567");
    expect(fmtFixed(51_230_000n, 8, 4)).toBe("0.5123");
    expect(fmtFixed(51_239_999n, 8, 4)).toBe("0.5123");
    expect(fmtFixed(0n, 6, 6)).toBe("0");
  });
});

describe("legOf", () => {
  it("unpacks underlying and side per leg", () => {
    const p = streak().legsPacked;
    expect(legOf(p, 0)).toEqual({ asset: "BTC", side: "up" });
    expect(legOf(p, 1)).toEqual({ asset: "ETH", side: "down" });
    expect(legOf(p, 2)).toEqual({ asset: "SOL", side: "up" });
  });
  it("rejects an unknown underlying", () => {
    expect(() => legOf(pack([[9, 0]]), 0)).toThrow();
  });
});

describe("toStreakDto", () => {
  const legs: VaultLeg[] = [
    { outcome: 1234, expiry: 1_765_008_000n, shares8: 9_700_000_000n, cost8: 4_970_000_000n, result: 1, px8: 51_200_000n, payout8: 9_700_000_000n },
    { outcome: 1241, expiry: 1_765_094_400n, shares8: 0n, cost8: 0n, result: 0, px8: 0n, payout8: 0n },
    emptyLeg,
    emptyLeg,
    emptyLeg,
  ];

  it("maps a live streak with 1-based legs", () => {
    const d = toStreakDto(7n, streak(), legs, { holder: null, redeemed: false, payout6: null }, 99);
    expect(d.id).toBe("7");
    expect(d.status).toBe("Live");
    expect(d.stake).toBe("50");
    expect(d.banked).toBe("12.5");
    expect(d.value).toBe("71.25");
    expect(d.payout).toBeNull();
    expect(d.currentLeg).toBe(2);
    expect(d.legs).toHaveLength(3);
    expect(d.legs[0]).toEqual({ index: 1, asset: "BTC", side: "up", outcome: 1234, expiry: 1_765_008_000, px: "0.512", shares: "97", result: "hit" });
    expect(d.legs[1]).toMatchObject({ index: 2, asset: "ETH", side: "down", outcome: 1241, px: null, shares: null, result: null });
    expect(d.legs[2]).toMatchObject({ index: 3, outcome: null, expiry: null, result: null });
    expect(d.owner).toBe(streak().owner);
    expect(d.updatedAt).toBe(99);
  });

  it("uses the current token holder and the Elysium payout", () => {
    const holder = "0x00000000000000000000000000000000000000b2";
    const d = toStreakDto(7n, streak({ status: 7, payout6: 80_000_000n }), legs, { holder, redeemed: false, payout6: 80_000_000n }, 1);
    expect(d.owner).toBe(holder);
    expect(d.status).toBe("Paid");
    expect(d.payout).toBe("80");
  });

  it("shows Redeemed once Elysium says so", () => {
    const d = toStreakDto(7n, streak({ status: 7 }), legs, { holder: null, redeemed: true, payout6: 80_000_000n }, 1);
    expect(d.status).toBe("Redeemed");
  });

  it("hides a zero payout", () => {
    const d = toStreakDto(7n, streak({ status: 4 }), legs, { holder: null, redeemed: false, payout6: 0n }, 1);
    expect(d.status).toBe("Busted");
    expect(d.payout).toBeNull();
  });
});

describe("toListingDto", () => {
  it("maps a listing", () => {
    const l = toListingDto(3n, { seller: "0xs", expiry: 1_765_100_000n, feeBps: 100, active: true, tokenId: 7n, price6: 64_500_000n, nonce: 4n }, null, 5);
    expect(l).toEqual({ id: "3", tokenId: "7", seller: "0xs", price: "64.5", expiry: 1_765_100_000, updateNonce: 4, streak: null, createdAt: 5 });
  });
});

describe("feed kinds", () => {
  it("maps leg results", () => {
    expect(legFeedKind(0)).toBeNull();
    expect(legFeedKind(1)).toBe("leg_hit");
    expect(legFeedKind(2)).toBe("leg_miss");
    expect(legFeedKind(3)).toBe("leg_hit");
  });
  it("maps status changes that are news", () => {
    expect(statusFeedKind(1)).toBeNull();
    expect(statusFeedKind(3)).toBe("won");
    expect(statusFeedKind(4)).toBe("busted");
    expect(statusFeedKind(7)).toBeNull();
  });
  it("builds stable ids", () => {
    expect(feedId("h", "0xabc", 3)).toBe("h:0xabc:3");
  });
});
