"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, lightTheme } from "@rainbow-me/rainbowkit";
import { WagmiProvider } from "wagmi";
import type { ReactNode } from "react";
import { wagmiConfig, ELYSIUM } from "@/lib/wagmi";

const theme = lightTheme({
  accentColor: "#0A0A0B",
  accentColorForeground: "#06EEF0",
  borderRadius: "none",
  fontStack: "system",
  overlayBlur: "none",
});
theme.fonts.body = "var(--font-sans)";
theme.colors.modalBackground = "#F1FFFE";
theme.colors.modalBorder = "#0A0A0B";
theme.shadows.dialog = "none";

export function Web3Provider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <RainbowKitProvider theme={theme} initialChain={ELYSIUM} modalSize="compact" showRecentTransactions={false}>
        {children}
      </RainbowKitProvider>
    </WagmiProvider>
  );
}
