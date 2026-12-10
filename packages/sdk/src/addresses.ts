import type { Address } from "viem";

/** System and bridge addresses verified by mainnet reads on 2026-12-09 (docs/phase0-report.md). */
export const SYSTEM = {
  hyperEvm: {
    coreWriter: "0x3333333333333333333333333333333333333333",
    usdc: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
    coreDepositWallet: "0x6b9e773128f453f5c2c60935ee2de2cbc5390a24",
    usdcSystemAddress: "0x2000000000000000000000000000000000000000",
    precompileSpotBalance: "0x0000000000000000000000000000000000000801",
    precompileBbo: "0x000000000000000000000000000000000000080e",
    precompileL1Block: "0x0000000000000000000000000000000000000809",
    elyRollup: "0x508C173dFe5F737B3493195Bf785d71fA76fD217",
    elyBridge: "0x503D572157113fAaaD4DbeD2647Bb10b949216B6",
    elyInbox: "0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff",
    elyOutbox: "0xeC6B106DfA14428FE5Eec2a4065a7be599f02728",
    elyGatewayRouter: "0x5D24f760DD7664b4214bDD4B04a3f62B9edd68c0",
    elyErc20Gateway: "0xd97B30dE0bA0C2eAeE942afce77530e06c5F122c",
    /** canonical Multicall3, bytecode checked on HyperEVM 2026-12-10; the keeper batches vault calls through it */
    multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
  },
  elysium: {
    usdc: "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65",
    whype: "0xbA876237B0F021A6c6D852d6c26E107997cC5E81",
    gatewayRouter: "0x61EbbC3A29f1970aF2Ce862bA9c5364832E14d17",
    erc20Gateway: "0x5DC84e4Cb0F9082246E92a5585C5395592B1aF1f",
    arbRetryableTx: "0x000000000000000000000000000000000000006E",
    multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
  },
} as const satisfies Record<string, Record<string, Address>>;

export interface KymaAddresses {
  vault?: Address;
  registry?: Address;
  streaks?: Address;
  market?: Address;
}

const isAddr = (v: string | undefined): v is Address => !!v && /^0x[0-9a-fA-F]{40}$/.test(v);

export function kymaAddressesFromEnv(env: Record<string, string | undefined>): KymaAddresses {
  const pick = (...keys: string[]) => keys.map((k) => env[k]).find(isAddr);
  return {
    vault: pick("NEXT_PUBLIC_VAULT_ADDRESS", "VAULT_ADDRESS"),
    registry: pick("NEXT_PUBLIC_REGISTRY_ADDRESS", "REGISTRY_ADDRESS"),
    streaks: pick("NEXT_PUBLIC_STREAKS_ADDRESS", "STREAKS_ADDRESS"),
    market: pick("NEXT_PUBLIC_MARKET_ADDRESS", "MARKET_ADDRESS"),
  };
}

export function hlExplorerAddress(base: string, addr: string): string {
  return `${base.replace(/\/$/, "")}/address/${addr}`;
}

export function elysiumExplorerToken(base: string, contract: string, tokenId: string | number | bigint): string {
  return `${base.replace(/\/$/, "")}/token/${contract}/instance/${tokenId}`;
}

export function elysiumExplorerAddress(base: string, addr: string): string {
  return `${base.replace(/\/$/, "")}/address/${addr}`;
}
