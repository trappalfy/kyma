/**
 * Chain access for the keeper. Reads always; writes only in live mode with a key the owner provides.
 * In dry mode every planned call is simulated with eth_call when the contracts exist, and only printed otherwise.
 */
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  decodeEventLog,
  encodeFunctionData,
  http,
  parseAbi,
  parseAbiItem,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { elysium, hyperEvm, kymaVaultAbi, outcomeRegistryAbi, rpcTransport, rpcUrls, SYSTEM } from "@kyma/sdk";
import { encoding, tokenNameOf } from "@kyma/core";
import type { KeeperConfig } from "./config";
import type { StreakView } from "./plan";
import { parseRetryableData, retryableTicketId } from "./retryable";

export interface Chain {
  hyper: PublicClient;
  /** HyperEVM log scans of older blocks: the URLs after the first (the free-tier node listed first serves only the newest ~110 blocks), no retries */
  hyperOld: PublicClient;
  ely: PublicClient;
  wallet: WalletClient | null;
  keeper: Address | null;
}

export function connect(c: KeeperConfig): Chain {
  // HYPEREVM_RPC_URL / ELYSIUM_RPC_URL may list several URLs: the first serves, the next take over on errors
  const hyper = createPublicClient({ chain: hyperEvm, transport: rpcTransport(c.hyperEvmRpc, hyperEvm, { retryCount: 4, retryDelay: 800 }) }) as PublicClient;
  const urls = rpcUrls(c.hyperEvmRpc);
  const older = (urls.length > 1 ? urls.slice(1) : urls).join(",") || undefined;
  // one attempt: a rate-limited public RPC fails fast and the backfill waits for the next tick
  const hyperOld = createPublicClient({ chain: hyperEvm, transport: rpcTransport(older, hyperEvm, { retryCount: 0 }) }) as PublicClient;
  const ely = createPublicClient({ chain: elysium, transport: rpcTransport(c.elysiumRpc, elysium, { retryCount: 4, retryDelay: 800 }) }) as PublicClient;
  if (c.mode === "live" && c.privateKey) {
    const account = privateKeyToAccount(c.privateKey);
    return { hyper, hyperOld, ely, wallet: createWalletClient({ account, chain: hyperEvm, transport: rpcTransport(c.hyperEvmRpc, hyperEvm) }), keeper: account.address };
  }
  return { hyper, hyperOld, ely, wallet: null, keeper: c.privateKey ? privateKeyToAccount(c.privateKey).address : null };
}

export async function registryState(ch: Chain, registry: Address) {
  const [windowSec, frozen] = await Promise.all([
    ch.hyper.readContract({ address: registry, abi: outcomeRegistryAbi, functionName: "windowSec" }),
    ch.hyper.readContract({ address: registry, abi: outcomeRegistryAbi, functionName: "frozen" }),
  ]);
  return { windowSec: Number(windowSec), frozen: Boolean(frozen) };
}

export async function registeredOutcome(ch: Chain, registry: Address, day: number, underlying: number): Promise<number | null> {
  const r = (await ch.hyper.readContract({ address: registry, abi: outcomeRegistryAbi, functionName: "marketOf", args: [day, underlying] })) as readonly [
    number,
    bigint,
  ];
  return r[1] === 0n ? null : Number(r[0]);
}

/** Lowest streak id that may still need work: every id below it is Paid with all updates pushed. */
let lowestOpen = 1n;
const READ_CHUNK = 150;

/**
 * All streaks that may still need work. Reads go through Multicall3 in chunks, and a cursor skips the finished
 * prefix, so a tick costs a few calls per ~150 live streaks instead of one call per streak ever opened.
 */
export async function loadStreaks(ch: Chain, vault: Address): Promise<StreakView[]> {
  const next = (await ch.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "nextStreakId" })) as bigint;
  const live: { id: bigint; s: Record<string, unknown> }[] = [];
  let prefixDone = true;
  for (let a = lowestOpen; a < next; a += BigInt(READ_CHUNK)) {
    const ids: bigint[] = [];
    for (let id = a; id < next && id < a + BigInt(READ_CHUNK); id++) ids.push(id);
    const res = await ch.hyper.multicall({
      allowFailure: false,
      contracts: ids.map((id) => ({ address: vault, abi: kymaVaultAbi, functionName: "getStreak", args: [id] }) as const),
    });
    res.forEach((r, i) => {
      const s = r as unknown as Record<string, unknown>;
      const status = Number(s.status);
      // Paid / Redeemed: done on HyperEVM once every update is pushed
      const done = (status === 7 || status === 8) && (s.updateNonce as bigint) <= (s.pushedNonce as bigint);
      if (done) {
        if (prefixDone) lowestOpen = ids[i]! + 1n;
        return;
      }
      prefixDone = false;
      live.push({ id: ids[i]!, s });
    });
  }

  const out: StreakView[] = [];
  for (let a = 0; a < live.length; a += READ_CHUNK) {
    const part = live.slice(a, a + READ_CHUNK);
    const res = await ch.hyper.multicall({
      allowFailure: true,
      contracts: part.flatMap(({ id }) => [
        { address: vault, abi: kymaVaultAbi, functionName: "currentMarket", args: [id] } as const,
        { address: vault, abi: kymaVaultAbi, functionName: "getLegs", args: [id] } as const,
      ]),
    });
    part.forEach(({ id, s }, i) => {
      const m = res[2 * i]!;
      const lg = res[2 * i + 1]!;
      const legExpiry = m.status === "success" ? Number((m.result as readonly [number, bigint, number])[1]) : 0;
      const legs = lg.status === "success" ? (lg.result as readonly { outcome: number; expiry: bigint; shares8: bigint }[]) : [];
      const status = Number(s.status);
      const cur = Number(s.currentLeg);
      const side = Number((BigInt(s.legsPacked as bigint) >> BigInt(16 * cur)) & 0xffn);
      let held: StreakView["held"];
      const l = legs[cur];
      if ((status === 1 || status === 5) && legExpiry > Date.now() / 1000 && l && l.shares8 > 0n) {
        held = {
          account: String(s.account),
          token: tokenNameOf(encoding(l.outcome, side as 0 | 1)),
          shares8: l.shares8,
          usdc8: BigInt(s.usdcAfterEntry8 as bigint),
        };
      }
      out.push({
        held,
        id,
        status,
        currentLeg: cur,
        nLegs: Number(s.nLegs),
        capital6: BigInt(s.capital6 as bigint),
        legSlices: Number(s.legSlices),
        slicesSent: Number(s.slicesSent),
        openTime: Number(s.openTime),
        entryStart: Number(s.entryStart),
        entryEnd: Number(s.entryEnd),
        lastSliceTime: Number(s.lastSliceTime),
        updateNonce: s.updateNonce as bigint,
        pushedNonce: s.pushedNonce as bigint,
        legExpiry,
        prevExpiry: cur > 0 && legs[cur - 1] ? Number(legs[cur - 1]!.expiry) : 0,
      });
    });
  }
  return out;
}

export async function vaultParams(ch: Chain, vault: Address) {
  return (await ch.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "params" })) as Record<string, bigint | number>;
}

export interface PlannedTx {
  chain: "hyperevm" | "elysium";
  to: Address;
  fn: string;
  args: readonly unknown[];
  why: string;
}

export interface TxResult {
  tx: PlannedTx;
  outcome: "printed" | "simulated-ok" | "simulated-revert" | "sent" | "failed";
  detail?: string;
}

/** Dry: simulate (when the target exists) and print. Live: send and wait. */
export async function execute(ch: Chain, c: KeeperConfig, tx: PlannedTx, abi: Abi): Promise<TxResult> {
  const client = tx.chain === "hyperevm" ? ch.hyper : ch.ely;
  const code = await client.getCode({ address: tx.to }).catch(() => undefined);
  if (!code || code === "0x") return { tx, outcome: "printed", detail: "contract not deployed" };
  try {
    await client.simulateContract({ address: tx.to, abi, functionName: tx.fn, args: tx.args as unknown[], account: ch.keeper ?? undefined });
  } catch (e) {
    return { tx, outcome: "simulated-revert", detail: (e as Error).message.split("\n")[0] };
  }
  if (c.mode !== "live" || !ch.wallet) return { tx, outcome: "simulated-ok" };
  try {
    const hash = await ch.wallet.writeContract({ address: tx.to, abi, functionName: tx.fn, args: tx.args as unknown[], chain: hyperEvm, account: ch.wallet.account! });
    const r = await ch.hyper.waitForTransactionReceipt({ hash, timeout: 60_000 });
    return { tx, outcome: r.status === "success" ? "sent" : "failed", detail: hash };
  } catch (e) {
    return { tx, outcome: "failed", detail: (e as Error).message.split("\n")[0] };
  }
}

// ---------------------------------------------------------------- batched vault calls

const multicall3Abi = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) payable returns (Result[] returnData)",
]);
/** Rough gas per call for packing; every batch is still estimated before it is sent. */
const GAS_HINT: Record<string, bigint> = { enterLeg: 450_000n, confirmLeg: 150_000n, settleLeg: 130_000n, markOutOfBounds: 100_000n };
/** HyperEVM small blocks hold 3M gas; stay well under so a batch never waits for a big block. */
const BATCH_GAS = 2_400_000n;
const MAX_TX_GAS = 2_800_000n;
const SIM_CHUNK = 20;

/**
 * Vault duties (enterLeg, confirmLeg, settleLeg, markOutOfBounds) are permissionless, so the keeper sends many of them
 * in one Multicall3.aggregate3 transaction. Each call is simulated first (allowFailure, so one revert does not hide
 * the others); only calls that succeed are packed into transactions that fit a small block.
 */
export async function executeVaultBatch(ch: Chain, c: KeeperConfig, txs: PlannedTx[]): Promise<TxResult[]> {
  if (!txs.length) return [];
  const vault = txs[0]!.to;
  const code = await ch.hyper.getCode({ address: vault }).catch(() => undefined);
  if (!code || code === "0x") return txs.map((tx) => ({ tx, outcome: "printed", detail: "contract not deployed" }));
  const mc = SYSTEM.hyperEvm.multicall3 as Address;
  const call = (tx: PlannedTx) => ({
    target: tx.to,
    allowFailure: true,
    callData: encodeFunctionData({ abi: kymaVaultAbi as Abi, functionName: tx.fn, args: tx.args as unknown[] }),
  });

  const results: TxResult[] = [];
  const ok: PlannedTx[] = [];
  for (let a = 0; a < txs.length; a += SIM_CHUNK) {
    const part = txs.slice(a, a + SIM_CHUNK);
    try {
      const { result } = await ch.hyper.simulateContract({ address: mc, abi: multicall3Abi, functionName: "aggregate3", args: [part.map(call)], account: ch.keeper ?? undefined });
      part.forEach((tx, i) => {
        const r = result[i]!;
        if (r.success) ok.push(tx);
        else results.push({ tx, outcome: "simulated-revert", detail: vaultError(r.returnData) });
      });
    } catch (e) {
      for (const tx of part) results.push({ tx, outcome: "simulated-revert", detail: (e as Error).message.split("\n")[0] });
    }
  }
  if (c.mode !== "live" || !ch.wallet) return [...results, ...ok.map((tx) => ({ tx, outcome: "simulated-ok" as const }))];

  // pack by gas hint, estimate, split if a batch is heavier than a small block allows
  const batches: PlannedTx[][] = [];
  let cur: PlannedTx[] = [];
  let gas = 0n;
  for (const tx of ok) {
    const g = GAS_HINT[tx.fn] ?? 300_000n;
    if (cur.length && gas + g > BATCH_GAS) {
      batches.push(cur);
      cur = [];
      gas = 0n;
    }
    cur.push(tx);
    gas += g;
  }
  if (cur.length) batches.push(cur);

  const send = async (batch: PlannedTx[]): Promise<void> => {
    const args = [batch.map(call)] as const;
    let est: bigint;
    try {
      est = await ch.hyper.estimateContractGas({ address: mc, abi: multicall3Abi, functionName: "aggregate3", args, account: ch.wallet!.account! });
    } catch (e) {
      for (const tx of batch) results.push({ tx, outcome: "failed", detail: `estimate: ${(e as Error).message.split("\n")[0]}` });
      return;
    }
    if (est > MAX_TX_GAS && batch.length > 1) {
      const mid = Math.ceil(batch.length / 2);
      await send(batch.slice(0, mid));
      await send(batch.slice(mid));
      return;
    }
    try {
      const hash = await ch.wallet!.writeContract({ address: mc, abi: multicall3Abi, functionName: "aggregate3", args, gas: (est * 12n) / 10n, chain: hyperEvm, account: ch.wallet!.account! });
      const r = await ch.hyper.waitForTransactionReceipt({ hash, timeout: 60_000 });
      for (const tx of batch) results.push({ tx, outcome: r.status === "success" ? "sent" : "failed", detail: `${hash} (batch of ${batch.length})` });
    } catch (e) {
      for (const tx of batch) results.push({ tx, outcome: "failed", detail: (e as Error).message.split("\n")[0] });
    }
  };
  for (const b of batches) await send(b);
  return results;
}

function vaultError(data: Hex): string {
  try {
    const e = decodeErrorResult({ abi: kymaVaultAbi as Abi, data });
    return `${e.errorName}(${(e.args ?? []).map(String).join(", ")})`;
  } catch {
    return data.length > 10 ? data.slice(0, 10) : "reverted";
  }
}

// ---------------------------------------------------------------- retryables

const inboxEv = parseAbiItem("event InboxMessageDelivered(uint256 indexed messageNum, bytes data)");
const bridgeEv = parseAbiItem(
  "event MessageDelivered(uint256 indexed messageIndex, bytes32 indexed beforeInboxAcc, address inbox, uint8 kind, address sender, bytes32 messageDataHash, uint256 baseFeeL1, uint64 timestamp)",
);
const arbRetryableAbi = [
  parseAbiItem("function getTimeout(bytes32 ticketId) view returns (uint256)"),
  parseAbiItem("function redeem(bytes32 ticketId) returns (bytes32)"),
] as const;

export interface TicketStatus {
  messageNum: bigint;
  ticketId: Hex;
  parentTx: Hex;
  created: boolean;
  /** still open on Elysium: auto-redeem did not run or failed */
  pending: boolean;
  timeout?: number;
  /** parent block time, unix seconds */
  createdAt: number;
}

/** Ticket timeout on Elysium, or undefined once it was redeemed (or expired). */
export async function ticketTimeout(ch: Chain, ticketId: Hex): Promise<number | undefined> {
  try {
    return Number(await ch.ely.readContract({ address: SYSTEM.elysium.arbRetryableTx, abi: arbRetryableAbi, functionName: "getTimeout", args: [ticketId] }));
  } catch {
    return undefined; // NoTicketWithID: redeemed (or expired)
  }
}

/**
 * Tickets the vault sent in [fromBlock, toBlock], scanned in small spans; `older` ranges go through `hyperOld`. Every vault call that sends a ticket
 * (open, payout, pushUpdates) emits a vault event, so only the vault's own transactions are read, never the
 * other senders that share the Elysium inbox. A ticket that still has a timeout on Elysium was not redeemed yet;
 * the caller decides when it counts as stuck.
 */
export async function scanTickets(ch: Chain, c: KeeperConfig, vault: Address, fromBlock: bigint, toBlock: bigint, older = false): Promise<TicketStatus[]> {
  const out: TicketStatus[] = [];
  const inbox = SYSTEM.hyperEvm.elyInbox.toLowerCase();
  const bridge = SYSTEM.hyperEvm.elyBridge.toLowerCase();
  for (let a = fromBlock; a <= toBlock; a += c.logSpan) {
    const b = a + c.logSpan - 1n > toBlock ? toBlock : a + c.logSpan - 1n;
    const cl = older ? ch.hyperOld : ch.hyper;
    const vaultLogs = await cl.getLogs({ address: vault, fromBlock: a, toBlock: b });
    const txs = [...new Set(vaultLogs.map((l) => l.transactionHash).filter((h): h is Hex => !!h))];
    for (const hash of txs) {
      const r = await cl.getTransactionReceipt({ hash });
      const delivered = r.logs.filter((x) => x.address.toLowerCase() === bridge).map((x) => decodeOr(bridgeEv, x));
      for (const x of r.logs) {
        if (x.address.toLowerCase() !== inbox) continue;
        const l = decodeOr(inboxEv, x);
        if (!l) continue;
        const m = delivered.find((e) => e && e.args.messageIndex === l.args.messageNum);
        if (!m || m.args.kind !== 9) continue;
        const ticketId = retryableTicketId({
          childChainId: elysium.id,
          messageNumber: l.args.messageNum,
          sender: m.args.sender,
          baseFeeL1: m.args.baseFeeL1,
          p: parseRetryableData(l.args.data),
        });
        const created = await ch.ely.getTransaction({ hash: ticketId }).then(
          () => true,
          () => false,
        );
        const timeout = await ticketTimeout(ch, ticketId);
        const createdAt = Number((await cl.getBlock({ blockNumber: r.blockNumber })).timestamp);
        out.push({ messageNum: l.args.messageNum, ticketId, parentTx: hash, created, pending: timeout !== undefined, timeout, createdAt });
      }
    }
    if (b < toBlock) await new Promise((r) => setTimeout(r, 250));
  }
  return out;
}

function decodeOr<E extends typeof inboxEv | typeof bridgeEv>(ev: E, x: { data: Hex; topics: readonly Hex[] }) {
  try {
    return decodeEventLog({ abi: [ev] as [E], data: x.data, topics: x.topics as [Hex, ...Hex[]] });
  } catch {
    return null;
  }
}

export const ARB_RETRYABLE_ABI = arbRetryableAbi;
