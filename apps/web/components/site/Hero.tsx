"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Side, Underlying } from "@kyma/core";
import { UNDERLYINGS } from "@kyma/core";
import { ArrowIcon, TriangleIcon } from "@kyma/ui";
import type { SampleStreakResponse } from "@kyma/sdk";
import { FiveLegsMark, type LegVisual } from "@/components/mark/FiveLegsMark";
import { fmtCountdown, useBoard, useNow, useSampleStreak } from "@/lib/api";
import { RollingText } from "@/components/motion/Live";
import { HERO } from "@/lib/copy";
import { useCountUp } from "@/lib/useCountUp";

const STEP_MS = 560;

function legVisuals(s: SampleStreakResponse | undefined): LegVisual[] {
  if (!s) return ["next", "next", "next", "next", "next"];
  return s.cells.map((c) => (c.state === "hit" ? "hit" : c.state === "miss" ? "miss" : c.state === "partial" ? "hit" : "void"));
}

const dayLabel = (expiry: number) =>
  new Date((expiry - 86_400) * 1000).toLocaleDateString("en-US", { month: "short", day: "2-digit", timeZone: "UTC" });

export function Hero() {
  const [asset, setAsset] = useState<Underlying>("BTC");
  const [side, setSide] = useState<Side>("up");
  const q = useSampleStreak(asset, side);
  const data = q.data;
  const [shown, setShown] = useState(-1); // index of last revealed cell
  const [done, setDone] = useState(false);
  const playKey = `${asset}-${side}-${data?.cells.map((c) => c.outcome).join(".") ?? "none"}`;

  useEffect(() => {
    setShown(-1);
    setDone(false);
  }, [playKey]);

  const legs = useMemo(() => legVisuals(data), [data]);
  const total = useCountUp(done && data ? data.multiple : 0, 700, playKey);

  return (
    <section data-theme="cy" id="top" className="relative bg-cy text-ink">
      <div className="grid min-h-[min(100svh,960px)] grid-cols-1 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        {/* left column */}
        <div className="flex flex-col justify-between px-5 pb-8 pt-24 sm:px-8 lg:pb-12 lg:pt-28">
          <h1 className="display text-[clamp(84px,17vw,166px)] lg:text-[clamp(96px,11.5vw,166px)]" aria-label="Call it. Let it ride.">
            {HERO.title.map((l, i) => (
              <span key={l} className="rise-line block" style={{ "--i": i } as React.CSSProperties}>
                {l}
              </span>
            ))}
          </h1>
          <div className="mt-10 max-w-[34rem]">
            <p className="text-[22px] leading-[1.2] tracking-[-0.01em] lg:text-[28px]">{HERO.sub}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/app" className="btn btn-primary min-w-52">
                {HERO.ctaBuild}
                <ArrowIcon />
              </Link>
              <a href="#how" className="btn btn-light min-w-44">
                {HERO.ctaHow}
                <ArrowIcon />
              </a>
            </div>
          </div>
        </div>

        {/* right: grid, mark, strip */}
        <div className="relative flex flex-col border-t hairline lg:border-l lg:border-t-0 lg:pt-[72px]">
          <div className="hidden lg:grid lg:grid-cols-[62.5%_31.5%_6%] border-b hairline lg:border-t">
            <div className="flex h-14 items-center gap-24 px-6 caption">
              <span>{HERO.grid[0]}</span>
              <span>{HERO.grid[1]}</span>
            </div>
            <div className="flex h-14 items-center border-l hairline px-6 caption">{HERO.grid[2]}</div>
            <div className="border-l hairline" />
          </div>
          <div className="hidden lg:grid lg:grid-cols-[62.5%_31.5%_6%] border-b hairline">
            <div className="flex h-16 items-center px-6 caption">{HERO.grid[3]}</div>
            <div className="flex items-center gap-2 border-l hairline px-6 caption">
              <HeroCountdown />
            </div>
            <div className="border-l hairline" />
          </div>

          <div className="relative grid flex-1 lg:grid-cols-[62.5%_31.5%_6%]">
            <div className="caption absolute left-6 top-5 hidden lg:block">{HERO.grid[4]}</div>
            <div className="hidden border-r hairline lg:block" />
            <div className="hidden border-r hairline lg:block" />
            <div className="hidden lg:block" />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center lg:justify-start">
              <div className="pointer-events-auto mx-auto w-[70%] max-w-[440px] py-10 lg:mx-0 lg:ml-[calc(62.5%-min(220px,16vw))] lg:w-[min(440px,32vw)] lg:py-8">
                <FiveLegsMark legs={legs} skeleton={!data} playKey={playKey} stepMs={STEP_MS} onStep={(i) => setShown((s) => Math.max(s, i))} onDone={() => setDone(true)} />
              </div>
            </div>
            <div className="aspect-[1/1.02] w-[70%] lg:hidden" aria-hidden />
          </div>

          {/* strip header */}
          <div className="grid grid-cols-[minmax(0,1fr)] border-t hairline lg:grid-cols-[62.5%_37.5%]">
            <div className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
              <p className="caption">
                {HERO.stripTitle} <span aria-hidden>·</span> {HERO.stripSub}
              </p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Pick a market">
                {UNDERLYINGS.map((u) => (
                  <button key={u} type="button" className="chip h-7" aria-pressed={asset === u} onClick={() => setAsset(u)}>
                    {u}
                  </button>
                ))}
                <span className="mx-1 w-px self-stretch bg-ink/40" aria-hidden />
                {(["up", "down"] as const).map((s) => (
                  <button key={s} type="button" className="chip h-7" aria-pressed={side === s} onClick={() => setSide(s)}>
                    <TriangleIcon dir={s} size={7} />
                    {s === "up" ? "Up" : "Down"}
                  </button>
                ))}
              </div>
            </div>
            <div className="hidden items-center border-l hairline px-6 caption lg:flex">{HERO.grid[5]}</div>
          </div>

          <Strip data={data} asset={asset} side={side} shown={shown} done={done} total={total} error={q.isError} />
        </div>
      </div>
    </section>
  );
}

function Strip({
  data,
  asset,
  side,
  shown,
  done,
  total,
  error,
}: {
  data: SampleStreakResponse | undefined;
  asset: Underlying;
  side: Side;
  shown: number;
  done: boolean;
  total: number;
  error: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const cells = data?.cells ?? [];
  return (
    <div ref={scroller} className="overflow-x-auto overscroll-x-contain border-t hairline [scrollbar-width:thin]">
      <ol className="grid min-w-[760px] grid-cols-[repeat(5,minmax(0,1fr))_minmax(0,1.35fr)]" aria-live="polite">
        {[0, 1, 2, 3, 4].map((i) => {
          const c = cells[i];
          const revealed = !!c && i <= shown;
          const state = c?.state ?? "void";
          const hit = revealed && (state === "hit" || state === "partial");
          const miss = revealed && state === "miss";
          const cls = hit
            ? "bg-ink text-cy"
            : miss
              ? "bg-cy text-ink shadow-[inset_0_0_0_1px_var(--miss)]"
              : "bg-cy text-ink/65";
          const label = !c ? `0${i + 1}` : !revealed ? `0${i + 1} · next` : `0${i + 1} · ${state === "partial" ? "hit" : state === "void" ? "next" : state}`;
          return (
            <li
              key={i}
              className={`flex min-h-[148px] flex-col justify-between border-r hairline px-4 py-4 transition-colors duration-300 ${cls}`}
              aria-label={c ? `Leg ${i + 1}: ${asset} ${side}, ${dayLabel(c.expiry)}, ${state}` : `Leg ${i + 1}`}
            >
              <div className="flex items-center justify-between caption">
                <span className="flex items-center gap-1.5">
                  {(hit || miss) && <span className={`inline-block h-1.5 w-1.5 ${miss ? "bg-miss" : "bg-cy"}`} aria-hidden />}
                  {label}
                </span>
                {c && <span>{dayLabel(c.expiry)}</span>}
              </div>
              <div className="mt-3 text-[15px] leading-tight">{c ? `${asset} daily` : <span className="skeleton inline-block h-4 w-20" />}</div>
              <div className="mt-3">
                <div className="caption">{side === "up" ? "Up" : "Down"}</div>
                <div className="num mt-1 text-[44px]">
                  {c && revealed && state !== "void" ? `${c.legMultiple.toFixed(2)}×` : <span className="mt-4 block h-[3px] w-8 bg-current opacity-50" aria-hidden />}
                </div>
              </div>
            </li>
          );
        })}
        <li className="flex min-h-[148px] flex-col justify-between bg-cy px-5 py-4">
          <div className="caption">{HERO.wouldHavePaid}</div>
          {error ? (
            <p className="text-sm text-ink/70">Price data is catching up. Try again in a few seconds.</p>
          ) : !data ? (
            <span className="skeleton block h-14 w-32" />
          ) : data.status === "busted" ? (
            <div>
              <div className="num text-[64px] leading-none">{done ? `${total.toFixed(2)}×` : "0.00×"}</div>
              <div className="caption mt-2 text-ink">{HERO.bustedOn(data.bustedOn ?? 0)}</div>
            </div>
          ) : (
            <div className="num text-[76px] leading-none">{`${total.toFixed(2)}×`}</div>
          )}
          <div className="caption opacity-60">After fees, from 100 USDC</div>
        </li>
      </ol>
    </div>
  );
}

/** Time left to today's 06:00 UTC settle, ticking in the hero grid. */
function HeroCountdown() {
  const { data } = useBoard();
  const now = useNow();
  if (!data) return null;
  return (
    <>
      <span className="live-dot" aria-hidden />
      <span>Settles in</span>
      <RollingText text={fmtCountdown(data.settlesAt - now)} />
    </>
  );
}
