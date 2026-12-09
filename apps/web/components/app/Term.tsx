"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { GLOSSARY, type GlossaryKey } from "@/lib/glossary";

/**
 * A term with a plain-word definition. Dotted underline; the definition opens on hover, focus or tap.
 * Built for people new to trading: every label in the ticket that hides a concept is wrapped in one.
 */
export function Term({ k, children, className = "" }: { k: GlossaryKey; children: ReactNode; className?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const closeT = useRef<number | undefined>(undefined);
  const show = () => {
    window.clearTimeout(closeT.current);
    setOpen(true);
  };
  const hide = () => {
    closeT.current = window.setTimeout(() => setOpen(false), 80);
  };
  return (
    <span className={`relative inline-flex ${className}`} onMouseEnter={show} onMouseLeave={hide}>
      <button
        type="button"
        className="cursor-help text-left underline decoration-dotted decoration-1 underline-offset-[3px]"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onFocus={show}
        onBlur={hide}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
      >
        {children}
      </button>
      {open && (
        <span
          role="tooltip"
          id={id}
          className="absolute left-0 top-full z-50 mt-1.5 w-64 border border-ink bg-ink px-3 py-2.5 text-[13px] font-normal normal-case leading-snug tracking-normal text-foam"
          style={{ fontFamily: "var(--font-sans)" }}
        >
          {GLOSSARY[k]}
        </span>
      )}
    </span>
  );
}
