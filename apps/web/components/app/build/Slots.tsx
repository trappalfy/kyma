"use client";

import { UNDERLYINGS, type Side, type Underlying } from "@kyma/core";
import { TriangleIcon } from "@kyma/ui";
import { APP } from "@/lib/copy";
import { pxFmt, type LegChoice } from "@/lib/builder";
import { Term } from "@/components/app/Term";
import { Flash, Tween } from "@/components/motion/Live";

interface Props {
  legs: LegChoice[];
  prices: (number | null)[];
  /** leg 1 waits for the next roll, so it is priced est. like the others */
  leg1Waits?: boolean;
  active: number;
  setActive: (i: number) => void;
  update: (i: number, patch: Partial<LegChoice>) => void;
  remove: (i: number) => void;
  add: () => void;
}

/**
 * Five slots in a row, like the hero strip. Slot 01 is today's live market (or, when today's market is nearly decided,
 * the next one, priced est.); 02 to 05 are future days, priced est.
 */
export function Slots({ legs, prices, leg1Waits = false, active, setActive, update, remove, add }: Props) {
  return (
    <ol data-tour="slots" className="grid grid-cols-1 border-l border-t border-[var(--line-soft)] md:grid-cols-5" aria-label="Legs of your streak">
      {Array.from({ length: 5 }, (_, i) => {
        const leg = legs[i];
        if (!leg) {
          const next = i === legs.length;
          return (
            <li key={i} className="border-b border-r border-[var(--line-soft)]">
              {next ? (
                <button
                  type="button"
                  onClick={add}
                  className="flex h-full min-h-14 w-full items-center justify-center gap-2 border border-dashed border-ink/40 text-[14px] font-medium text-ink/75 hover:border-ink hover:text-ink md:min-h-[244px] md:flex-col"
                >
                  <span className="num text-[28px] leading-none" aria-hidden>
                    +
                  </span>
                  {APP.addLeg}
                </button>
              ) : (
                <div className="hidden h-full min-h-[244px] border border-dashed border-ink/20 md:block" aria-hidden />
              )}
            </li>
          );
        }
        const px = prices[i];
        const isActive = i === active;
        return (
          <li
            key={i}
            data-tour={i === 0 ? "slot-1" : undefined}
            className={`relative border-b border-r border-[var(--line-soft)] bg-white ${isActive ? "outline outline-2 -outline-offset-2 outline-ink" : ""}`}
            onClick={() => setActive(i)}
          >
            <div className="grid gap-3 p-3 md:p-3.5">
              <div className="flex items-baseline justify-between">
                <span className="num text-[30px] leading-none">{String(i + 1).padStart(2, "0")}</span>
                <span className={`caption ${i === 0 && !leg1Waits ? "bg-ink px-1.5 py-0.5 text-cy" : "text-ink/60"}`}>
                  {i === 0 && !leg1Waits ? APP.live : <Term k="est">{APP.est}</Term>}
                </span>
              </div>
              <fieldset>
                <legend className="sr-only">Asset for leg {i + 1}</legend>
                <div className="grid grid-cols-4 gap-1 md:grid-cols-2">
                  {UNDERLYINGS.map((a: Underlying) => (
                    <button
                      key={a}
                      type="button"
                      aria-pressed={leg.asset === a}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActive(i);
                        update(i, { asset: a });
                      }}
                      className="chip h-8 justify-center px-1 text-[11px] hover:bg-foam-2 aria-pressed:hover:bg-ink"
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="sr-only">Side for leg {i + 1}</legend>
                <div className="grid grid-cols-2 gap-1">
                  {(["up", "down"] as Side[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={leg.side === s}
                      onClick={(e) => {
                        e.stopPropagation();
                        setActive(i);
                        update(i, { side: s });
                      }}
                      className="chip h-9 justify-center gap-1.5 px-1 hover:bg-foam-2 aria-pressed:hover:bg-ink"
                    >
                      <TriangleIcon dir={s} size={7} />
                      {s === "up" ? "Up" : "Down"}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="flex items-end justify-between border-t border-[var(--line-soft)] pt-2.5">
                <span className="leading-none">
                  <span className="caption block text-ink/60">{i === 0 && !leg1Waits ? "Price" : "Price, est."}</span>
                  <Flash value={px} className="mt-1 block text-[17px] font-semibold tnum">{px !== null ? pxFmt(px) : "No offers"}</Flash>
                </span>
                <span className="num text-[26px] leading-none">{px ? <Tween value={1 / px} format={(v) => `${v.toFixed(2)}×`} /> : ""}</span>
              </div>
              {legs.length > 2 ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    remove(i);
                  }}
                  className="caption self-start text-ink/60 underline-offset-4 hover:text-ink hover:underline"
                  aria-label={`Remove leg ${i + 1}`}
                >
                  {APP.remove}
                </button>
              ) : (
                <span className="caption text-ink/60" aria-hidden>
                  Two legs minimum
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
