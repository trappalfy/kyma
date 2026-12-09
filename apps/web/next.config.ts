import type { NextConfig } from "next";
import createMDX from "@next/mdx";

const env = process.env;
const origin = (u?: string) => {
  try {
    return u ? new URL(u).origin : "";
  } catch {
    return "";
  }
};
const wsOrigin = (u?: string) => (u ? u.replace(/^http/, "ws").replace(/(wss?:\/\/[^/]+).*/, "$1") : "");

// brief §6: connect-src = own API + WS, HyperEVM and Elysium RPC, api.hyperliquid.xyz, api.relay.link, WalletConnect when used.
const connect = [
  "'self'",
  origin(env.NEXT_PUBLIC_API_URL),
  wsOrigin(env.NEXT_PUBLIC_WS_URL),
  origin(env.NEXT_PUBLIC_HYPEREVM_RPC_URL ?? "https://rpc.hyperliquid.xyz/evm"),
  origin(env.NEXT_PUBLIC_ELYSIUM_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz"),
  "https://api.hyperliquid.xyz",
  "wss://api.hyperliquid.xyz",
  origin(env.NEXT_PUBLIC_RELAY_API ?? "https://api.relay.link"),
  ...(env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
    ? ["https://*.walletconnect.com", "wss://*.walletconnect.com", "https://*.walletconnect.org", "wss://*.walletconnect.org", "https://*.reown.com", "wss://*.reown.com"]
    : []),
].filter(Boolean);

const dev = process.env.NODE_ENV !== "production";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${connect.join(" ")}${dev ? " ws://localhost:* http://localhost:*" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const config: NextConfig = {
  reactStrictMode: true,
  pageExtensions: ["ts", "tsx", "md", "mdx"],
  transpilePackages: ["@kyma/core", "@kyma/sdk", "@kyma/ui"],
  poweredByHeader: false,
  // @wagmi/connectors lazily imports '@base-org/account' (Base Account wallet, not offered here); its tree pulls packages that are not installed.
  turbopack: {
    resolveAlias: { "@base-org/account": "./lib/stubs/base-account.js" },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

// Turbopack needs serializable plugin names (strings), not functions.
const withMDX = createMDX({
  options: { remarkPlugins: [["remark-gfm", {}]], rehypePlugins: [["rehype-slug", {}]] } as never,
});

export default withMDX(config);
