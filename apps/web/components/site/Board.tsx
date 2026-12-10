"use client";

import { useMemo, useState } from "react";
import { UNDERLYINGS, type Underlying } from "@kyma/core";
import { SideChip } from "@kyma/ui";
import type { BoardMarket, HistoryDay } from "@kyma/sdk";
import { BOARD } from "@/lib/copy";
import { fmtCountdown, fmtPrice, useBoard, useHistory, useNow } from "@/lib/api";
import { Flash, RollingText } from "@/components/motion/Live";

export function Board() {
  return (
    <section id="board" data-theme="foam" className="scroll-mt-[72px] bg-foam text-ink">
      <div className="grid grid-cols-[minmax(0,1fr)] border-b hairline-soft lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <div className="px-5 pb-8 pt-16 sm:px-8 lg:border-r lg:hairline-soft lg:py-20">
          <h2 className="display text-[clamp(56px,8vw,112px)]">{BOARD.title}</h2>
          <p className="mt-6 max-w-[30rem] text-[18px] leading-snug">{BOARD.intro}</p>
        </div>
        <div className="px-0 pb-4 lg:pt-20">
          <BoardTable />
        </div>
      </div>
      <Tape />
    </section>
  );
}

export function BoardTable({ compact = false }: { compact?: boolean }) {
  const { data, isError } = useBoard();
  const now = useNow();
  const rows: (BoardMarket | null)[] = data?.markets.length ? data.markets : UNDERLYINGS.map(() => null);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <caption className="sr-only">Today's daily outcome markets</caption>
        <thead>
          <tr className="caption text-ink/60">
            {BOARD.cols.map((c, i) => (
              <th key={c} scope="col" className={`border-b hairline-soft px-4 py-3 font-normal sm:px-6 ${i >= 3 ? "text-right" : ""}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((m, i) => (
            <tr key={m?.asset ?? i} className="border-b hairline-soft transition-colors hover:bg-foam-2">
              <th scope="row" className="px-4 py-4 sm:px-6">
                {m ? (
                  <span className="flex items-baseline gap-2">
                    <span className="num text-[30px]">{m.asset}</span>
                    <span className="caption text-ink/70">daily</span>
                  </span>
                ) : (
                  <span className="skeleton block h-7 w-16" />
                )}
              </th>
              <td className="px-4 py-4 tnum sm:px-6">{m ? fmtPrice(m.targetPrice, m.asset) : <span className="skeleton block h-4 w-20" />}</td>
              <td className="px-4 py-4 tnum sm:px-6">
                {m?.markPrice ? (
                  <span className="flex items-center gap-2">
                    {fmtPrice(m.markPrice, m.asset)}
                    <span className="caption text-ink/60">
                      {m.markPrice >= m.targetPrice ? "above" : "below"}
                    </span>
                  </span>
                ) : (
                  <span className="skeleton block h-4 w-20" />
                )}
              </td>
              <PriceCell side="up" ask={m?.up.ask} multiple={m?.up.multiple} loading={!m} compact={compact} />
              <PriceCell side="down" ask={m?.down.ask} multiple={m?.down.multiple} loading={!m} compact={compact} />
              <td className="px-4 py-4 text-right tnum sm:px-6">{m ? <RollingText text={fmtCountdown(m.expiry - now)} /> : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {isError && <p className="px-6 py-3 text-sm text-ink/70">Price data is catching up. Try again in a few seconds.</p>}
    </div>
  );
}

function PriceCell({
  side,
  ask,
  multiple,
  loading,
}: {
  side: "up" | "down";
  ask?: string | null;
  multiple?: number | null;
  loading: boolean;
  compact?: boolean;
}) {
  return (
    <td className="px-4 py-4 text-right sm:px-6">
      {loading ? (
        <span className="skeleton ml-auto block h-6 w-24" />
      ) : ask ? (
        <Flash value={ask} className="inline-flex items-center gap-3">
          <SideChip side={side} size="sm" label={Number(ask).toFixed(2)} />
          <span className="num w-16 text-right text-[24px]">{multiple ? `${multiple.toFixed(2)}×` : ""}</span>
        </Flash>
      ) : (
        <span className="caption text-ink/70">No offers</span>
      )}
    </td>
  );
}

function Tape() {
  const { data, isLoading } = useHistory(30);
  const [focus, setFocus] = useState<HistoryDay | null>(null);
  const grid = useMemo(() => {
    const days = data?.days ?? [];
    const expiries = [...new Set(days.map((d) => d.expiry))].sort((a, b) => a - b).slice(-30);
    const by = new Map(days.map((d) => [`${d.asset}:${d.expiry}`, d]));
    return { expiries, by };
  }, [data]);

  const fmtDay = (e: number) => new Date((e - 86_400) * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
      <div className="px-5 py-12 sm:px-8 lg:border-r lg:hairline-soft lg:py-16">
        <h3 className="display text-[56px]">{BOARD.tapeTitle}</h3>
        <p className="caption mt-3 text-ink/60">{BOARD.tapeSub}</p>
        <p className="mt-5 max-w-[26rem] text-[16px] leading-snug">{BOARD.tapeLegend}</p>
        <div className="mt-8 min-h-[92px] border hairline-soft bg-white p-4" aria-live="polite">
          {focus ? (
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[14px] tnum">
              <span className="caption col-span-2 mb-1">
                {focus.asset} · {fmtDay(focus.expiry)} to {fmtDay(focus.expiry + 86_400)}, 06:00 UTC
              </span>
              <span className="text-ink/60">Start</span>
              <span>{fmtPrice(focus.targetPrice, focus.asset)}</span>
              <span className="text-ink/60">Settled</span>
              <span>{focus.settlePrice !== null ? fmtPrice(focus.settlePrice, focus.asset) : ""}</span>
              <span className="text-ink/60">Change</span>
              <span>
                {focus.settlePrice !== null ? `${(((focus.settlePrice - focus.targetPrice) / focus.targetPrice) * 100).toFixed(2)}%` : ""}
                {" · "}
                {focus.yesSettle === "1" ? "Up paid" : focus.yesSettle === "0" ? "Down paid" : "Split"}
              </span>
            </div>
          ) : (
            <p className="text-[14px] text-ink/60">Point at a day to see its numbers.</p>
          )}
        </div>
      </div>
      <div className="overflow-x-auto px-5 py-12 sm:px-8 lg:py-16">
        <div className="min-w-[800px]">
          {UNDERLYINGS.map((a: Underlying) => (
            <div key={a} className="grid grid-cols-[64px_1fr] items-center gap-3 py-1.5">
              <span className="caption">{a}</span>
              <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(grid.expiries.length, 30)}, minmax(0,1fr))` }}>
                {isLoading || !grid.expiries.length
                  ? Array.from({ length: 30 }, (_, i) => <span key={i} className="skeleton aspect-square" />)
                  : grid.expiries.map((e) => {
                      const d = grid.by.get(`${a}:${e}`);
                      const up = d?.yesSettle === "1";
                      const down = d?.yesSettle === "0";
                      return (
                        <button
                          key={e}
                          type="button"
                          className={`aspect-square border ${up ? "border-ink bg-ink" : down ? "border-ink/70 bg-transparent" : "border-dashed border-ink/25"} focus-visible:outline-offset-1`}
                          aria-label={d ? `${a} ${fmtDay(e)}: ${up ? "closed up" : down ? "closed down" : "split"}` : `${a} ${fmtDay(e)}: no data`}
                          onMouseEnter={() => d && setFocus(d)}
                          onFocus={() => d && setFocus(d)}
                        />
                      );
                    })}
              </div>
            </div>
          ))}
          <div className="grid grid-cols-[64px_1fr] gap-3 pt-3">
            <span />
            <div className="caption flex justify-between text-ink/70">
              <span>{grid.expiries[0] ? fmtDay(grid.expiries[0]) : ""}</span>
              <span>{grid.expiries.length ? fmtDay(grid.expiries[grid.expiries.length - 1]!) : ""}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
