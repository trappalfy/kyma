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
  tickMs: number;
  plansDir: string;
  alertWebhook: string;
  /** strategy parameters, mirrored from the vault when it is deployed */
  slipBps: bigint;
  rollSlices: number;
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
}

const env = process.env;
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
const px8 = (v: string | undefined, d: bigint) => (v ? BigInt(Math.round(Number(v) * 1e8)) : d);

export function loadConfig(): KeeperConfig {
  const mode = (env.KEEPER_MODE ?? "dry") === "live" ? "live" : "dry";
  const key = env.KEEPER_PRIVATE_KEY?.trim();
  const maxStake = num(env.MAX_STAKE_USDC, 50);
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
    plansDir: new URL("../plans/", import.meta.url).pathname,
    alertWebhook: env.ALERT_WEBHOOK_URL ?? "",
    slipBps: BigInt(num(env.SLIP_BPS, Number(DEFAULT_PARAMS.slipBps))),
    rollSlices: num(env.ROLL_SLICES, DEFAULT_PARAMS.rollSlices),
    rollWindowSec: num(env.ROLL_WINDOW_MIN, DEFAULT_PARAMS.rollWindowMin) * 60,
    minFillBps: env.MIN_FILL ? BigInt(Math.round(Number(env.MIN_FILL) * 10_000)) : DEFAULT_PARAMS.minFillBps,
    minLegPx8: px8(env.MIN_LEG_PRICE, DEFAULT_PARAMS.minLegPx8),
    maxLegPx8: px8(env.MAX_LEG_PRICE, DEFAULT_PARAMS.maxLegPx8),
    registryWindowSec: num(env.REGISTRY_WINDOW_MIN, 60) * 60,
    probeCapitals: [20, maxStake, 200, 1000, 5000].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b),
    logSpan: BigInt(num(env.KEEPER_LOG_SPAN, 500)),
    retryStuckSec: num(env.RETRY_STUCK_MIN, 10) * 60,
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
    rollWindowMin: c.rollWindowSec / 60,
    minFillBps: Number(c.minFillBps),
    legPx: `${Number(c.minLegPx8) / 1e8}..${Number(c.maxLegPx8) / 1e8}`,
  };
}
