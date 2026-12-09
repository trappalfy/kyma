import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { parseRetryableData, retryableTicketId } from "../src/retryable";

const F = new URL("./fixtures/retryable-2732399.json", import.meta.url).pathname;

describe("retryable ticket id", () => {
  it.skipIf(!existsSync(F))("matches a real HyperEVM -> Elysium ticket found on Elysium", () => {
    const f = JSON.parse(readFileSync(F, "utf8"));
    const id = retryableTicketId({
      childChainId: 99901,
      messageNumber: BigInt(f.messageNumber),
      sender: f.sender as Address,
      baseFeeL1: BigInt(f.baseFeeL1),
      p: parseRetryableData(f.inboxData as Hex),
    });
    expect(id).toBe(f.expectedTicketId);
  });

  it("parses the packed inbox message", () => {
    const w = (v: bigint | string) => (typeof v === "string" ? v.slice(2).padStart(64, "0") : v.toString(16).padStart(64, "0"));
    const to = "0x00000000000000000000000000000000000000aa";
    const data = ("0x" +
      w(to) +
      w(1n) +
      w(2n) +
      w(3n) +
      w("0x00000000000000000000000000000000000000bb") +
      w("0x00000000000000000000000000000000000000cc") +
      w(100000n) +
      w(5n) +
      w(2n) +
      "abcd") as Hex;
    const p = parseRetryableData(data);
    expect(p.to.toLowerCase()).toBe(to);
    expect(p.deposit).toBe(2n);
    expect(p.gasLimit).toBe(100000n);
    expect(p.data).toBe("0xabcd");
  });
});
