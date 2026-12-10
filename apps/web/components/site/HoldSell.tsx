"use client";

import { HOLD } from "@/lib/copy";
import { useLongestSample } from "@/lib/api";
import { TokenArt, type TokenLeg } from "@/components/mark/TokenArt";
import { SideChip } from "@kyma/ui";

/** S6 (foam): the streak token and how it looks on the market. Built from the real replay of the longest run of the last five days, labeled as a preview. */
export function HoldSell() {
  const data = useLongestSample();
  const call = data ? `${data.asset} ${data.side === "up" ? "Up" : "Down"}` : "";
  const cells = data?.cells ?? [];
  // show the replay paused after leg 3: two settled, third live, two ahead
  const legs: TokenLeg[] = [0, 1, 2, 3, 4].map((i) => {
    if (!cells[i]) return "next";
    if (i < 2) return cells[i]!.state === "miss" ? "miss" : "hit";
    if (i === 2) return cells[0]!.state === "miss" || cells[1]!.state === "miss" ? "next" : "live";
    return "next";
  });
  const m2 = cells.slice(0, 2).reduce((m, c) => m * (c.state === "miss" ? 0 : c.legMultiple), 1);
  const ifHits = cells[2] ? m2 * cells[2].legMultiple : null;

  return (
    <section data-theme="foam" className="border-t hairline-soft bg-foam text-ink">
      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <div className="px-5 py-16 sm:px-8 lg:border-r lg:hairline-soft lg:py-24">
          <h2 className="display text-[clamp(56px,8vw,112px)]">
            {HOLD.title.map((t) => (
              <span key={t} className="block">
                {t}
              </span>
            ))}
          </h2>
          <div className="mt-10 grid max-w-[30rem] gap-5 text-[18px] leading-snug">
            <p>{HOLD.p1}</p>
            <p>{HOLD.p2}</p>
          </div>
        </div>
        <div className="grid gap-6 px-5 py-16 sm:grid-cols-2 sm:px-8 lg:px-12 lg:py-24">
          <figure className="border border-ink bg-white">
            <TokenArt legs={legs} liveLevel={0.45} label={`KYMA · STREAK PREVIEW · ${m2.toFixed(2)}×`} className="block w-full" />
            <figcaption className="caption border-t border-ink px-4 py-3 text-ink/70">{data ? `Token preview, from the last ${call} daily markets` : "Token preview"}</figcaption>
          </figure>
          <div className="flex flex-col border border-ink bg-white">
            <div className="caption border-b border-ink px-4 py-3">Listing on the Kyma market</div>
            <dl className="grid flex-1 grid-cols-2 gap-y-4 px-4 py-5 text-[15px]">
              <dt className="text-ink/60">Legs</dt>
              <dd className="flex flex-wrap justify-end gap-1">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span
                    key={i}
                    className={`h-5 w-5 border ${legs[i] === "hit" ? "border-ink bg-ink" : legs[i] === "miss" ? "border-miss" : legs[i] === "live" ? "border-ink bg-[linear-gradient(to_top,var(--ink)_45%,transparent_45%)]" : "border-ink/40"}`}
                    role="img"
                    aria-label={`Leg ${i + 1}: ${legs[i]}`}
                  />
                ))}
              </dd>
              <dt className="text-ink/60">Current leg</dt>
              <dd className="flex justify-end">
                {data && <SideChip side={data.side} size="sm" label={call} />}
              </dd>
              <dt className="text-ink/60">Legs left</dt>
              <dd className="text-right tnum">3</dd>
              <dt className="text-ink/60">Value, est.</dt>
              <dd className="text-right tnum">{data ? `${m2.toFixed(2)}× stake` : ""}</dd>
              <dt className="text-ink/60">If leg 3 hits</dt>
              <dd className="text-right tnum">{ifHits ? `${ifHits.toFixed(2)}×` : ""}</dd>
              <dt className="text-ink/60">Price</dt>
              <dd className="text-right">Set by the seller</dd>
            </dl>
            <p className="caption border-t border-ink px-4 py-3 text-ink/60">Implied multiplier = payout if every leg left hits, over the listing price</p>
          </div>
        </div>
      </div>
    </section>
  );
}
