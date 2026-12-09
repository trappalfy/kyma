import { describe, expect, it } from "vitest";
import { encodeLimitOrder, encodeSpotSend } from "../src/corewriter";

describe("CoreWriter encoding", () => {
  it("limit order: version, action id, abi body", () => {
    const hex = encodeLimitOrder({ asset: 100_647_350, isBuy: true, limitPx8: 50_750_000n, sz8: 40n * 100_000_000n, cloid: 7n });
    expect(hex.slice(0, 10)).toBe("0x01000001");
    // 7 static words after the 4-byte header
    expect((hex.length - 10) / 64).toBe(7);
    expect(BigInt("0x" + hex.slice(10, 74))).toBe(100_647_350n);
    expect(BigInt("0x" + hex.slice(74, 138))).toBe(1n);
    expect(BigInt("0x" + hex.slice(138, 202))).toBe(50_750_000n);
    expect(BigInt("0x" + hex.slice(202, 266))).toBe(4_000_000_000n);
    expect(BigInt("0x" + hex.slice(330, 394))).toBe(3n);
  });
  it("spot send to the USDC system address", () => {
    const hex = encodeSpotSend("0x2000000000000000000000000000000000000000", 0n, 12_300n);
    expect(hex.slice(0, 10)).toBe("0x01000006");
    expect(hex.slice(10, 74)).toBe("0000000000000000000000002000000000000000000000000000000000000000");
  });
});

import { sliceCloid } from "../src/corewriter";
import { encodeAbiParameters as enc, keccak256 as k } from "viem";
describe("sliceCloid", () => {
  it("matches the vault's abi.encode derivation", () => {
    const want = BigInt(k(enc([{ type: "uint256" }, { type: "uint8" }, { type: "uint8" }], [7n, 2, 3]))) & ((1n << 128n) - 1n);
    expect(sliceCloid(7n, 2, 3)).toBe(want);
    expect(sliceCloid(7n, 2, 3)).not.toBe(sliceCloid(7n, 3, 2));
  });
});
