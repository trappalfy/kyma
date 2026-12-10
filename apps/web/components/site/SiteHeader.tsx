"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowIcon, KymaMark } from "@kyma/ui";
import { ENV } from "@/lib/env";
import { LiveStrip } from "@/components/site/LiveStrip";

type Theme = "cy" | "ink" | "foam";

const MENU_LINKS: { label: string; href: string; external?: boolean }[] = [
  { label: "Today's board", href: "/#board" },
  { label: "How it works", href: "/#how" },
  { label: "Streak math", href: "/#math" },
  { label: "Market", href: "/app/market" },
  { label: "Docs", href: "/docs" },
  { label: "Status", href: "/status" },
  ...(ENV.xUrl ? [{ label: "X", href: ENV.xUrl, external: true }] : []),
  { label: "New here? Start with the guide", href: "/learn" },
];

export function useSectionTheme(offset = 36): Theme {
  const [theme, setTheme] = useState<Theme>("cy");
  useEffect(() => {
    const pick = () => {
      const els = Array.from(document.querySelectorAll<HTMLElement>("[data-theme]"));
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.top <= offset && r.bottom > offset) {
          setTheme((el.dataset.theme as Theme) ?? "cy");
          return;
        }
      }
    };
    pick();
    window.addEventListener("scroll", pick, { passive: true });
    window.addEventListener("resize", pick);
    return () => {
      window.removeEventListener("scroll", pick);
      window.removeEventListener("resize", pick);
    };
  }, [offset]);
  return theme;
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-2.5 ${className}`}>
      <KymaMark className="h-7 w-7" title="" aria-hidden />
      <span className="display text-[30px] leading-none tracking-[0.01em]">Kyma</span>
    </span>
  );
}

export function SiteHeader({ heroGrid = true }: { heroGrid?: boolean }) {
  const theme = useSectionTheme();
  const [open, setOpen] = useState(false);
  // the menu drains away before it unmounts
  const [closing, setClosing] = useState(false);
  const [atTop, setAtTop] = useState(true);
  const menuBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const f = () => setAtTop(window.scrollY < 40);
    f();
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);

  const close = () => {
    if (closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setOpen(false);
      return;
    }
    setClosing(true);
    window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, 420);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      menuBtn.current?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const inverted = theme === "ink";
  const bg = theme === "ink" ? "bg-ink text-cy" : theme === "foam" ? "bg-foam text-ink" : "bg-cy text-ink";
  const showGrid = heroGrid && atTop;
  const ticker = ENV.tokenTicker && ENV.tokenCa;

  return (
    <>
      <header className={`fixed inset-x-0 top-0 z-40 transition-colors duration-200 ${bg} ${inverted ? "on-ink" : ""}`}>
        <div className={`grid h-[72px] grid-cols-[auto_1fr] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]`}>
          <div className="flex items-center px-5 sm:px-8">
            <Link href="/" aria-label="Kyma home" className="-m-2 p-2">
              <Wordmark />
            </Link>
          </div>
          <div
            className={`flex items-center justify-end gap-2 px-4 sm:gap-3 sm:px-6 ${
              showGrid ? "lg:border-l lg:border-b hairline" : `border-b ${inverted ? "hairline-ink" : "hairline-soft"}`
            }`}
          >
            {ticker && (
              <a
                href={ENV.tokenUrl || `${ENV.elysiumExplorer}/token/${ENV.tokenCa}`}
                className="btn btn-secondary hidden h-11 sm:inline-flex"
                target="_blank"
                rel="noreferrer"
              >
                ${ENV.tokenTicker}
              </a>
            )}
            <div className="mr-auto hidden min-w-0 pl-2 min-[1400px]:block">
              <LiveStrip />
            </div>
            <button
              ref={menuBtn}
              type="button"
              className="btn btn-secondary menu-btn h-11 pl-5 pr-[22px] sm:min-w-36"
              aria-expanded={open}
              aria-controls="site-menu"
              onClick={() => setOpen(true)}
            >
              Menu
              <span className="btn-badge" aria-hidden>
                <svg width="14" height="8" viewBox="0 0 14 8" fill="none">
                  <path className="menu-line-a" d="M1 1.5h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  <path className="menu-line-b" d="M1 6.5h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </span>
            </button>
            {ENV.appLive ? (
              <Link href="/app" className="btn btn-primary h-11 sm:min-w-48">
                Launch app
                <ArrowIcon />
              </Link>
            ) : ENV.xUrl ? (
              <a href={ENV.xUrl} target="_blank" rel="noreferrer" className="btn btn-primary h-11 sm:min-w-48">
                Follow on X
                <ArrowIcon />
              </a>
            ) : (
              <Link href="/app" className="btn btn-primary h-11 sm:min-w-48">
                <span className="hidden sm:inline">Try the builder</span>
                <span className="sm:hidden">Try it</span>
                <ArrowIcon />
              </Link>
            )}
          </div>
        </div>
      </header>

      {open && (
        <div
          id="site-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          data-state={closing ? "closing" : "open"}
          className="site-menu on-ink fixed inset-0 z-50 flex flex-col text-cy"
        >
          <div className="flex h-[72px] items-center justify-between border-b hairline-ink px-5 sm:px-8">
            <Wordmark />
            <button type="button" className="btn btn-secondary h-11 pl-5 pr-[22px]" onClick={close} autoFocus>
              Close
              <span className="btn-badge" aria-hidden>
                <svg width="10" height="10" viewBox="0 0 10 10">
                  <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </span>
            </button>
          </div>
          <nav className="flex-1 overflow-y-auto px-5 py-8 sm:px-8">
            <ul className="grid gap-0">
              {MENU_LINKS.map((l, i) => (
                <li key={l.label} className="menu-item border-b hairline-ink" style={{ "--i": i } as React.CSSProperties}>
                  {l.external ? (
                    <a
                      href={l.href}
                      target="_blank"
                      rel="noreferrer"
                      className="menu-link flex items-baseline justify-between py-4"
                      onClick={close}
                    >
                      <span className="display text-[clamp(40px,7vw,88px)]">{l.label}</span>
                      <span className="caption">0{i + 1}</span>
                    </a>
                  ) : (
                    <Link href={l.href} className="menu-link flex items-baseline justify-between py-4" onClick={close}>
                      <span className={`display ${i === MENU_LINKS.length - 1 ? "text-[clamp(26px,3.6vw,44px)]" : "text-[clamp(40px,7vw,88px)]"}`}>
                        {l.label}
                      </span>
                      <span className="caption">{i < MENU_LINKS.length - 1 ? `0${i + 1}` : ""}</span>
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        </div>
      )}
    </>
  );
}
