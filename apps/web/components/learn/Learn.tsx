"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { DEFAULT_PARAMS, estimateStreak, runStreak, ONE8 } from "@kyma/core";
import { ArrowIcon, SideChip } from "@kyma/ui";
import { FiveLegsMark, type LegVisual } from "@/components/mark/FiveLegsMark";
import { fmtCountdown, fmtPrice, useBoard, useNow } from "@/lib/api";

const LESSONS = [
  { id: "question", title: "One question a day" },
  { id: "price", title: "Price is the chance" },
  { id: "sides", title: "Up and Down" },
  { id: "streak", title: "A streak chains your calls" },
  { id: "bank", title: "Bank keeps part of each win" },
  { id: "costs", title: "What it costs" },
  { id: "sell", title: "Selling before the end" },
  { id: "risks", title: "What can go wrong" },
  { id: "check", title: "Check yourself" },
] as const;

const usd = (v6: bigint) => (Number(v6) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const P = DEFAULT_PARAMS;
const base = { openFeeBps: P.openFeeBps, settleFeeBps: P.settleFeeEstBps, lot8: P.lot8 };

export function Learn() {
  return (
    <>
      <section data-theme="cy" className="border-b hairline bg-cy px-5 pb-12 pt-28 text-ink sm:px-8 lg:pb-16 lg:pt-32">
        <p className="caption text-ink/70">Beginner guide</p>
        <h1 className="display mt-3 text-[clamp(64px,12vw,140px)]">Start here</h1>
        <p className="mt-6 max-w-[38rem] text-[20px] leading-snug lg:text-[24px]">
          Kyma in nine short lessons, for people who have never traded. No wallet needed to read it, and the numbers use the same math as the app.
        </p>
      </section>
      <div data-theme="foam" className="grid grid-cols-[minmax(0,1fr)] bg-foam text-ink lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav aria-label="Lessons" className="hidden border-r border-[var(--line-soft)] lg:block">
          <ol className="sticky top-[72px] grid gap-0.5 p-6">
            {LESSONS.map((l, i) => (
              <li key={l.id}>
                <a href={`#${l.id}`} className="flex gap-3 py-1.5 text-[15px] text-ink/75 hover:text-ink">
                  <span className="caption w-5 pt-[3px] text-ink/70">{i + 1}</span>
                  {l.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="min-w-0">
          <Lesson n={1}>
            <p>
              Every day at 06:00 UTC, Hyperliquid opens one market for each of four coins: BTC, ETH, HYPE and SOL. Each market asks a single question:
            </p>
            <p className="my-4 border-l-2 border-ink pl-4 text-[20px] leading-snug">
              At 06:00 UTC tomorrow, will the price be at or above where it started today?
            </p>
            <p>That is all you predict. Not how far it moves, only which side of the start it ends on.</p>
            <LiveQuestion />
          </Lesson>

          <Lesson n={2}>
            <p>
              Each answer is sold as shares. A share costs between 0 and 1 USDC. If your answer is right, every share pays exactly 1 USDC. If it is wrong,
              it pays nothing.
            </p>
            <p className="mt-3">
              So the price is roughly how likely the market thinks that answer is. A cheap answer pays more because fewer people expect it.
            </p>
            <PriceToy />
          </Lesson>

          <Lesson n={3}>
            <p>Every market has two sides. Kyma shows them the same way everywhere:</p>
            <div className="my-4 grid gap-3 sm:grid-cols-2">
              <div className="border border-[var(--line-soft)] bg-white p-4">
                <SideChip side="up" />
                <p className="mt-3 text-[15px] leading-snug">Wins if the price at 06:00 UTC tomorrow is at or above the start.</p>
              </div>
              <div className="border border-[var(--line-soft)] bg-white p-4">
                <SideChip side="down" />
                <p className="mt-3 text-[15px] leading-snug">Wins if the price ends below the start.</p>
              </div>
            </div>
            <p>
              Exactly one side wins each day. Up and Down prices add up to about 1: if Up costs 0.60, Down costs about 0.40. Kyma never takes the other side of
              your call; you buy from other traders on Hyperliquid.
            </p>
          </Lesson>

          <Lesson n={4}>
            <p>
              On Kyma you pick two to five calls, one per day. Each call is a leg. You pay once, at the start. When a leg wins, all of its payout buys the next
              leg automatically at 06:00 UTC. If every leg wins, your money multiplies again and again. One miss ends the streak.
            </p>
            <StreakToy />
          </Lesson>

          <Lesson n={5}>
            <p>
              Let it ride means every win goes into the next leg. Bank lets you keep a part of every win aside as USDC. Banked money no longer rides, so a
              later miss can&apos;t take it, and it is paid to you whatever happens next. The price of that safety is a smaller top payout.
            </p>
            <BankTable />
          </Lesson>

          <Lesson n={6}>
            <ul className="grid gap-3">
              <li>
                <strong>Kyma fee, 1% of your stake</strong>, once, when you open. 20 USDC in means 0.20 USDC fee.
              </li>
              <li>
                <strong>HyperCore settlement fee</strong>, about 0.14% of what a winning leg pays, taken by Hyperliquid when the market settles.
              </li>
              <li>
                <strong>Network fees</strong> for your transactions, shown by your wallet before you sign.
              </li>
              <li>
                <strong>Relay fee</strong> when you pay from Elysium, read from Relay&apos;s own quote. Usually a few cents.
              </li>
            </ul>
            <p className="mt-3">Buying a leg has no extra Kyma fee. The app shows every fee in the ticket before you open.</p>
          </Lesson>

          <Lesson n={7}>
            <p>
              Your streak is a token in your wallet on Elysium. You can hold it to the end, or list it on the Kyma market at a price you choose. If someone
              buys it, they ride the remaining legs and get the payout instead of you.
            </p>
            <p className="mt-3">
              Buyers see an implied multiplier: what they get if every remaining leg wins, compared with the price you ask. A listing closes by itself if the
              streak changes, so nobody buys an old state by accident.
            </p>
          </Lesson>

          <Lesson n={8}>
            <ul className="grid gap-3">
              <li>
                <strong>You can lose your whole stake.</strong> One wrong call ends the streak. Only what you banked is kept.
              </li>
              <li>
                <strong>Later prices are estimates.</strong> Legs after the first are bought at the market price on their day, which you can&apos;t know in
                advance. The app marks those numbers est.
              </li>
              <li>
                <strong>Thin markets.</strong> If not enough shares can be bought at a fair price during the first hour, the streak closes and pays out what it
                holds.
              </li>
              <li>
                <strong>Software risk.</strong> Kyma runs on smart contracts that have had no external audit. Bugs are possible.
              </li>
              <li>
                <strong>Payouts take minutes, not seconds.</strong> A payout travels from HyperEVM to Elysium before you can redeem it.
              </li>
            </ul>
            <p className="mt-3">
              Start small. Use money you can afford to lose. Kyma is software, not financial advice.{" "}
              <Link href="/docs/risks" className="text-sea underline underline-offset-4">
                All risks in the docs
              </Link>
            </p>
          </Lesson>

          <Lesson n={9}>
            <Quiz />
          </Lesson>

          <section className="border-t border-[var(--line-soft)] px-5 py-14 sm:px-10 lg:px-14">
            <h2 className="display text-[48px] sm:text-[64px]">Try it</h2>
            <p className="mt-4 max-w-[36rem] text-[17px] leading-snug">
              Open the builder and put a streak together. The guide inside the app points at each part of the screen, and you can open it again with the Guide
              button.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/app?tour=1" className="btn btn-primary min-w-56">
                Open the builder with the guide
                <ArrowIcon />
              </Link>
              <Link href="/docs" className="btn btn-secondary min-w-40">
                Read the docs
                <ArrowIcon />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function Lesson({ n, children }: { n: number; children: React.ReactNode }) {
  const l = LESSONS[n - 1]!;
  return (
    <section id={l.id} className="scroll-mt-[72px] border-b border-[var(--line-soft)] px-5 py-12 sm:px-10 lg:px-14 lg:py-16" aria-labelledby={`${l.id}-t`}>
      <div className="max-w-[44rem] text-[17px] leading-relaxed">
        <p className="num text-[22px] text-ink/60" aria-hidden>
          {String(n).padStart(2, "0")}
        </p>
        <h2 id={`${l.id}-t`} className="display mb-5 mt-1 text-[40px] sm:text-[52px]">
          {l.title}
        </h2>
        {children}
      </div>
    </section>
  );
}

function LiveQuestion() {
  const { data } = useBoard();
  const now = useNow();
  const m = data?.markets.find((x) => x.asset === "BTC");
  return (
    <div className="mt-6 border border-ink bg-white p-5">
      <p className="caption text-ink/60">Right now, live</p>
      {m ? (
        <>
          <p className="mt-2 text-[18px] leading-snug">
            BTC started today at <strong className="tnum">{fmtPrice(m.targetPrice, "BTC")}</strong>
            {m.markPrice ? (
              <>
                {" "}
                and is <strong className="tnum">{fmtPrice(m.markPrice, "BTC")}</strong> now, {m.markPrice >= m.targetPrice ? "above" : "below"} the start
              </>
            ) : null}
            .
          </p>
          <p className="mt-2 text-[15px] text-ink/70">
            The question settles in <span className="tnum">{fmtCountdown(m.expiry - now)}</span>. Up costs {m.up.ask ? Number(m.up.ask).toFixed(2) : "n/a"}, Down
            costs {m.down.ask ? Number(m.down.ask).toFixed(2) : "n/a"}.
          </p>
        </>
      ) : (
        <span className="skeleton mt-3 block h-12" />
      )}
    </div>
  );
}

function PriceToy() {
  const [p, setP] = useState(0.5);
  const spend = 10;
  const shares = Math.floor(spend / p);
  const cost = shares * p;
  return (
    <div className="mt-6 border border-ink bg-white p-5">
      <label className="caption flex justify-between text-ink/60" htmlFor="price-toy">
        <span>Price of one share</span>
        <span className="tnum text-ink">{p.toFixed(2)} USDC</span>
      </label>
      <input
        id="price-toy"
        type="range"
        min={0.1}
        max={0.9}
        step={0.01}
        value={p}
        onChange={(e) => setP(Number(e.target.value))}
        className="mt-3 w-full accent-[#0A0A0B]"
      />
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[15px] sm:grid-cols-4">
        <div>
          <dt className="caption text-ink/60">Market thinks</dt>
          <dd className="num text-[32px]">{Math.round(p * 100)}%</dd>
        </div>
        <div>
          <dt className="caption text-ink/60">With {spend} USDC</dt>
          <dd className="text-[17px] font-semibold tnum">{shares} shares</dd>
          <dd className="text-[13px] text-ink/60 tnum">costs {cost.toFixed(2)}</dd>
        </div>
        <div>
          <dt className="caption text-ink/60">If right</dt>
          <dd className="text-[17px] font-semibold tnum">{shares.toFixed(2)} USDC</dd>
        </div>
        <div>
          <dt className="caption text-ink/60">Multiple</dt>
          <dd className="num text-[32px]">{(1 / p).toFixed(2)}×</dd>
        </div>
      </dl>
      <p className="mt-3 text-[14px] text-ink/65">If wrong, the {shares} shares pay 0 and the {cost.toFixed(2)} USDC is gone.</p>
    </div>
  );
}

function StreakToy() {
  const legsN = 3;
  const px = 50_000_000n; // 0.50
  const stake6 = 20_000_000n;
  const [day, setDay] = useState(0); // 0 = before day 1
  const [missOn, setMissOn] = useState<number | null>(null);
  const run = useMemo(() => {
    const legs = Array.from({ length: legsN }, (_, i) => ({ px8: px, sf8: missOn === i + 1 ? 0n : ONE8 }));
    return runStreak({ ...base, stake6, bankBps: 0n }, legs);
  }, [missOn]);
  const shown = Math.min(day, run.rows.length);
  const ended = run.status === "busted" && day >= (run.bustedOn ?? 99);
  const visuals: LegVisual[] = Array.from({ length: 5 }, (_, i) => {
    if (i >= legsN) return "void";
    const r = run.rows[i];
    if (i < shown && r) return r.result === "miss" ? "miss" : "hit";
    if (ended) return "void";
    return i === shown ? "live" : "next";
  });
  const finished = shown >= run.rows.length;
  return (
    <div className="mt-6 border border-ink bg-white">
      <div className="grid gap-5 p-5 sm:grid-cols-[140px_1fr]">
        <FiveLegsMark legs={visuals} liveLevel={0.35} dimVoid playKey={`${day}-${missOn}`} stepMs={420} className="mx-auto h-auto w-28 sm:w-full" />
        <div className="min-w-0">
          <p className="caption text-ink/60">Example: 20 USDC, three Up calls at 0.50 each</p>
          <ol className="mt-3 grid gap-2 text-[15px]">
            <li className="flex justify-between gap-3">
              <span>Open: stake 20.00, Kyma fee {usd(run.fee6)}</span>
              <span className="tnum">{usd(run.rows[0]!.capital6)} rides</span>
            </li>
            {run.rows.map((r, i) => (
              <li key={r.index} className={`flex justify-between gap-3 ${i < shown ? "" : "text-ink/60"}`}>
                <span>
                  Day {r.index}: buys {(Number(r.shares8) / 1e8).toFixed(0)} shares at 0.50
                  {i < shown ? (r.result === "miss" ? ", missed" : ", hit") : ""}
                </span>
                <span className="tnum">{i < shown ? (r.result === "miss" ? "0.00" : usd(r.payout6)) : ""}</span>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-[17px] font-semibold" aria-live="polite">
            {!finished && !ended
              ? day === 0
                ? "Press Next day to settle day 1."
                : `After day ${shown}: ${usd(run.rows[shown - 1]!.payout6)} USDC rolls into day ${shown + 1}.`
              : run.status === "busted"
                ? `Day ${run.bustedOn} missed. The stake is lost${run.value6 > 0n ? `; only ${usd(run.value6)} USDC of change from buying whole shares is left` : ""}.`
                : `All three hit: ${usd(run.value6)} USDC from 20, about ${(Number(run.value6) / 20e6).toFixed(2)}×.`}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-[var(--line-soft)] p-4">
        <button type="button" className="btn btn-primary h-10" disabled={finished || ended} onClick={() => setDay((d) => d + 1)}>
          Next day
          <ArrowIcon />
        </button>
        <button type="button" className="btn btn-secondary h-10" onClick={() => setDay(0)}>
          Start over
        </button>
        <button
          type="button"
          className="chip h-10"
          aria-pressed={missOn === 2}
          onClick={() => {
            setMissOn((m) => (m === 2 ? null : 2));
            setDay(0);
          }}
        >
          Make day 2 miss
        </button>
      </div>
    </div>
  );
}

function BankTable() {
  const rows = useMemo(
    () =>
      [0n, 2_500n, 5_000n].map((bankBps) => {
        const e = estimateStreak({ ...base, stake6: 20_000_000n, bankBps }, [50_000_000n, 50_000_000n, 50_000_000n]);
        return { bankBps, all: e.ifAllHit6, missLast: e.ifMissAt6[2]!, missSecond: e.ifMissAt6[1]! };
      }),
    [],
  );
  const label = (b: bigint) => (b === 0n ? "Let it ride" : b === 2_500n ? "Bank 25%" : "Bank half");
  return (
    <div className="mt-6 overflow-x-auto border border-ink bg-white">
      <table className="w-full min-w-[520px] text-[15px]">
        <caption className="caption p-4 text-left text-ink/60">20 USDC, three calls at 0.50. What you end with. Cents under Let it ride are change from buying whole shares.</caption>
        <thead>
          <tr className="caption border-t border-[var(--line-soft)] text-ink/60">
            <th scope="col" className="px-4 py-2 text-left font-normal">
              Bank
            </th>
            <th scope="col" className="px-4 py-2 text-right font-normal">
              All three hit
            </th>
            <th scope="col" className="px-4 py-2 text-right font-normal">
              Day 2 misses
            </th>
            <th scope="col" className="px-4 py-2 text-right font-normal">
              Day 3 misses
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={String(r.bankBps)} className="border-t border-[var(--line-soft)]">
              <th scope="row" className="px-4 py-2.5 text-left font-semibold">
                {label(r.bankBps)}
              </th>
              <td className="px-4 py-2.5 text-right tnum">{usd(r.all)}</td>
              <td className="px-4 py-2.5 text-right tnum">{usd(r.missSecond)}</td>
              <td className="px-4 py-2.5 text-right tnum">{usd(r.missLast)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const QUESTIONS = [
  {
    q: "You buy Up at 0.40. At 06:00 UTC tomorrow the price is above the start. What does each share pay?",
    options: ["1 USDC", "0.40 USDC", "Nothing"],
    right: 0,
    why: "A winning share always pays 1 USDC, whatever you paid for it. That is why a 0.40 share is a 2.50× call.",
  },
  {
    q: "Your three-leg streak hits on day 1 and misses on day 2. You chose Let it ride. What do you get?",
    options: ["Your stake back", "The day 1 winnings", "Nothing"],
    right: 2,
    why: "With Let it ride, all of day 1's payout went into day 2. When day 2 missed, those shares paid 0. At most a few cents of change from buying whole shares are left. Banking part of each win is how you keep something.",
  },
  {
    q: "What does Bank half do?",
    options: ["Halves your stake", "Keeps half of each win aside, safe from later legs", "Pays half now and half tomorrow"],
    right: 1,
    why: "Half of every win, except the last, stops riding and is kept as USDC for you. Fewer shares ride, so the top payout is smaller.",
  },
] as const;

function Quiz() {
  const [answers, setAnswers] = useState<(number | null)[]>(QUESTIONS.map(() => null));
  const score = answers.filter((a, i) => a === QUESTIONS[i]!.right).length;
  const done = answers.every((a) => a !== null);
  return (
    <div>
      <p>Three questions. Pick an answer to see why it is right or wrong.</p>
      <ol className="mt-6 grid gap-6">
        {QUESTIONS.map((qq, i) => {
          const a = answers[i];
          return (
            <li key={i} className="border border-ink bg-white p-5">
              <fieldset>
                <legend className="text-[17px] font-semibold leading-snug">
                  {i + 1}. {qq.q}
                </legend>
                <div className="mt-4 grid gap-2">
                  {qq.options.map((o, k) => {
                    const picked = a === k;
                    const right = k === qq.right;
                    return (
                      <button
                        key={o}
                        type="button"
                        aria-pressed={picked}
                        onClick={() => setAnswers((as) => as.map((x, j) => (j === i ? k : x)))}
                        className={`flex items-center justify-between border px-4 py-3 text-left text-[15px] ${
                          picked ? (right ? "border-ink bg-ink text-cy" : "border-miss bg-white") : "border-[var(--line-soft)] hover:border-ink"
                        }`}
                      >
                        {o}
                        {picked && <span className="caption">{right ? "Right" : "Not quite"}</span>}
                      </button>
                    );
                  })}
                </div>
                {a !== null && (
                  <p className="mt-3 text-[15px] leading-snug text-ink/80" aria-live="polite">
                    {qq.why}
                  </p>
                )}
              </fieldset>
            </li>
          );
        })}
      </ol>
      {done && (
        <p className="mt-6 text-[18px] font-semibold" role="status">
          {score === 3 ? "Three out of three. You know how a streak works." : `${score} out of 3. Read the explanations above, then try again.`}
        </p>
      )}
    </div>
  );
}
