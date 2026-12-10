"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Side, Underlying } from "@kyma/core";
import { ArrowIcon } from "@kyma/ui";
import { FiveLegsMark, type LegVisual } from "@/components/mark/FiveLegsMark";
import { useBoard, useNow } from "@/lib/api";
import { APP } from "@/lib/copy";
import { calcTicket, usd, type LegChoice } from "@/lib/builder";
import { BoardChips, BoardPanel } from "./BoardPanel";
import { Slots } from "./Slots";
import { Ticket } from "./Ticket";

const START: LegChoice[] = [
  { asset: "BTC", side: "up" },
  { asset: "ETH", side: "up" },
  { asset: "BTC", side: "up" },
];

export function Builder() {
  const { data: board } = useBoard();
  const now = useNow();
  const [legs, setLegs] = useState<LegChoice[]>(START);
  const [active, setActive] = useState(0);
  const [stake, setStake] = useState("20");
  const [bankIndex, setBankIndex] = useState(0);
  const [payIndex, setPayIndex] = useState(0);
  const [balance6, setBalance6] = useState<bigint | null>(null);
  const [sheet, setSheet] = useState(false);

  const calc = useMemo(
    () => calcTicket({ board, legs, stake, bankIndex, now, balance6, payFromLabel: payIndex === 0 ? "Elysium" : "HyperEVM" }),
    // `now` changes every second; the estimate only depends on it near expiry, so a 10 s bucket is enough
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [board, legs, stake, bankIndex, Math.floor(now / 10), balance6, payIndex],
  );

  const update = useCallback((i: number, patch: Partial<LegChoice>) => setLegs((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l))), []);
  const remove = useCallback((i: number) => {
    setLegs((ls) => (ls.length > 2 ? ls.filter((_, k) => k !== i) : ls));
    setActive((a) => Math.max(0, a >= i ? a - 1 : a));
  }, []);
  const add = useCallback(() => {
    setLegs((ls) => (ls.length < 5 ? [...ls, { ...(ls[ls.length - 1] ?? START[0]!) }] : ls));
    setActive(legs.length < 5 ? legs.length : 4);
  }, [legs.length]);
  const pick = useCallback(
    (asset: Underlying, side: Side) => {
      update(active, { asset, side });
      setActive((a) => (a + 1 < legs.length ? a + 1 : a));
    },
    [active, legs.length, update],
  );

  // close the mobile sheet with Escape
  useEffect(() => {
    if (!sheet) return;
    const f = (e: KeyboardEvent) => e.key === "Escape" && setSheet(false);
    document.addEventListener("keydown", f);
    return () => document.removeEventListener("keydown", f);
  }, [sheet]);

  const markLegs: LegVisual[] = Array.from({ length: 5 }, (_, i) => (i === 0 ? "live" : i < legs.length ? "next" : "void"));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] pb-28 lg:grid-cols-[minmax(0,1fr)_360px] lg:pb-0 xl:grid-cols-[300px_minmax(0,1fr)_360px]">
      <aside className="hidden border-r border-[var(--line-soft)] xl:block" aria-label="Today's board">
        <BoardPanel board={board} now={now} onPick={pick} activeSlot={active} />
      </aside>

      <div className="min-w-0">
        <div className="xl:hidden">
          <BoardChips board={board} now={now} onPick={pick} activeSlot={active} />
        </div>
        <section className="px-4 py-6 sm:px-6 lg:py-8" aria-labelledby="build-title">
          <div className="flex items-center gap-5 sm:gap-8">
            <div data-tour="mark" className="w-24 shrink-0 sm:w-32 lg:w-40">
              <FiveLegsMark legs={markLegs} liveLevel={0.4} dimVoid className="h-auto w-full" title={`Kyma mark: ${legs.length} legs on`} />
            </div>
            <div className="min-w-0">
              <h1 id="build-title" className="display text-[44px] sm:text-[60px] lg:text-[72px]">
                Build a streak
              </h1>
              <p className="mt-3 max-w-[36rem] text-[15px] leading-snug text-ink/75 sm:text-[16px]">
                Pick {legs.length === 5 ? "your five" : "two to five"} calls, one per day. Leg 01 is bought now, or at the next 06:00 UTC when today&apos;s
                market is nearly decided. Each later leg is bought at 06:00 UTC on its day with the winnings of the one before. One miss ends the streak.
              </p>
            </div>
          </div>
          <div className="mt-6 lg:mt-8">
            <Slots legs={legs} prices={calc.prices} leg1Waits={calc.leg1Waits} active={active} setActive={setActive} update={update} remove={remove} add={add} />
          </div>
          <p className="caption mt-3 text-ink/60">
            Selected: leg {String(active + 1).padStart(2, "0")}. Prices on the board fill the selected leg.
          </p>
        </section>
      </div>

      {/* One ticket instance: a column on desktop, a bottom sheet on smaller screens. */}
      {sheet && <div className="fixed inset-0 z-40 bg-ink/50 lg:hidden" onClick={() => setSheet(false)} aria-hidden />}
      <aside
        aria-label="Ticket"
        className={`${
          sheet ? "fixed inset-x-0 bottom-0 z-50 block max-h-[88svh] overflow-y-auto border-t border-ink" : "hidden"
        } bg-white lg:static lg:z-auto lg:block lg:max-h-none lg:overflow-visible lg:border-l lg:border-t-0 lg:border-[var(--line-soft)]`}
        role={sheet ? "dialog" : undefined}
        aria-modal={sheet ? true : undefined}
      >
        {sheet && (
          <div className="sticky top-0 z-10 flex justify-end border-b border-[var(--line-soft)] bg-white px-3 py-2 lg:hidden">
            <button type="button" className="chip h-9" onClick={() => setSheet(false)}>
              Close
            </button>
          </div>
        )}
        <div className="lg:sticky lg:top-16">
          <Ticket
            calc={calc}
            legs={legs}
            stake={stake}
            setStake={setStake}
            bankIndex={bankIndex}
            setBankIndex={setBankIndex}
            payIndex={payIndex}
            setPayIndex={setPayIndex}
            onBalance={setBalance6}
          />
        </div>
      </aside>

      {!sheet && (
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-ink bg-foam px-4 py-3 lg:hidden">
          <div data-tour="estimate" className="min-w-0 flex-1 leading-tight">
            <span className="caption block text-ink/60">{APP.allHit}</span>
            <span className="text-[16px] font-semibold tnum">
              {calc.estimate ? `${usd(calc.estimate.ifAllHit6)} USDC` : ""}
              {calc.multipleAllHit ? <span className="num ml-2 text-[22px]">{calc.multipleAllHit.toFixed(2)}×</span> : null}
            </span>
          </div>
          <button type="button" data-tour="open" className="btn btn-primary h-12" onClick={() => setSheet(true)}>
            Review
            <ArrowIcon />
          </button>
        </div>
      )}
    </div>
  );
}
