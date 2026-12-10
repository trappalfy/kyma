import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, keccak256, parseAbiItem, type Address, type Hex } from "viem";
import { SYSTEM } from "@kyma/sdk";
import { RECENT_BLOCKS, scanTickets, type Chain } from "../src/chain";
import type { KeeperConfig } from "../src/config";

const F = new URL("./fixtures/retryable-2732399.json", import.meta.url).pathname;
const inboxEv = parseAbiItem("event InboxMessageDelivered(uint256 indexed messageNum, bytes data)");
const bridgeEv = parseAbiItem(
  "event MessageDelivered(uint256 indexed messageIndex, bytes32 indexed beforeInboxAcc, address inbox, uint8 kind, address sender, bytes32 messageDataHash, uint256 baseFeeL1, uint64 timestamp)",
);
const VAULT = "0x00000000000000000000000000000000000000aa" as Address;

/** A fake HyperEVM client: the vault's logs come from `vaultTxs`, receipts carry the real ticket's inbox and bridge logs. */
function fakeHyper(name: string, calls: string[], vaultTxs: Hex[], f: { messageNumber: string; inboxData: Hex; sender: Address; baseFeeL1: string; kind: number }) {
  const n = BigInt(f.messageNumber);
  const inboxLog = {
    address: SYSTEM.hyperEvm.elyInbox,
    topics: encodeEventTopics({ abi: [inboxEv], args: { messageNum: n } }),
    data: encodeAbiParameters([{ type: "bytes" }], [f.inboxData]),
  };
  const bridgeLog = {
    address: SYSTEM.hyperEvm.elyBridge,
    topics: encodeEventTopics({ abi: [bridgeEv], args: { messageIndex: n, beforeInboxAcc: keccak256("0x01") } }),
    data: encodeAbiParameters(
      [{ type: "address" }, { type: "uint8" }, { type: "address" }, { type: "bytes32" }, { type: "uint256" }, { type: "uint64" }],
      [SYSTEM.hyperEvm.elyInbox, f.kind, f.sender, keccak256(f.inboxData), BigInt(f.baseFeeL1), 1_765_000_000n],
    ),
  };
  return {
    getLogs: async ({ address, fromBlock, toBlock }: { address: Address; fromBlock: bigint; toBlock: bigint }) => {
      calls.push(`${name}:getLogs ${fromBlock}-${toBlock} ${address}`);
      return fromBlock === 0n ? vaultTxs.map((transactionHash) => ({ transactionHash })) : [];
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      calls.push(`${name}:receipt ${hash}`);
      return { blockNumber: 7n, logs: [inboxLog, bridgeLog, { address: VAULT, topics: [], data: "0x" }] };
    },
    getBlock: async () => ({ timestamp: 1_765_000_000n }),
  };
}

describe("scanTickets", () => {
  it.skipIf(!existsSync(F))("reads only vault transactions and rebuilds the real ticket id", async () => {
    const f = JSON.parse(readFileSync(F, "utf8"));
    const calls: string[] = [];
    const ch = {
      hyper: fakeHyper("recent", calls, [f.parentTx], f),
      hyperOld: fakeHyper("old", calls, [f.parentTx], f),
      ely: {
        getTransaction: async () => ({}),
        readContract: async () => 1_800_000_000n,
      },
      wallet: null,
      keeper: null,
    } as unknown as Chain;

    const head = 1_050n;
    const out = await scanTickets(ch, { logSpan: 500n } as KeeperConfig, VAULT, 0n, head);

    expect(out).toHaveLength(1);
    expect(out[0]?.ticketId).toBe(f.expectedTicketId);
    expect(out[0]?.messageNum).toBe(BigInt(f.messageNumber));
    expect(out[0]?.pending).toBe(true);
    expect(out[0]?.created).toBe(true);

    // vault-filtered getLogs only; old spans go to the reversed (public-first) client, the newest span to the private node
    expect(calls.filter((x) => x.includes("getLogs")).every((x) => x.endsWith(VAULT))).toBe(true);
    expect(calls).toContain("old:getLogs 0-499 " + VAULT);
    expect(calls).toContain("old:getLogs 500-999 " + VAULT);
    expect(head - 1000n).toBeLessThan(RECENT_BLOCKS);
    expect(calls).toContain("recent:getLogs 1000-1050 " + VAULT);
    expect(calls).toContain(`old:receipt ${f.parentTx}`);
  });

  it("skips spans with no vault transactions without reading receipts", async () => {
    const calls: string[] = [];
    const fake = fakeHyper("recent", calls, [], { messageNumber: "1", inboxData: "0x", sender: VAULT, baseFeeL1: "0", kind: 9 });
    const ch = { hyper: fake, hyperOld: fake, ely: {}, wallet: null, keeper: null } as unknown as Chain;
    const out = await scanTickets(ch, { logSpan: 500n } as KeeperConfig, VAULT, 0n, 40n);
    expect(out).toEqual([]);
    expect(calls).toEqual(["recent:getLogs 0-40 " + VAULT]);
  });
});
