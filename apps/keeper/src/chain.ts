/**
 * Chain access for the keeper. Reads always; writes only in live mode with a key the owner provides.
 * In dry mode every planned call is simulated with eth_call when the contracts exist, and only printed otherwise.
 */
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  parseAbiItem,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { elysium, hyperEvm, kymaVaultAbi, outcomeRegistryAbi, SYSTEM } from "@kyma/sdk";
import { encoding, tokenNameOf } from "@kyma/core";
import type { KeeperConfig } from "./config";
import type { StreakView } from "./plan";
import { parseRetryableData, retryableTicketId } from "./retryable";

export interface Chain {
  hyper: PublicClient;
  ely: PublicClient;
  wallet: WalletClient | null;
  keeper: Address | null;
}

export function connect(c: KeeperConfig): Chain {
  const hyper = createPublicClient({ chain: hyperEvm, transport: http(c.hyperEvmRpc, { retryCount: 4, retryDelay: 800 }) }) as PublicClient;
  const ely = createPublicClient({ chain: elysium, transport: http(c.elysiumRpc, { retryCount: 4, retryDelay: 800 }) }) as PublicClient;
  if (c.mode === "live" && c.privateKey) {
    const account = privateKeyToAccount(c.privateKey);
    return { hyper, ely, wallet: createWalletClient({ account, chain: hyperEvm, transport: http(c.hyperEvmRpc) }), keeper: account.address };
  }
  return { hyper, ely, wallet: null, keeper: c.privateKey ? privateKeyToAccount(c.privateKey).address : null };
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

/** All streaks that may still need work, newest first, bounded. */
export async function loadStreaks(ch: Chain, vault: Address, max = 400): Promise<StreakView[]> {
  const next = (await ch.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "nextStreakId" })) as bigint;
  const out: StreakView[] = [];
  for (let id = next - 1n; id >= 1n && out.length < max; id--) {
    const s = (await ch.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "getStreak", args: [id] })) as Record<string, unknown>;
    const status = Number(s.status);
    if (status === 7 || status === 8) {
      // Paid / Redeemed: done on HyperEVM, but updates may still be unpushed
      if ((s.updateNonce as bigint) <= (s.pushedNonce as bigint)) continue;
    }
    let legExpiry = 0;
    try {
      const m = (await ch.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "currentMarket", args: [id] })) as readonly [number, bigint, number];
      legExpiry = Number(m[1]);
    } catch {
      /* registry entry missing yet */
    }
    let held: StreakView["held"];
    const legEnc = (leg: number) => {
      const v = Number((BigInt(s.legsPacked as bigint) >> BigInt(16 * leg)) & 0xffffn);
      return v & 0xff; // side
    };
    if ((status === 1 || status === 5) && legExpiry > Date.now() / 1000) {
      const legs = (await ch.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "getLegs", args: [id] })) as readonly {
        outcome: number;
        shares8: bigint;
      }[];
      const cur = Number(s.currentLeg);
      const l = legs[cur];
      if (l && l.shares8 > 0n) {
        held = {
          account: String(s.account),
          token: tokenNameOf(encoding(l.outcome, legEnc(cur) as 0 | 1)),
          shares8: l.shares8,
          usdc8: BigInt(s.usdcAfterEntry8 as bigint),
        };
      }
    }
    out.push({
      held,
      id,
      status,
      currentLeg: Number(s.currentLeg),
      nLegs: Number(s.nLegs),
      legSlices: Number(s.legSlices),
      slicesSent: Number(s.slicesSent),
      openTime: Number(s.openTime),
      entryStart: Number(s.entryStart),
      entryEnd: Number(s.entryEnd),
      lastSliceTime: Number(s.lastSliceTime),
      updateNonce: s.updateNonce as bigint,
      pushedNonce: s.pushedNonce as bigint,
      legExpiry,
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
 * Tickets sent by `sender` (the vault, aliased on Elysium by the bridge) in [fromBlock, toBlock], scanned in small spans.
 * A ticket that still has a timeout on Elysium was not redeemed yet; the caller decides when it counts as stuck.
 */
export async function scanTickets(ch: Chain, c: KeeperConfig, vault: Address, fromBlock: bigint, toBlock: bigint): Promise<TicketStatus[]> {
  const out: TicketStatus[] = [];
  for (let a = fromBlock; a <= toBlock; a += c.logSpan) {
    const b = a + c.logSpan - 1n > toBlock ? toBlock : a + c.logSpan - 1n;
    const logs = await ch.hyper.getLogs({ address: SYSTEM.hyperEvm.elyInbox, event: inboxEv, fromBlock: a, toBlock: b });
    for (const l of logs) {
      const r = await ch.hyper.getTransactionReceipt({ hash: l.transactionHash! });
      if (r.to?.toLowerCase() !== vault.toLowerCase() && !r.logs.some((x) => x.address.toLowerCase() === vault.toLowerCase())) continue;
      const m = r.logs
        .filter((x) => x.address.toLowerCase() === SYSTEM.hyperEvm.elyBridge.toLowerCase())
        .map((x) => {
          try {
            return decodeEventLog({ abi: [bridgeEv], data: x.data, topics: x.topics as [Hex, ...Hex[]] });
          } catch {
            return null;
          }
        })
        .find((e) => e && e.args.messageIndex === l.args.messageNum);
      if (!m || m.args.kind !== 9) continue;
      const ticketId = retryableTicketId({
        childChainId: elysium.id,
        messageNumber: l.args.messageNum!,
        sender: m.args.sender,
        baseFeeL1: m.args.baseFeeL1,
        p: parseRetryableData(l.args.data!),
      });
      const created = await ch.ely.getTransaction({ hash: ticketId }).then(
        () => true,
        () => false,
      );
      const timeout = await ticketTimeout(ch, ticketId);
      const createdAt = Number((await ch.hyper.getBlock({ blockNumber: l.blockNumber! })).timestamp);
      out.push({ messageNum: l.args.messageNum!, ticketId, parentTx: l.transactionHash!, created, pending: timeout !== undefined, timeout, createdAt });
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return out;
}

export const ARB_RETRYABLE_ABI = arbRetryableAbi;
