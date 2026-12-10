"use client";

/**
 * Small motion pieces for live numbers. Water only (brief §9.5): values that change get a quick fill-and-drain behind
 * them, digits that change rise into place, and numbers ease to their new value. All of it collapses to a plain
 * update under prefers-reduced-motion.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

function reduced() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Wraps a live value; when `value` changes (not on first render) a thin layer of water rises behind it and drains. */
export function Flash({ value, children, className = "" }: { value: unknown; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current;
    if (!el || reduced()) return;
    el.classList.remove("is-flash");
    void el.offsetWidth; // restart the animation
    el.classList.add("is-flash");
  }, [value]);
  return (
    <span ref={ref} className={`flash ${className}`}>
      {children}
    </span>
  );
}

/** Text whose changed characters rise into place, like a split-flap board filled with water. Width stays fixed. */
export function RollingText({ text, className = "" }: { text: string; className?: string }) {
  return (
    <span className={`roll tnum ${className}`} aria-label={text}>
      {Array.from(text).map((ch, i) => (
        <span key={i} className="roll-cell" aria-hidden>
          <span key={ch} className="roll-char">
            {ch}
          </span>
        </span>
      ))}
    </span>
  );
}

/** A number that eases from its previous value to the new one (ease-out, ~450 ms). */
export function useTween(target: number, ms = 450): number {
  const [v, setV] = useState(target);
  const from = useRef(target);
  const shown = useRef(target);
  useEffect(() => {
    if (reduced() || !Number.isFinite(target) || !Number.isFinite(shown.current)) {
      shown.current = target;
      setV(target);
      return;
    }
    from.current = shown.current;
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      const next = from.current + (target - from.current) * e;
      shown.current = next;
      setV(next);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** Renders a number that eases to new values. */
export function Tween({ value, format }: { value: number; format: (v: number) => string }) {
  const v = useTween(value);
  return <>{format(v)}</>;
}

/**
 * Marks display headings inside `main` so they rise out of their own baseline the first time they scroll into view.
 * Headings already on screen when the page loads are left as they are. Mount once per page.
 */
export function RevealHeadings({ selector = "main h2.display" }: { selector?: string }) {
  useEffect(() => {
    if (reduced() || !("IntersectionObserver" in window)) return;
    const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
    const vh = window.innerHeight;
    const pending = els.filter((el) => el.getBoundingClientRect().top > vh * 0.9);
    pending.forEach((el) => el.setAttribute("data-reveal", "wait"));
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          (e.target as HTMLElement).setAttribute("data-reveal", "in");
          io.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    pending.forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      pending.forEach((el) => el.removeAttribute("data-reveal"));
    };
  }, [selector]);
  return null;
}
