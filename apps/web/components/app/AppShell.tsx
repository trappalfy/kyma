"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Web3Provider } from "@/components/providers/Web3Provider";
import { TourProvider } from "@/components/onboarding/TourProvider";
import { AppHeader } from "./AppHeader";
import { CONTRACTS_LIVE } from "@/lib/env";
import { APP } from "@/lib/copy";
import { fmtCountdown, useBoard, useNow } from "@/lib/api";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <Web3Provider>
      <TourProvider>
        <div className="flex min-h-svh flex-col bg-foam text-ink">
          <AppHeader />
          {!CONTRACTS_LIVE && <PreviewBanner />}
          <RollBanner />
          <main id="main" className="flex-1">
            {children}
          </main>
        </div>
      </TourProvider>
    </Web3Provider>
  );
}

function PreviewBanner() {
  return (
    <div className="border-b border-[var(--line-soft)] bg-white px-4 py-2.5 text-[14px] leading-snug sm:px-6" role="note">
      <strong className="font-semibold">Preview.</strong> Kyma&apos;s contracts are not on mainnet yet. Prices and markets are live; Open streak runs a
      simulation and no money moves.{" "}
      <Link href="/learn" className="text-sea underline underline-offset-4">
        New to this? Start here
      </Link>
    </div>
  );
}

function RollBanner() {
  const { data } = useBoard();
  const now = useNow();
  if (!data?.roll.inWindow || data.roll.endsAt <= now) return null;
  return (
    <div className="border-b border-ink bg-ink px-4 py-2.5 text-[14px] text-cy sm:px-6" role="status" aria-live="polite">
      <span className="tnum">{APP.rolling(fmtCountdown(data.roll.endsAt - now))}</span>
    </div>
  );
}
