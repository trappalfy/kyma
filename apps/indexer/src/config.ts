import { kymaAddressesFromEnv } from "@kyma/sdk";

const env = process.env;

export const config = {
  /** Railway (and most hosts) set PORT; locally INDEXER_PORT from .env */
  port: Number(env.PORT || env.INDEXER_PORT || 8787),
  hlInfoUrl: env.HL_INFO_URL ?? "https://api.hyperliquid.xyz/info",
  hlWsUrl: env.HL_WS_URL ?? "wss://api.hyperliquid.xyz/ws",
  hyperEvmRpc: env.HYPEREVM_RPC_URL || "https://rpc.hyperliquid.xyz/evm",
  elysiumRpc: env.ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz",
  databaseUrl: env.DATABASE_URL || "",
  dataDir: env.INDEXER_DATA_DIR ?? new URL("../data/", import.meta.url).pathname,
  historyDays: Number(env.INDEXER_HISTORY_DAYS ?? 40),
  addresses: kymaAddressesFromEnv(env),
  /** first block to scan for Kyma events (set after deploy) */
  hyperEvmFromBlock: BigInt(env.HYPEREVM_FROM_BLOCK ?? "0"),
  elysiumFromBlock: BigInt(env.ELYSIUM_FROM_BLOCK ?? "0"),
  alertWebhook: env.ALERT_WEBHOOK_URL || "",
  /** shared secret for POST /keeper/heartbeat; empty = accept only direct connections from localhost */
  keeperHeartbeatToken: env.KEEPER_HEARTBEAT_TOKEN || "",
  /** alert "keeper down" after this long without a heartbeat (only once contracts are configured) */
  keeperStaleSec: Number(env.KEEPER_STALE_MIN || 5) * 60,
  allowedOrigins: (env.INDEXER_CORS_ORIGINS ?? "http://localhost:3000,https://kyma.fun").split(","),
};
