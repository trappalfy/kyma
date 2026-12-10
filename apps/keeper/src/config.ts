import { kymaAddressesFromEnv, type KymaAddresses } from "@kyma/sdk";
import { DEFAULT_PARAMS } from "@kyma/core";

export type KeeperMode = "dry" | "live";

export interface KeeperConfig {
  mode: KeeperMode;
  hyperEvmRpc: string;
  elysiumRpc: string;
  hlInfoUrl: string;
  indexerUrl: string;
  heartbeatToken: string;
  addresses: KymaAddresses;
  privateKey: `0x${string}` | null;
  /** tick while something is due (06:00 roll, an open entry window, a leg about to expire, open tickets) */
  tickMs: number;
  /** tick when nothing is due: fewer RPC calls (free-tier RPC budgets) and less log noise */
  idleTickMs: number;
  plansDir: string;
  /** newest plan files kept on disk; 0 = write none */
  plansKeep: number;
  alertWebhook: string;
  /** strategy parameters, mirrored from the vault when it is deployed */
  slipBps: bigint;
  rollSlices: number;
  /** each slice at least this much: HyperCore rejects orders under 10 USDC (vault param minSliceValue6) */
  minSliceValue6: bigint;
  rollWindowSec: number;
  minFillBps: bigint;
  minLegPx8: bigint;
  maxLegPx8: bigint;
  registryWindowSec: number;
  /** what-if capitals for the dry book check, USDC */
  probeCapitals: number[];
  /** getLogs block span per request (the public HyperEVM RPC rate-limits wide scans) */
  logSpan: bigint;
  /** a retryable still open on Elysium after this long is stuck: alert and plan ArbRetryableTx.redeem (brief §5.3) */
  retryStuckSec: number;
  /** KEEPER_SHARD="k/n": this keeper serves streaks with id % n == k; shard 0 also writes the registry and watches retryables */
  shard: { k: number; n: number };
}

const env = process.env;
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
const px8 = (v: string | undefined, d: bigint) => (v ? BigInt(Math.round(Number(v) * 1e8)) : d);

export function loadConfig(): KeeperConfig {
  const mode = (env.KEEPER_MODE ?? "dry") === "live" ? "live" : "dry";
  const key = env.KEEPER_PRIVATE_KEY?.trim();
  const [sk, sn] = (env.KEEPER_SHARD ?? "0/1").split("/").map((v) => Math.max(0, Math.floor(Number(v) || 0)));
  const shard = { k: sk ?? 0, n: Math.max(1, sn ?? 1) };
  if (shard.k >= shard.n) throw new Error(`KEEPER_SHARD ${env.KEEPER_SHARD}: k must be below n`);
  return {
    mode,
    hyperEvmRpc: env.HYPEREVM_RPC_URL || "https://rpc.hyperliquid.xyz/evm",
    elysiumRpc: env.ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz",
    hlInfoUrl: env.HL_INFO_URL || "https://api.hyperliquid.xyz/info",
    indexerUrl: (env.INDEXER_URL || `http://localhost:${env.INDEXER_PORT || 8787}`).replace(/\/$/, ""),
    heartbeatToken: env.KEEPER_HEARTBEAT_TOKEN ?? "",
    addresses: kymaAddressesFromEnv(env),
    privateKey: key && /^0x[0-9a-fA-F]{64}$/.test(key) ? (key as `0x${string}`) : null,
    tickMs: num(env.KEEPER_TICK_MS, 15_000),
    idleTickMs: num(env.KEEPER_IDLE_TICK_MS, 60_000),
    plansDir: env.KEEPER_PLANS_DIR || new URL("../plans/", import.meta.url).pathname,
    plansKeep: num(env.KEEPER_PLANS_KEEP, 500),
    alertWebhook: env.ALERT_WEBHOOK_URL ?? "",
    slipBps: BigInt(num(env.SLIP_BPS, Number(DEFAULT_PARAMS.slipBps))),
    rollSlices: num(env.ROLL_SLICES, DEFAULT_PARAMS.rollSlices),
    minSliceValue6: BigInt(Math.round(num(env.MIN_SLICE_VALUE_USDC, 12) * 1e6)),
    rollWindowSec: num(env.ROLL_WINDOW_MIN, DEFAULT_PARAMS.rollWindowMin) * 60,
    minFillBps: env.MIN_FILL ? BigInt(Math.round(Number(env.MIN_FILL) * 10_000)) : DEFAULT_PARAMS.minFillBps,
    minLegPx8: px8(env.MIN_LEG_PRICE, DEFAULT_PARAMS.minLegPx8),
    maxLegPx8: px8(env.MAX_LEG_PRICE, DEFAULT_PARAMS.maxLegPx8),
    registryWindowSec: num(env.REGISTRY_WINDOW_MIN, 60) * 60,
    probeCapitals: [20, 50, 250, 1000, 5000],
    logSpan: BigInt(num(env.KEEPER_LOG_SPAN, 500)),
    retryStuckSec: num(env.RETRY_STUCK_MIN, 10) * 60,
    shard,
  };
}

/** Never print secrets. */
export function describe(c: KeeperConfig) {
  return {
    mode: c.mode,
    signer: c.privateKey ? "set (hidden)" : "none",
    vault: c.addresses.vault ?? "not deployed",
    registry: c.addresses.registry ?? "not deployed",
    streaks: c.addresses.streaks ?? "not deployed",
    slipBps: Number(c.slipBps),
    rollSlices: c.rollSlices,
    minSliceUsdc: Number(c.minSliceValue6) / 1e6,
    tickSec: `${c.tickMs / 1000} busy / ${c.idleTickMs / 1000} idle`,
    rollWindowMin: c.rollWindowSec / 60,
    minFillBps: Number(c.minFillBps),
    legPx: `${Number(c.minLegPx8) / 1e8}..${Number(c.maxLegPx8) / 1e8}`,
    shard: `${c.shard.k}/${c.shard.n}`,
  };
}
