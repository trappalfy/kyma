"use client";

import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { createConfig as createPrivyConfig } from "@privy-io/wagmi";
import { elysium, hyperEvm, rpcUrls, withRpc } from "@kyma/sdk";
import { ENV } from "./env";

/** Mainnet only: Elysium 99901 and HyperEVM 999. There is no network switcher beyond these two. */
export const ELYSIUM = withRpc(elysium, ENV.elysiumRpc);
export const HYPEREVM = withRpc(hyperEvm, ENV.hyperEvmRpc);

const chains = [ELYSIUM, HYPEREVM] as const;
const transports = {
  [ELYSIUM.id]: http(rpcUrls(ENV.elysiumRpc)[0]),
  [HYPEREVM.id]: http(rpcUrls(ENV.hyperEvmRpc)[0]),
};

/**
 * With NEXT_PUBLIC_PRIVY_APP_ID: Privy drives the connectors (browser wallets, WalletConnect QR and mobile).
 * Without it (local preview): browser-extension wallets only. Everything else uses this one config.
 */
export const wagmiConfig = ENV.privyAppId
  ? createPrivyConfig({ chains, transports, ssr: true })
  : createConfig({ chains, connectors: [injected()], transports, ssr: true });
