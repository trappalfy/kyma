/**
 * Kyma on Railway: one project, three services from the GitHub repo trappalfy/kyma (main), each built from its own
 * Dockerfile with the repo root as the build context. Guide: docs/deploy-railway.md.
 *
 *   railway config plan      # preview, changes nothing
 *   railway config apply     # only after the owner's yes: creates services and the volume, which costs money
 *
 * Domains. Railway config cannot register custom domains, so kyma.fun and www.kyma.fun (web, port 3000) and
 * api.kyma.fun (indexer, port 8787) are added once with `railway domain` (see docs/deploy-railway.md) and then
 * live outside this file.
 *
 * Variables. This file owns every service variable except the ones in `variables.ignore`: those are secrets or
 * owner-only values set in the Railway dashboard (sealed), so they never land in git and an apply never resets them.
 * Everything below is public: contract addresses, URLs, flags.
 */
import { defineRailway, github, preserve, project, service, volume } from "railway/iac";

const REPO = "trappalfy/kyma";
const BRANCH = "main";

/** Public values that change at milestones. Edit here, commit, then `railway config apply`. */
const PUBLIC = {
  siteUrl: "https://kyma.fun",
  apiDomain: "api.kyma.fun",
  xUrl: "https://x.com/kymafun",
  /** launch switch (brief phase 8). "true" only after the first two owner streaks went through end to end */
  appLive: "false",
  /** Privy dashboard App ID (public, client-side). Empty = injected wallets only */
  privyAppId: "cmxhmw1pr001j0gl2rbon35el",
  /** project token button, when the owner sends ticker + contract address */
  tokenTicker: "",
  tokenCa: "",
  tokenUrl: "",
  /** mainnet deploy of 2026-12-10 (runbook §4) */
  vault: "0xA1e2a5165F627f3297ddC10e38BB7A2AB7ed0e9B",
  registry: "0x0141B114587078Dd958D9294403E788F80f2663C",
  streaks: "0x0141B114587078Dd958D9294403E788F80f2663C",
  market: "0xA1e2a5165F627f3297ddC10e38BB7A2AB7ed0e9B",
  hyperEvmFromBlock: "53536281",
  elysiumFromBlock: "21735324",
};

/** Drop empty values: an empty build arg would override the code defaults with "". */
const set = (vars: Record<string, string>) => Object.fromEntries(Object.entries(vars).filter(([, v]) => v !== ""));

const contracts = set({
  NEXT_PUBLIC_VAULT_ADDRESS: PUBLIC.vault,
  NEXT_PUBLIC_REGISTRY_ADDRESS: PUBLIC.registry,
  NEXT_PUBLIC_STREAKS_ADDRESS: PUBLIC.streaks,
  NEXT_PUBLIC_MARKET_ADDRESS: PUBLIC.market,
});

const MB = 1024 * 1024;
const lockfile = ["pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", "tsconfig.base.json"];

export default defineRailway(() => {
  // region and size as Railway created them; leaving them out makes every plan try to reset them
  const indexerData = volume("indexer-data", { region: "sfo", sizeMB: 5000 });

  const indexer = service("indexer", {
    source: github(REPO, { branch: BRANCH }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/indexer/Dockerfile",
      watchPatterns: ["apps/indexer/**", "packages/core/**", "packages/sdk/**", ...lockfile],
    },
    deploy: {
      numReplicas: 1,
      healthcheckPath: "/status",
      healthcheckTimeout: 120,
      restartPolicyType: "ALWAYS",
      limitOverride: { containers: { memoryBytes: 512 * MB } },
    },
    volumeMounts: { "/data": indexerData },
    env: {
      PORT: "8787",
      INDEXER_DATA_DIR: "/data",
      // Railway mounts volumes as root; the image runs as `node` (docs.railway.com/volumes#permissions)
      RAILWAY_RUN_UID: "0",
      NODE_OPTIONS: "--max-old-space-size=384",
      INDEXER_CORS_ORIGINS: `${PUBLIC.siteUrl},https://www.kyma.fun`,
      // generated once on the first apply with { generator: "${{secret(48)}}" }; kept as is from then on
      KEEPER_HEARTBEAT_TOKEN: preserve(),
      ...contracts,
      ...set({ HYPEREVM_FROM_BLOCK: PUBLIC.hyperEvmFromBlock, ELYSIUM_FROM_BLOCK: PUBLIC.elysiumFromBlock }),
    },
  });

  const keeper = service("keeper", {
    source: github(REPO, { branch: BRANCH }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/keeper/Dockerfile",
      watchPatterns: ["apps/keeper/**", "packages/core/**", "packages/sdk/**", ...lockfile],
    },
    deploy: {
      // never two keepers on one shard: no overlap between the old and the new deployment
      numReplicas: 1,
      overlapSeconds: 0,
      restartPolicyType: "ALWAYS",
      limitOverride: { containers: { memoryBytes: 384 * MB } },
    },
    env: {
      NODE_OPTIONS: "--max-old-space-size=256",
      KEEPER_SHARD: "0/1",
      INDEXER_URL: "http://${{indexer.RAILWAY_PRIVATE_DOMAIN}}:${{indexer.PORT}}",
      KEEPER_HEARTBEAT_TOKEN: indexer.env.KEEPER_HEARTBEAT_TOKEN,
      ...contracts,
    },
  });

  const web = service("web", {
    source: github(REPO, { branch: BRANCH }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/web/Dockerfile",
      watchPatterns: ["apps/web/**", "packages/**", ...lockfile],
    },
    deploy: {
      healthcheckPath: "/",
      healthcheckTimeout: 120,
      restartPolicyType: "ALWAYS",
      limitOverride: { containers: { memoryBytes: 512 * MB } },
    },
    env: {
      PORT: "3000",
      HOSTNAME: "0.0.0.0",
      NODE_OPTIONS: "--max-old-space-size=384",
      NEXT_PUBLIC_SITE_URL: PUBLIC.siteUrl,
      NEXT_PUBLIC_APP_LIVE: PUBLIC.appLive,
      NEXT_PUBLIC_API_URL: `https://${PUBLIC.apiDomain}`,
      NEXT_PUBLIC_WS_URL: `wss://${PUBLIC.apiDomain}/stream`,
      NEXT_PUBLIC_X_URL: PUBLIC.xUrl,
      ...set({
        NEXT_PUBLIC_PRIVY_APP_ID: PUBLIC.privyAppId,
        NEXT_PUBLIC_TOKEN_TICKER: PUBLIC.tokenTicker,
        NEXT_PUBLIC_TOKEN_CA: PUBLIC.tokenCa,
        NEXT_PUBLIC_TOKEN_URL: PUBLIC.tokenUrl,
      }),
      ...contracts,
    },
  });

  return project("kyma", {
    variables: {
      ignore: [
        // secrets, set by the owner in the dashboard as sealed variables
        "keeper/KEEPER_PRIVATE_KEY",
        "HYPEREVM_RPC_URL",
        "ELYSIUM_RPC_URL",
        "ALERT_WEBHOOK_URL",
        // owner switch: dry (default in the image) until the owner sets live in the dashboard
        "keeper/KEEPER_MODE",
        // optional server overrides of the region check (apps/web/lib/geo.ts)
        "web/GEO_BLOCK",
        "web/GEO_BLOCKED_COUNTRIES",
        // pre-launch gate key (apps/web/lib/access.ts); remove the variable in the dashboard to open the site
        "web/SITE_ACCESS_KEY",
      ],
    },
    resources: [web, indexer, keeper, indexerData],
  });
});
