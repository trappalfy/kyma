"use client";

import { useEffect, useRef, useState } from "react";
import { HOW } from "@/lib/copy";
import { useLongestSample } from "@/lib/api";

/** S2 (ink): four steps + a cyan chain of five cells. A pulse runs along the line when a leg hits (money rolls on). */
export function HowItWorks() {
  return (
    <section id="how" data-theme="ink" className="on-ink scroll-mt-[72px] bg-ink text-cy">
      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <div className="border-b hairline-ink px-5 py-16 sm:px-8 lg:border-b-0 lg:border-r lg:py-24">
          <h2 className="display text-[clamp(56px,8vw,112px)]">
            {HOW.title.map((t) => (
              <span key={t} className="block">
                {t}
              </span>
            ))}
          </h2>
          <ol className="mt-12 grid gap-0">
            {HOW.steps.map(([head, body], i) => (
              <li key={head} className="grid grid-cols-[56px_1fr] border-t hairline-ink py-5 last:border-b">
                <span className="caption mt-1 flex h-8 w-11 items-center justify-center border border-cy/60">0{i + 1}</span>
                <p className="text-[17px] leading-snug text-foam">
                  <strong className="font-semibold text-cy">{head}</strong> {body}
                </p>
              </li>
            ))}
          </ol>
        </div>
        <div className="flex flex-col justify-center px-5 py-16 sm:px-8 lg:px-12">
          <Chain />
          <p className="caption mt-8 text-cy/80">{HOW.caption}</p>
        </div>
      </div>
    </section>
  );
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", timeZone: "UTC" });

function Chain() {
  const data = useLongestSample();
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(-1);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    setReduced(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || !data) return;
    let timers: number[] = [];
    const run = () => {
      timers.forEach(clearTimeout);
      timers = [];
      if (reduced) {
        setStep(4);
        return;
      }
      setStep(-1);
      for (let i = 0; i < 5; i++) timers.push(window.setTimeout(() => setStep(i), 300 + i * 900));
    };
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) run();
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      timers.forEach(clearTimeout);
    };
  }, [data, reduced]);

  const cells = data?.cells ?? [];
  const call = data ? `${data.asset} ${data.side === "up" ? "Up" : "Down"}` : "";
  let mult = 1;
  const running: number[] = [];
  let busted = -1;
  cells.forEach((c, i) => {
    if (busted >= 0) return;
    if (c.state !== "hit") {
      busted = i;
      return;
    }
    mult *= c.legMultiple;
    running[i] = mult;
  });
  const hits = busted < 0 ? cells.length : busted;
  const done = step >= 4 || reduced;

  return (
    <div
      ref={ref}
      aria-label={data ? `How money rolls through a streak, replayed on the last five ${call} daily markets` : "How money rolls through a streak"}
      role="img"
    >
      <div className="caption mb-4 min-h-[1lh] text-cy/70">
        {data ? `Longest run of the last five days: ${call}, before fees` : "Loading the last five days"}
      </div>
      <ol className="grid grid-cols-5 gap-[var(--chain-gap)] [--chain-gap:8px] sm:[--chain-gap:16px] xl:[--chain-gap:22px]">
        {[0, 1, 2, 3, 4].map((i) => {
          const c = cells[i];
          const reached = step >= i && !!c;
          const played = reached && (busted < 0 || i <= busted);
          const isMiss = played && i === busted;
          const skipped = reached && busted >= 0 && i > busted;
          return (
            <li key={i} className="relative">
              <div
                className={`relative z-10 flex aspect-square flex-col justify-between border p-2 transition-colors duration-300 sm:p-3 ${
                  isMiss
                    ? "border-miss text-miss"
                    : played
                      ? "border-cy bg-cy text-ink"
                      : skipped
                        ? "border-cy/20 text-cy/35"
                        : "border-cy/40 text-cy/70"
                }`}
              >
                <span className="caption flex flex-wrap justify-between gap-x-2">
                  <span>0{i + 1}</span>
                  {c && <span className="hidden opacity-80 xl:inline">{DAY.format(new Date(c.expiry * 1000))}</span>}
                </span>
                {skipped ? (
                  <span className="caption hidden leading-tight sm:inline">Not played</span>
                ) : (
                  <span className="num text-[clamp(18px,2.6vw,34px)]">
                    {played && c ? (isMiss ? "Miss" : `${c.legMultiple.toFixed(2)}×`) : ""}
                  </span>
                )}
              </div>
              {i < 4 && (
                <div className="absolute left-full top-1/2 z-0 h-px w-[var(--chain-gap)] -translate-y-1/2 bg-cy/35" aria-hidden>
                  {step > i && (busted < 0 || i < busted) && !reduced && (
                    <span className="absolute -top-[3px] left-0 h-[7px] w-[7px] bg-cy" style={{ animation: "pulse-x 700ms ease-in-out forwards" }} />
                  )}
                </div>
              )}
              {played && c && !isMiss && (
                <span className="caption absolute -bottom-7 left-0 hidden whitespace-nowrap text-cy/80 sm:inline">
                  +1 · {running[i]?.toFixed(2)}×
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <style>{`@keyframes pulse-x { 0% { left: -7px; opacity: 0 } 15% { opacity: 1 } 100% { left: 100%; opacity: 0 } }`}</style>
      <div className="mt-14 flex items-baseline justify-between gap-6 border-t hairline-ink pt-4">
        <span className="caption text-cy/70">
          {!data || !done
            ? ""
            : busted < 0
              ? "Rolled through five legs"
              : hits > 0
                ? `Rolled ${hits} ${hits === 1 ? "leg" : "legs"} to ${mult.toFixed(2)}×, then missed leg ${busted + 1}`
                : `Stopped at leg ${busted + 1}`}
        </span>
        <span className={`num text-[44px] ${done && data ? "" : "invisible"}`}>{busted >= 0 || !data ? "0.00×" : `${mult.toFixed(2)}×`}</span>
      </div>
    </div>
  );
}
