/**
 * CoreWriter action encoding (TS mirror of contracts/hyperevm CoreWriterLib), for the keeper's dry-run plans and tests.
 * Layout: byte 0 = version 0x01, bytes 1..3 = action id big-endian, then abi.encode(fields).
 */
import { concatHex, encodeAbiParameters, keccak256, encodePacked, toHex, type Hex } from "viem";

export const ACTION_LIMIT_ORDER = 1;
export const ACTION_SPOT_SEND = 6;
export const TIF_IOC = 3;

function header(actionId: number): Hex {
  return toHex(new Uint8Array([1, (actionId >> 16) & 0xff, (actionId >> 8) & 0xff, actionId & 0xff]));
}

export function encodeLimitOrder(o: {
  asset: number;
  isBuy: boolean;
  limitPx8: bigint;
  sz8: bigint;
  reduceOnly?: boolean;
  tif?: number;
  cloid?: bigint;
}): Hex {
  const body = encodeAbiParameters(
    [
      { type: "uint32" },
      { type: "bool" },
      { type: "uint64" },
      { type: "uint64" },
      { type: "bool" },
      { type: "uint8" },
      { type: "uint128" },
    ],
    [o.asset, o.isBuy, o.limitPx8, o.sz8, o.reduceOnly ?? false, o.tif ?? TIF_IOC, o.cloid ?? 0n],
  );
  return concatHex([header(ACTION_LIMIT_ORDER), body]);
}

export function encodeSpotSend(destination: Hex, token: bigint, wei: bigint): Hex {
  const body = encodeAbiParameters([{ type: "address" }, { type: "uint64" }, { type: "uint64" }], [destination, token, wei]);
  return concatHex([header(ACTION_SPOT_SEND), body]);
}

/** Same derivation as KymaVault: uint128(uint256(keccak256(abi.encodePacked(streakId, leg, slice)))). */
/** Must match StreakLogic: `uint128(uint256(keccak256(abi.encode(streakId, leg, slice))))` (abi.encode, not packed). */
export function sliceCloid(streakId: bigint, leg: number, slice: number): bigint {
  const h = keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint8" }, { type: "uint8" }], [streakId, leg, slice]));
  return BigInt(h) & ((1n << 128n) - 1n);
}
