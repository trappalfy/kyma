"use client";

/**
 * Guided tour for people new to trading (owner request, 2026-12-09). Spotlights one part of the screen at a time
 * and explains it in plain words. Opens on the first visit to /app, and any time from the Guide button.
 * Keyboard: Esc closes, Left/Right move. Steps whose target is not on screen when the tour starts (e.g. on mobile) are left out.
 */
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ArrowIcon } from "@kyma/ui";
import { TOURS, type TourStep } from "./steps";

interface TourCtx {
  start: (id?: keyof typeof TOURS) => void;
  stop: () => void;
  active: boolean;
}

const Ctx = createContext<TourCtx>({ start: () => {}, stop: () => {}, active: false });
export const useTour = () => useContext(Ctx);

const SEEN_KEY = "kyma.tour.seen.v1";

function tourForPath(path: string): keyof typeof TOURS {
  if (path.startsWith("/app/streaks")) return "streaks";
  if (path.startsWith("/app/market")) return "market";
  if (path.startsWith("/app/feed")) return "feed";
  return "build";
}

export function TourProvider({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [tourId, setTourId] = useState<keyof typeof TOURS | null>(null);
  const [steps, setSteps] = useState<TourStep[]>([]);
  const [i, setI] = useState(0);

  // Keep only steps whose target is on screen now (e.g. the ticket is a closed sheet on phones),
  // so numbering and Back stay consistent.
  const start = useCallback(
    (id?: keyof typeof TOURS) => {
      const tid = id ?? tourForPath(path);
      setSteps(TOURS[tid].filter((s) => !s.target || findTarget(s)));
      setTourId(tid);
      setI(0);
    },
    [path],
  );
  const stop = useCallback(() => {
    setTourId(null);
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* private mode */
    }
  }, []);

  // first visit to the builder (or ?tour=1 from the beginner guide): open the tour
  useEffect(() => {
    if (path !== "/app") return;
    try {
      const asked = new URLSearchParams(window.location.search).get("tour") === "1";
      if (asked || !localStorage.getItem(SEEN_KEY)) {
        const t = setTimeout(() => start("build"), 900);
        return () => clearTimeout(t);
      }
    } catch {
      /* ignore */
    }
  }, [path, start]);

  useEffect(() => {
    setTourId(null);
  }, [path]);

  return (
    <Ctx.Provider value={{ start, stop, active: !!tourId }}>
      {children}
      {tourId && steps.length > 0 && <TourOverlay steps={steps} index={i} setIndex={setI} onClose={stop} />}
    </Ctx.Provider>
  );
}

function findTarget(step: TourStep): HTMLElement | null {
  if (!step.target) return null;
  const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${step.target}"]`));
  return els.find((el) => el.offsetParent !== null && el.getBoundingClientRect().width > 0) ?? null;
}

function TourOverlay({
  steps,
  index,
  setIndex,
  onClose,
}: {
  steps: TourStep[];
  index: number;
  setIndex: (n: number) => void;
  onClose: () => void;
}) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = steps[index]!;

  useLayoutEffect(() => {
    const el = findTarget(step);
    if (!el) {
      setRect(null);
      return;
    }
    el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const update = () => setRect(el.getBoundingClientRect());
    const t = setTimeout(update, 320);
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
    };
  }, [step]);

  useEffect(() => {
    cardRef.current?.focus();
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && index < steps.length - 1) setIndex(index + 1);
      if (e.key === "ArrowLeft" && index > 0) setIndex(index - 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, steps.length, onClose, setIndex]);

  const pad = 8;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const cardW = Math.min(380, vw - 24);
  let cardStyle: React.CSSProperties;
  if (rect) {
    const below = rect.bottom + pad + 12;
    const fitsBelow = below + 230 < vh;
    const top = fitsBelow ? below : Math.max(12, rect.top - pad - 12 - 230);
    const left = Math.min(Math.max(12, rect.left), vw - cardW - 12);
    cardStyle = { position: "fixed", top, left, width: cardW };
  } else {
    cardStyle = { position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: cardW };
  }

  const last = index === steps.length - 1;
  return (
    <div className="fixed inset-0 z-[70]" role="presentation">
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none fixed border-2 border-cy transition-all duration-200"
          style={{
            top: rect.top - pad,
            left: rect.left - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            boxShadow: "0 0 0 9999px rgba(10,10,11,0.64)",
          }}
        />
      ) : (
        <div aria-hidden className="fixed inset-0 bg-ink/65" />
      )}
      <div className="fixed inset-0" onClick={onClose} aria-hidden />
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        tabIndex={-1}
        style={cardStyle}
        className="z-[71] border border-ink bg-foam p-5 text-ink outline-none"
      >
        <div className="caption flex items-center justify-between text-ink/60">
          <span>
            Guide · {index + 1} of {steps.length}
          </span>
          <button type="button" className="underline-offset-4 hover:underline" onClick={onClose}>
            Skip
          </button>
        </div>
        <div className="mt-2 flex gap-1" aria-hidden>
          {steps.map((_, k) => (
            <span key={k} className={`h-1 flex-1 ${k <= index ? "bg-ink" : "bg-ink/15"}`} />
          ))}
        </div>
        <h2 id="tour-title" className="mt-4 text-[21px] font-semibold leading-tight">
          {step.title}
        </h2>
        <div id="tour-body" className="mt-2 grid gap-2 text-[15px] leading-snug text-ink/85">
          {step.body.map((p, k) => (
            <p key={k}>{p}</p>
          ))}
        </div>
        {step.link && (
          <Link href={step.link.href} className="mt-3 inline-block text-[15px] text-sea underline underline-offset-4" onClick={onClose}>
            {step.link.label}
          </Link>
        )}
        <div className="mt-5 flex justify-between gap-2">
          <button type="button" className="btn btn-secondary h-10" disabled={index === 0} onClick={() => setIndex(index - 1)}>
            Back
          </button>
          <button type="button" className="btn btn-primary h-10 min-w-32" onClick={() => (last ? onClose() : setIndex(index + 1))}>
            {last ? "Done" : "Next"}
            <ArrowIcon />
          </button>
        </div>
      </div>
    </div>
  );
}
