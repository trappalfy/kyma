"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { useWallet } from "@/lib/wallet";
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
  const { address, isConnected } = useAccount();
  const wallet = useWallet();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  if (!mounted || !wallet.ready) return <span className={`skeleton inline-block h-10 ${full ? "w-full" : "w-36"}`} aria-hidden />;
  if (!isConnected || !address)
    return (
      <button type="button" className={`btn btn-primary h-10 ${full ? "w-full" : ""}`} onClick={wallet.connect} data-tour="connect">
        {APP.connect}
      </button>
    );
  return (
    <div ref={box} className={`relative ${full ? "w-full" : ""}`}>
      <button
        type="button"
        className={`btn btn-secondary h-10 tnum ${full ? "w-full" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {address.slice(0, 6)}...{address.slice(-4)}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-12 z-50 min-w-[220px] border border-ink bg-foam p-1 text-[15px]">
          <button
            type="button"
            role="menuitem"
            className="block w-full px-3 py-2.5 text-left hover:bg-foam-2"
            onClick={() => {
              void navigator.clipboard?.writeText(address);
              setOpen(false);
            }}
          >
            Copy address
          </button>
          <button
            type="button"
            role="menuitem"
            className="block w-full px-3 py-2.5 text-left hover:bg-foam-2"
            onClick={() => {
              wallet.disconnect();
              setOpen(false);
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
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
        <DesktopTabs path={path} />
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
              className={`tab-fill py-2.5 text-center text-[14px] font-medium ${active ? "" : "text-ink/70"}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}

/** Desktop tabs with one underline that glides to the active tab (ease-out, no spring). */
function DesktopTabs({ path }: { path: string }) {
  const navRef = useRef<HTMLElement>(null);
  const [bar, setBar] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => {
      const a = nav.querySelector<HTMLElement>('[aria-current="page"]');
      setBar(a ? { x: a.offsetLeft, w: a.offsetWidth } : null);
    };
    update();
    void document.fonts?.ready.then(update);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [path]);
  return (
    <nav ref={navRef} aria-label="App" className="relative ml-2 hidden h-full items-stretch md:flex" data-tour="tabs">
      {TABS.map((t) => {
        const active = t.href === "/app" ? path === "/app" : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`tab-link flex items-center px-4 text-[15px] font-medium transition-colors duration-200 ${active ? "text-ink" : "text-ink/60 hover:text-ink"}`}
          >
            {t.label}
          </Link>
        );
      })}
      {bar && (
        <span aria-hidden className="tab-bar pointer-events-none absolute bottom-0 left-0 h-[2px] bg-ink" style={{ transform: `translateX(${bar.x}px)`, width: bar.w }} />
      )}
    </nav>
  );
}
