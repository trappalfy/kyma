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

type Box = { x: number; y: number; w: number; h: number };

const PAD = 8;
const GAP = 14;
const EDGE = 12;
const HEADER_SAFE = 76;

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The target's box in viewport coordinates, padded; a zero box in the middle of the screen when there is no target. */
function goalBox(el: HTMLElement | null): Box {
  if (!el) return { x: window.innerWidth / 2, y: window.innerHeight / 2, w: 0, h: 0 };
  const r = el.getBoundingClientRect();
  return { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 };
}

/** Scroll only when the target is not comfortably on screen, and leave room for the card. */
function bringIntoView(el: HTMLElement, cardH: number, narrow: boolean) {
  const r = el.getBoundingClientRect();
  const vh = window.innerHeight;
  const bottomSafe = narrow ? cardH + EDGE * 2 : EDGE;
  if (r.top >= HEADER_SAFE && r.bottom <= vh - bottomSafe) return;
  const room = vh - HEADER_SAFE - bottomSafe;
  const offset = r.height < room ? HEADER_SAFE + (room - r.height) / 2 : HEADER_SAFE;
  window.scrollTo({ top: window.scrollY + r.top - offset, behavior: reducedMotion() ? "auto" : "smooth" });
}

/** Card next to the box: below if it fits, else above, else beside, else pinned to the bottom of the screen. */
function placeCard(b: Box, cw: number, ch: number): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampX = (x: number) => Math.min(Math.max(EDGE, x), vw - cw - EDGE);
  const clampY = (y: number) => Math.min(Math.max(EDGE, y), vh - ch - EDGE);
  if (b.w === 0) return { left: (vw - cw) / 2, top: (vh - ch) / 2 };
  if (b.y + b.h + GAP + ch <= vh - EDGE) return { left: clampX(b.x), top: b.y + b.h + GAP };
  if (b.y - GAP - ch >= EDGE) return { left: clampX(b.x), top: b.y - GAP - ch };
  if (b.x + b.w + GAP + cw <= vw - EDGE) return { left: b.x + b.w + GAP, top: clampY(b.y) };
  if (b.x - GAP - cw >= EDGE) return { left: b.x - GAP - cw, top: clampY(b.y) };
  return { left: clampX(b.x), top: vh - ch - EDGE };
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
  const spotRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const box = useRef<Box | null>(null);
  const [shown, setShown] = useState(false);
  const step = steps[index]!;

  // One animation loop per step: the spotlight eases towards the target's live box every frame (so it follows smooth
  // scrolling and resizes without restarting a CSS transition), and the card fades in once the spotlight has settled.
  useLayoutEffect(() => {
    const el = findTarget(step);
    const card = cardRef.current;
    const spot = spotRef.current;
    if (!card || !spot) return;
    const reduce = reducedMotion();
    const narrow = window.innerWidth < 640;
    setShown(false);
    if (el) bringIntoView(el, card.offsetHeight, narrow);

    let raf = 0;
    let last = performance.now();
    let still = 0;
    let visible = false;
    const tick = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      const goal = goalBox(el);
      const cur = box.current ?? (el ? goal : { ...goal });
      const k = reduce ? 1 : 1 - Math.exp(-dt / 60);
      const next = {
        x: cur.x + (goal.x - cur.x) * k,
        y: cur.y + (goal.y - cur.y) * k,
        w: cur.w + (goal.w - cur.w) * k,
        h: cur.h + (goal.h - cur.h) * k,
      };
      box.current = next;
      spot.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
      spot.style.width = `${next.w}px`;
      spot.style.height = `${next.h}px`;
      spot.style.borderColor = next.w > 12 ? "" : "transparent";

      const moving = Math.max(Math.abs(goal.x - next.x), Math.abs(goal.y - next.y), Math.abs(goal.w - next.w), Math.abs(goal.h - next.h)) > 1;
      still = moving ? 0 : still + 1;
      if (!narrow) {
        const pos = placeCard(next, card.offsetWidth, card.offsetHeight);
        card.style.left = `${pos.left}px`;
        card.style.top = `${pos.top}px`;
      }
      if (!visible && still >= 3) {
        visible = true;
        setShown(true);
        card.focus({ preventScroll: true });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && index < steps.length - 1) setIndex(index + 1);
      if (e.key === "ArrowLeft" && index > 0) setIndex(index - 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, steps.length, onClose, setIndex]);

  const last = index === steps.length - 1;
  return (
    <div className="fixed inset-0 z-[70]" role="presentation">
      <div
        ref={spotRef}
        aria-hidden
        className="pointer-events-none fixed left-0 top-0 border-2 border-cy will-change-transform"
        style={{ width: 0, height: 0, boxShadow: "0 0 0 9999px rgba(10,10,11,0.64)" }}
      />
      <div className="fixed inset-0" onClick={onClose} aria-hidden />
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        tabIndex={-1}
        data-shown={shown}
        className="tour-card fixed bottom-3 left-3 right-3 z-[71] border border-ink bg-foam p-5 text-ink outline-none sm:bottom-auto sm:right-auto sm:w-[380px]"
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
            <span key={k} className="relative h-1 flex-1 overflow-hidden bg-ink/15">
              <span className={`absolute inset-0 origin-left bg-ink transition-transform duration-500 ease-out ${k <= index ? "scale-x-100" : "scale-x-0"}`} />
            </span>
          ))}
        </div>
        <div key={index}>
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
        </div>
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
