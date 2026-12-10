"use client";

import { PrivyProvider } from "@privy-io/react-auth";
import { WagmiProvider as PrivyWagmiProvider } from "@privy-io/wagmi";
import { WagmiProvider } from "wagmi";
import type { ReactNode } from "react";
import { ENV } from "@/lib/env";
import { ELYSIUM, HYPEREVM, wagmiConfig } from "@/lib/wagmi";
import { InjectedWalletBridge, PrivyWalletBridge } from "@/lib/wallet";

/**
 * Privy in connect-only mode: users connect an existing wallet (browser extension, or a mobile wallet through
 * WalletConnect). No Privy login, no accounts, no emails, no embedded wallets, so no user data is stored with Privy.
 * The query client comes from the root layout (QueryProvider), which wraps this provider.
 */
export function Web3Provider({ children }: { children: ReactNode }) {
  if (!ENV.privyAppId) {
    return (
      <WagmiProvider config={wagmiConfig}>
        <InjectedWalletBridge>{children}</InjectedWalletBridge>
      </WagmiProvider>
    );
  }
  return (
    <PrivyProvider
      appId={ENV.privyAppId}
      config={{
        appearance: {
          theme: "light",
          accentColor: "#0A0A0B",
          logo: `${ENV.siteUrl}/brand/kyma-mark.svg`,
          landingHeader: "Connect a wallet",
          showWalletLoginFirst: true,
          walletChainType: "ethereum-only",
          walletList: ["detected_ethereum_wallets", "metamask", "rainbow", "okx_wallet", "wallet_connect"],
        },
        loginMethods: ["wallet"],
        embeddedWallets: { ethereum: { createOnLogin: "off" } },
        defaultChain: ELYSIUM,
        supportedChains: [ELYSIUM, HYPEREVM],
        legal: { termsAndConditionsUrl: "/terms", privacyPolicyUrl: "/privacy" },
        ...(ENV.wcProjectId ? { walletConnectCloudProjectId: ENV.wcProjectId } : {}),
      }}
    >
      <PrivyWagmiProvider config={wagmiConfig}>
        <PrivyWalletBridge>{children}</PrivyWalletBridge>
      </PrivyWagmiProvider>
    </PrivyProvider>
  );
}
