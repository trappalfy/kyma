"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount, useSwitchChain } from "wagmi";
import { Wordmark } from "@/components/site/SiteHeader";
import { APP } from "@/lib/copy";
import { ELYSIUM, HYPEREVM } from "@/lib/wagmi";
import { useTour } from "@/components/onboarding/TourProvider";

const TABS = [
  { label: APP.tabs[0], href: "/app", tour: "tab-build" },
  { label: APP.tabs[1], href: "/app/streaks", tour: "tab-streaks" },
  { label: APP.tabs[2], href: "/app/market", tour: "tab-market" },
  { label: APP.tabs[3], href: "/app/feed", tour: "tab-feed" },
];

export function NetworkChip() {
  const { chainId, isConnected } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  if (!isConnected) return null;
  const known = chainId === ELYSIUM.id ? "Elysium" : chainId === HYPEREVM.id ? "HyperEVM" : null;
  if (known)
    return (
      <span className="chip h-10 border-ink/40" title={`Connected to ${known} mainnet`}>
        <span className="h-1.5 w-1.5 bg-ink" aria-hidden />
        {known}
      </span>
    );
  return (
    <button type="button" className="chip h-10 border-miss text-ink" disabled={isPending} onClick={() => switchChain({ chainId: ELYSIUM.id })}>
      {APP.switchElysium}
    </button>
  );
}

export function WalletButton({ full = false }: { full?: boolean }) {
  return (
    <ConnectButton.Custom>
      {({ account, chain, openAccountModal, openConnectModal, mounted }) => {
        const ready = mounted;
        if (!ready) return <span className="skeleton inline-block h-10 w-36" aria-hidden />;
        if (!account || !chain)
          return (
            <button type="button" className={`btn btn-primary h-10 ${full ? "w-full" : ""}`} onClick={openConnectModal} data-tour="connect">
              {APP.connect}
            </button>
          );
        return (
          <button type="button" className={`btn btn-secondary h-10 tnum ${full ? "w-full" : ""}`} onClick={openAccountModal}>
            {account.displayName}
          </button>
        );
      }}
    </ConnectButton.Custom>
  );
}

export function AppHeader() {
  const path = usePathname();
  const tour = useTour();
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--line-soft)] bg-foam/95 backdrop-blur-[2px]">
      <div className="flex h-16 items-center gap-4 px-4 sm:px-6">
        <Link href="/" aria-label="Kyma home" className="shrink-0">
          <Wordmark />
        </Link>
        <nav aria-label="App" className="ml-2 hidden h-full items-stretch md:flex" data-tour="tabs">
          {TABS.map((t) => {
            const active = t.href === "/app" ? path === "/app" : path.startsWith(t.href);
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center border-b-2 px-4 text-[15px] font-medium ${active ? "border-ink" : "border-transparent text-ink/60 hover:text-ink"}`}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="chip h-10 hover:bg-foam-2" onClick={() => tour.start()} aria-label="Open the guided tour">
            Guide
          </button>
          <span className="hidden sm:inline-flex">
            <NetworkChip />
          </span>
          <WalletButton />
        </div>
      </div>
      <nav aria-label="App" className="grid grid-cols-4 border-t border-[var(--line-soft)] md:hidden" data-tour="tabs">
        {TABS.map((t) => {
          const active = t.href === "/app" ? path === "/app" : path.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`py-2.5 text-center text-[14px] font-medium ${active ? "bg-ink text-cy" : "text-ink/70"}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
