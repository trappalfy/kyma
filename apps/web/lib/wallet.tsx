"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { useConnectWallet, useWallets } from "@privy-io/react-auth";

/**
 * One wallet API for the app, whichever provider runs underneath:
 * - Privy in connect-only mode (no login, no accounts, no embedded wallets) when NEXT_PUBLIC_PRIVY_APP_ID is set;
 * - plain wagmi with the browser wallet otherwise (local preview).
 * Reading the account, chain and sending transactions stays plain wagmi (useAccount, useWriteContract...).
 */
export interface WalletApi {
  ready: boolean;
  connect: () => void;
  disconnect: () => void;
}

const WalletContext = createContext<WalletApi>({ ready: false, connect: () => {}, disconnect: () => {} });
export const useWallet = () => useContext(WalletContext);

export function PrivyWalletBridge({ children }: { children: ReactNode }) {
  const { connectWallet } = useConnectWallet();
  const { ready, wallets } = useWallets();
  const { address } = useAccount();
  const { disconnect } = useDisconnect();
  const api = useMemo<WalletApi>(
    () => ({
      ready,
      connect: () => connectWallet({ walletChainType: "ethereum-only", description: "Kyma works on Elysium and HyperEVM. No account and no email." }),
      disconnect: () => {
        // browser-extension wallets can only be fully disconnected from inside the wallet; this forgets them here
        for (const w of wallets) if (!address || w.address.toLowerCase() === address.toLowerCase()) w.disconnect();
        disconnect();
      },
    }),
    [ready, wallets, address, connectWallet, disconnect],
  );
  return <WalletContext.Provider value={api}>{children}</WalletContext.Provider>;
}

export function InjectedWalletBridge({ children }: { children: ReactNode }) {
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const api = useMemo<WalletApi>(
    () => ({
      ready: true,
      connect: () => {
        const c = connectors[0];
        if (c) connect({ connector: c });
      },
      disconnect: () => disconnect(),
    }),
    [connect, connectors, disconnect],
  );
  return <WalletContext.Provider value={api}>{children}</WalletContext.Provider>;
}
