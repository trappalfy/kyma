import type { NextConfig } from "next";
import path from "node:path";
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

// Privy (wallet connection, connect-only) and the WalletConnect relay it uses: docs.privy.io/security/implementation-guide/content-security-policy
const privy = env.NEXT_PUBLIC_PRIVY_APP_ID
  ? {
      connect: [
        "https://auth.privy.io",
        "https://*.rpc.privy.systems",
        "wss://relay.walletconnect.com",
        "wss://relay.walletconnect.org",
        "wss://www.walletlink.org",
        "https://explorer-api.walletconnect.com",
        "https://*.walletconnect.com",
        "https://*.walletconnect.org",
        "https://*.reown.com",
        "wss://*.reown.com",
      ],
      frame: ["https://auth.privy.io", "https://verify.walletconnect.com", "https://verify.walletconnect.org", "https://challenges.cloudflare.com"],
      script: ["https://challenges.cloudflare.com"],
    }
  : { connect: [], frame: [], script: [] };

// brief §6: connect-src = own API + WS, HyperEVM and Elysium RPC, api.hyperliquid.xyz, api.relay.link, wallet connection.
const connect = [
  "'self'",
  origin(env.NEXT_PUBLIC_API_URL),
  wsOrigin(env.NEXT_PUBLIC_WS_URL),
  origin(env.NEXT_PUBLIC_HYPEREVM_RPC_URL ?? "https://rpc.hyperliquid.xyz/evm"),
  origin(env.NEXT_PUBLIC_ELYSIUM_RPC_URL ?? "https://rpc.elysium.kinetiq.xyz"),
  "https://api.hyperliquid.xyz",
  "wss://api.hyperliquid.xyz",
  origin(env.NEXT_PUBLIC_RELAY_API ?? "https://api.relay.link"),
  ...privy.connect,
].filter(Boolean);

const dev = process.env.NODE_ENV !== "production";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}${privy.script.map((x) => ` ${x}`).join("")}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src ${connect.join(" ")}${dev ? " ws://localhost:* http://localhost:*" : ""}`,
  ...(privy.frame.length ? [`frame-src ${privy.frame.join(" ")}`, `child-src ${privy.frame.join(" ")}`] : []),
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const config: NextConfig = {
  reactStrictMode: true,
  // a separate output folder for check builds, so they never share .next with a running dev server
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // Docker/Railway image: a self-contained server (apps/web/Dockerfile sets NEXT_STANDALONE=1). Local `next start` is unchanged.
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" as const, outputFileTracingRoot: path.join(process.cwd(), "../..") } : {}),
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
