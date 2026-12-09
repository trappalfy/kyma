"use client";

import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet, metaMaskWallet, rabbyWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { createConfig, http } from "wagmi";
import { elysium, hyperEvm, withRpc } from "@kyma/sdk";
import { ENV } from "./env";

/** Mainnet only: Elysium 99901 and HyperEVM 999. There is no network switcher beyond these two. */
export const ELYSIUM = withRpc(elysium, ENV.elysiumRpc);
export const HYPEREVM = withRpc(hyperEvm, ENV.hyperEvmRpc);

const wallets = ENV.wcProjectId ? [injectedWallet, rabbyWallet, metaMaskWallet, walletConnectWallet] : [injectedWallet, rabbyWallet];

const connectors = connectorsForWallets([{ groupName: "Wallets", wallets }], {
  appName: "Kyma",
  projectId: ENV.wcProjectId || "kyma-injected-only",
});

export const wagmiConfig = createConfig({
  chains: [ELYSIUM, HYPEREVM],
  connectors,
  transports: {
    [ELYSIUM.id]: http(ENV.elysiumRpc),
    [HYPEREVM.id]: http(ENV.hyperEvmRpc),
  },
  ssr: true,
});
