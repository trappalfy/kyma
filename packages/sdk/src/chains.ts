import { defineChain } from "viem";

/** Mainnet only. There is intentionally no other network in this codebase. */

export const HYPEREVM_CHAIN_ID = 999;
export const ELYSIUM_CHAIN_ID = 99901;

export const hyperEvm = defineChain({
  id: HYPEREVM_CHAIN_ID,
  name: "HyperEVM",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.hyperliquid.xyz/evm"] } },
  blockExplorers: { default: { name: "HyperEVMScan", url: "https://hyperevmscan.io" } },
});

export const elysium = defineChain({
  id: ELYSIUM_CHAIN_ID,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } },
  blockExplorers: { default: { name: "Elysium Explorer", url: "https://elysium.kinetiq.xyz/explorer" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

export function withRpc<T extends typeof hyperEvm | typeof elysium>(chain: T, rpc?: string): T {
  if (!rpc) return chain;
  return { ...chain, rpcUrls: { default: { http: [rpc] } } } as T;
}
