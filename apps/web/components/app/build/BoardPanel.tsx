"use client";

import { UNDERLYINGS, type Side, type Underlying } from "@kyma/core";
import { TriangleIcon } from "@kyma/ui";
import type { BoardMarket, BoardResponse } from "@kyma/sdk";
import { fmtCountdown, fmtPrice } from "@/lib/api";
import { Flash, RollingText } from "@/components/motion/Live";
import { pxFmt } from "@/lib/builder";
import { Term } from "@/components/app/Term";

interface Props {
  board: BoardResponse | undefined;
  now: number;
  onPick: (asset: Underlying, side: Side) => void;
  activeSlot: number;
}

/** Desktop: today's four markets as a list. Clicking a price puts that call into the selected leg. */
export function BoardPanel({ board, now, onPick, activeSlot }: Props) {
  const rows: (BoardMarket | null)[] = board?.markets.length ? board.markets : UNDERLYINGS.map(() => null);
  return (
    <div data-tour="board" className="flex h-full flex-col">
      <div className="border-b border-[var(--line-soft)] px-5 pb-4 pt-5">
        <h2 className="display text-[34px]">Today&apos;s board</h2>
        <p className="mt-2 text-[14px] leading-snug text-ink/70">
          Will the price be at or above its start at 06:00 UTC? Tap a price to use it for leg {String(activeSlot + 1).padStart(2, "0")}.
        </p>
        <p className="caption mt-3 flex justify-between text-ink/60">
          <span>Settles in</span>
          <span className="text-ink">{board ? <RollingText text={fmtCountdown(board.settlesAt - now)} /> : ""}</span>
        </p>
      </div>
      <ul className="flex-1">
        {rows.map((m, i) => (
          <li key={m?.asset ?? i} className="border-b border-[var(--line-soft)] px-5 py-4">
            {m ? (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="num text-[28px]">{m.asset}</span>
                  <span className="text-[13px] tnum text-ink/70">
                    Start {fmtPrice(m.targetPrice, m.asset)}
                    {m.markPrice ? (
                      <>
                        {" "}
                        · now {fmtPrice(m.markPrice, m.asset)} <span className="text-ink/60">{m.markPrice >= m.targetPrice ? "above" : "below"}</span>
                      </>
                    ) : null}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <PriceButton m={m} side="up" onPick={onPick} tour={i === 0 ? "board-price" : undefined} />
                  <PriceButton m={m} side="down" onPick={onPick} />
                </div>
              </>
            ) : (
              <>
                <span className="skeleton block h-7 w-20" />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <span className="skeleton block h-12" />
                  <span className="skeleton block h-12" />
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="px-5 py-4 text-[13px] leading-snug text-ink/60">
        <Term k="price">Price</Term> is what one share costs; a winning share pays 1 USDC. <Term k="multiple">Multiple</Term> is 1 divided by the price.
      </p>
    </div>
  );
}

function PriceButton({ m, side, onPick, tour }: { m: BoardMarket; side: Side; onPick: Props["onPick"]; tour?: string }) {
  const s = m[side];
  const ask = s.ask ? Number(s.ask) : null;
  const up = side === "up";
  return (
    <button
      type="button"
      data-tour={tour}
      disabled={ask === null}
      onClick={() => onPick(m.asset, side)}
      className={`water flex h-12 items-center justify-between border px-3.5 text-left ${up ? "water-up border-black text-cy" : "border-ink/15 bg-white text-ink"}`}
    >
      <span className="caption flex items-center gap-1.5">
        <TriangleIcon dir={side} size={7} />
        <span className="sr-only">{m.asset} </span>
        {up ? "Up" : "Down"}
      </span>
      {ask !== null ? (
        <span className="text-right leading-none">
          <Flash value={ask} className="block text-[15px] font-semibold tnum">{pxFmt(ask)}</Flash>
          <span className="caption block opacity-70">{s.multiple ? `${s.multiple.toFixed(2)}×` : ""}</span>
        </span>
      ) : (
        <span className="caption opacity-70">No offers</span>
      )}
      <span className="sr-only">. Use for the selected leg.</span>
    </button>
  );
}

/** Below xl: the board folds into a row of compact cards (scrolls inside itself, never the page). */
export function BoardChips({ board, now, onPick, activeSlot }: Props) {
  const rows: (BoardMarket | null)[] = board?.markets.length ? board.markets : UNDERLYINGS.map(() => null);
  return (
    <div data-tour="board" className="border-b border-[var(--line-soft)]">
      <div className="flex items-baseline justify-between px-4 pt-4 sm:px-6">
        <h2 className="display text-[26px]">Today&apos;s board</h2>
        <span className="caption flex gap-1.5 text-ink/60">Settles in {board ? <RollingText text={fmtCountdown(board.settlesAt - now)} /> : ""}</span>
      </div>
      <p className="px-4 pt-1 text-[13px] text-ink/65 sm:px-6">Tap a price to use it for leg {String(activeSlot + 1).padStart(2, "0")}.</p>
      <div className="relative flex gap-2 overflow-x-auto px-4 pb-4 pt-3 sm:px-6" style={{ scrollbarWidth: "thin" }}>
        {rows.map((m, i) =>
          m ? (
            <div key={m.asset} className="w-[244px] shrink-0 border border-[var(--line-soft)] bg-white p-2.5">
              <div className="flex items-baseline justify-between">
                <span className="num text-[22px]">{m.asset}</span>
                <span className="caption text-ink/60">{m.markPrice ? (m.markPrice >= m.targetPrice ? "above start" : "below start") : ""}</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <PriceButton m={m} side="up" onPick={onPick} tour={i === 0 ? "board-price" : undefined} />
                <PriceButton m={m} side="down" onPick={onPick} />
              </div>
            </div>
          ) : (
            <span key={i} className="skeleton block h-[94px] w-[244px] shrink-0" />
          ),
        )}
      </div>
    </div>
  );
}
