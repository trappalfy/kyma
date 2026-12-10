import { defineChain, fallback, http, type HttpTransportConfig, type Transport } from "viem";

/** Mainnet only. There is intentionally no other network in this codebase. */

export const HYPEREVM_CHAIN_ID = 999;
export const ELYSIUM_CHAIN_ID = 99901;

export const hyperEvm = defineChain({
  id: HYPEREVM_CHAIN_ID,
  name: "HyperEVM",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.hyperliquid.xyz/evm"] } },
  blockExplorers: { default: { name: "HyperEVMScan", url: "https://hyperevmscan.io" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

export const elysium = defineChain({
  id: ELYSIUM_CHAIN_ID,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } },
  blockExplorers: { default: { name: "Elysium Explorer", url: "https://elysium.kinetiq.xyz/explorer" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

/** An RPC setting may list several URLs, comma separated (for example a free-tier key first, the public RPC second). */
export function rpcUrls(setting?: string): string[] {
  return (setting ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
}

export function withRpc<T extends typeof hyperEvm | typeof elysium>(chain: T, rpc?: string): T {
  const urls = rpcUrls(rpc);
  if (!urls.length) return chain;
  return { ...chain, rpcUrls: { default: { http: urls } } } as T;
}

/** The first URL serves every request; the next ones take over when it errors or rate-limits. */
export function rpcTransport(setting: string | undefined, chain: typeof hyperEvm | typeof elysium, opts?: HttpTransportConfig): Transport {
  const urls = rpcUrls(setting);
  if (!urls.length) urls.push(chain.rpcUrls.default.http[0]);
  return urls.length === 1 ? http(urls[0], opts) : fallback(urls.map((u) => http(u, opts)));
}
