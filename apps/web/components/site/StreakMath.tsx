"use client";

import { useId, useMemo, useState } from "react";
import { DEFAULT_PARAMS, estimateStreak, formatUsdc, multiplier, parseFixed } from "@kyma/core";
import { MATH } from "@/lib/copy";

/** S5 (cyan): calculator on packages/core, the same math the contract uses. */
export function StreakMath() {
  const id = useId();
  const [stake, setStake] = useState("100");
  const [calls, setCalls] = useState(3);
  const [price, setPrice] = useState(0.5);
  const [bank, setBank] = useState<0 | 2500 | 5000>(0);

  const est = useMemo(() => {
    let stake6: bigint;
    try {
      stake6 = parseFixed(stake || "0", 6);
    } catch {
      return null;
    }
    if (stake6 <= 0n || stake6 > 10_000_000_000_000n) return null;
    const px8 = BigInt(Math.round(price * 1e8));
    const e = estimateStreak(
      {
        stake6,
        openFeeBps: DEFAULT_PARAMS.openFeeBps,
        bankBps: BigInt(bank),
        settleFeeBps: DEFAULT_PARAMS.settleFeeEstBps,
        lot8: DEFAULT_PARAMS.lot8,
      },
      Array.from({ length: calls }, () => px8),
    );
    return { ...e, stake6 };
  }, [stake, calls, price, bank]);

  return (
    <section id="math" data-theme="cy" className="scroll-mt-[72px] border-t hairline bg-cy text-ink">
      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <div className="border-b hairline px-5 py-16 sm:px-8 lg:border-b-0 lg:border-r lg:py-24">
          <h2 className="display text-[clamp(56px,8vw,112px)]">{MATH.title}</h2>
          <form className="mt-10 grid gap-7" onSubmit={(e) => e.preventDefault()}>
            <label className="grid gap-2" htmlFor={`${id}-stake`}>
              <span className="caption">{MATH.fields[0]}, USDC</span>
              <input
                id={`${id}-stake`}
                className="field bg-foam text-[20px]"
                inputMode="decimal"
                value={stake}
                onChange={(e) => setStake(e.target.value.replace(/[^\d.]/g, ""))}
              />
            </label>
            <fieldset className="grid gap-2">
              <legend className="caption mb-2">{MATH.fields[1]}</legend>
              <div className="grid grid-cols-4 border border-ink">
                {[2, 3, 4, 5].map((n) => (
                  <button
                    type="button"
                    key={n}
                    role="radio"
                    aria-checked={calls === n}
                    onClick={() => setCalls(n)}
                    className={`num h-12 border-r border-ink text-[24px] last:border-r-0 ${calls === n ? "bg-ink text-cy" : "hover:bg-cy-press"}`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="grid gap-2" htmlFor={`${id}-px`}>
              <span className="flex justify-between">
                <span className="caption">{MATH.fields[2]}</span>
                <span className="caption tnum">
                  {price.toFixed(2)} · pays {(1 / price).toFixed(2)}×
                </span>
              </span>
              <input
                id={`${id}-px`}
                type="range"
                min={0.1}
                max={0.85}
                step={0.01}
                value={price}
                onChange={(e) => setPrice(Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-[var(--ink)]"
                aria-valuetext={`${price.toFixed(2)} USDC per share`}
              />
              <span className="caption flex justify-between text-ink/60">
                <span>0.10</span>
                <span>0.85</span>
              </span>
            </label>
            <fieldset className="grid gap-2">
              <legend className="caption mb-2">{MATH.fields[3]}</legend>
              <div className="grid grid-cols-3 border border-ink">
                {(
                  [
                    [0, "Let it ride"],
                    [2500, "Bank 25%"],
                    [5000, "Bank half"],
                  ] as const
                ).map(([v, l]) => (
                  <button
                    type="button"
                    key={v}
                    role="radio"
                    aria-checked={bank === v}
                    onClick={() => setBank(v)}
                    className={`h-12 border-r border-ink text-[15px] font-medium last:border-r-0 ${bank === v ? "bg-ink text-cy" : "hover:bg-cy-press"}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </fieldset>
          </form>
        </div>

        <div className="px-5 py-16 sm:px-8 lg:px-12 lg:py-24" aria-live="polite">
          {est ? (
            <>
              <div className="border-b hairline pb-6">
                <div className="caption">{MATH.allHit}</div>
                <div className="mt-3 flex flex-wrap items-baseline gap-x-6">
                  <span className="num text-[clamp(64px,9vw,128px)]">{formatUsdc(est.ifAllHit6)}</span>
                  <span className="num text-[40px]">{multiplier(est.ifAllHit6, est.stake6).toFixed(2)}×</span>
                </div>
              </div>
              <ul className="divide-y divide-[var(--line)] border-b hairline">
                {est.ifMissAt6.map((v, i) => (
                  <li key={i} className="flex items-baseline justify-between py-3">
                    <span className="text-[16px]">{MATH.ifMiss(i + 1)}</span>
                    <span className="tnum text-[18px]">{formatUsdc(v)} USDC</span>
                  </li>
                ))}
              </ul>
              <ul className="divide-y divide-[var(--line)] border-b hairline text-ink/80">
                <li className="flex justify-between py-3">
                  <span>{MATH.fee}</span>
                  <span className="tnum">{formatUsdc(est.fee6)} USDC</span>
                </li>
                <li className="flex justify-between py-3">
                  <span>{MATH.settleFee}</span>
                  <span className="tnum">{formatUsdc(est.settleFees6)} USDC</span>
                </li>
              </ul>
              <p className="mt-6 max-w-[36rem] text-[15px] text-ink/75">{MATH.note}</p>
              <p className="mt-3 max-w-[36rem] text-[17px] font-semibold">{MATH.risk}</p>
            </>
          ) : (
            <p className="text-[17px]">Enter a stake to see the numbers.</p>
          )}
        </div>
      </div>
    </section>
  );
}
