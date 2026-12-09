import { kymaAddressesFromEnv } from "@kyma/sdk";

/** Public env, read at build time. Mainnet only. */
export const ENV = {
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? "https://kyma.fun",
  appLive: process.env.NEXT_PUBLIC_APP_LIVE === "true",
  xUrl: process.env.NEXT_PUBLIC_X_URL ?? "",
  tokenTicker: process.env.NEXT_PUBLIC_TOKEN_TICKER ?? "",
  tokenCa: process.env.NEXT_PUBLIC_TOKEN_CA ?? "",
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787").replace(/\/$/, ""),
  wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8787/stream",
  wcProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "",
  relayApi: process.env.NEXT_PUBLIC_RELAY_API ?? "https://api.relay.link",
  hlInfoUrl: process.env.NEXT_PUBLIC_HL_INFO_URL ?? "https://api.hyperliquid.xyz/info",
  hyperEvmRpc: process.env.NEXT_PUBLIC_HYPEREVM_RPC_URL ?? "https://rpc.hyperliquid.xyz/evm",
  elysiumRpc: process.env.NEXT_PUBLIC_ELYSIUM_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz",
  elysiumExplorer: process.env.NEXT_PUBLIC_ELYSIUM_EXPLORER_URL ?? "https://elysium.kinetiq.xyz/explorer",
  hlExplorer: process.env.NEXT_PUBLIC_HL_EXPLORER_URL || "https://app.hyperliquid.xyz/explorer",
  addresses: kymaAddressesFromEnv({
    NEXT_PUBLIC_VAULT_ADDRESS: process.env.NEXT_PUBLIC_VAULT_ADDRESS,
    NEXT_PUBLIC_REGISTRY_ADDRESS: process.env.NEXT_PUBLIC_REGISTRY_ADDRESS,
    NEXT_PUBLIC_STREAKS_ADDRESS: process.env.NEXT_PUBLIC_STREAKS_ADDRESS,
    NEXT_PUBLIC_MARKET_ADDRESS: process.env.NEXT_PUBLIC_MARKET_ADDRESS,
  }),
};

/** Contracts exist only after the owner-approved mainnet deploy. Until then the app runs in preview (simulation). */
export const CONTRACTS_LIVE = !!(ENV.addresses.vault && ENV.addresses.streaks);
