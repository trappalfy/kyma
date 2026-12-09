"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import type { SampleStreakResponse, StreakDto } from "@kyma/sdk";
import { ArrowIcon } from "@kyma/ui";
import { APP } from "@/lib/copy";
import { CONTRACTS_LIVE } from "@/lib/env";
import { useSampleStreak, useStreaks } from "@/lib/api";
import { listStreak, moveToHyperCore, redeemStreak } from "@/lib/elysium-actions";
import { StreakCard } from "./StreakCard";

/** A real past streak (BTC Up over the last settled days), shown only as a labelled example of how a card reads. */
function exampleFrom(s: SampleStreakResponse): StreakDto {
  const legs = s.cells.slice(0, 5).map((c, i) => ({
    index: i + 1,
    asset: s.asset,
    side: s.side,
    outcome: c.outcome,
    expiry: c.expiry,
    px: c.px,
    shares: null,
    result: c.state === "void" ? null : c.state,
  }));
  const status = s.status === "won" ? "Won" : s.status === "busted" ? "Busted" : s.status === "closed" ? "Closed" : "Live";
  return {
    id: "example",
    owner: "",
    account: "",
    status,
    stake: "100",
    bankBps: 0,
    legs,
    currentLeg: 0,
    value: (s.multiple * 100).toFixed(2),
    banked: "0",
    payout: null,
    updateNonce: 0,
    openedAt: 0,
    updatedAt: 0,
  };
}

export function MyStreaks() {
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const q = useStreaks(CONTRACTS_LIVE ? address : undefined);
  const sample = useSampleStreak("BTC", "up");
  const example = useMemo(() => (sample.data ? exampleFrom(sample.data) : null), [sample.data]);
  const streaks = q.data?.streaks ?? [];
  const showEmpty = !CONTRACTS_LIVE || !isConnected || (q.isSuccess && streaks.length === 0);

  return (
    <div className="px-4 py-6 sm:px-6 lg:py-8">
      <h1 className="display text-[44px] sm:text-[60px]">{APP.tabs[1]}</h1>
      <p className="mt-3 max-w-[40rem] text-[15px] leading-snug text-ink/75">
        Every streak you hold, with its legs, what it is worth now and its own HyperCore account. A streak is a token in your wallet on Elysium.
      </p>

      {showEmpty ? (
        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="border border-[var(--line-soft)] bg-white p-5">
            <h2 className="text-[19px] font-semibold">
              {!CONTRACTS_LIVE ? "No streaks yet" : !isConnected ? "Connect to see your streaks" : "You have no streaks yet"}
            </h2>
            <p className="mt-2 text-[15px] leading-snug text-ink/75">
              {!CONTRACTS_LIVE
                ? "Kyma's contracts are not on mainnet yet, so no one holds a streak. You can still build one and run the preview to see every step."
                : !isConnected
                  ? "Your streaks are read from your wallet address on Elysium."
                  : "Build one: pick two to five calls, set a stake and open it."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {CONTRACTS_LIVE && !isConnected ? (
                <button type="button" className="btn btn-primary" onClick={() => openConnectModal?.()}>
                  {APP.connect}
                  <ArrowIcon />
                </button>
              ) : (
                <Link href="/app" className="btn btn-primary">
                  Build a streak
                  <ArrowIcon />
                </Link>
              )}
              <Link href="/learn" className="btn btn-secondary">
                How streaks work
                <ArrowIcon />
              </Link>
            </div>
          </div>
          <div>
            <h2 className="caption text-ink/60">How a card reads</h2>
            <p className="mt-2 text-[14px] leading-snug text-ink/70">
              Example from real settled days of BTC Up, from 100 USDC. Not a holding: it shows what each part of a card means.
            </p>
            <div className="mt-3">
              {example ? (
                <StreakCard
                  s={example}
                  example
                  tour={{ card: "streak-card", actions: "streak-actions" }}
                  actions={
                    <>
                      <button type="button" className="btn btn-secondary h-10" disabled title="Example">
                        {APP.listForSale}
                      </button>
                      <button type="button" className="btn btn-secondary h-10" disabled title="Example">
                        {APP.redeem}
                      </button>
                      <button type="button" className="btn btn-secondary h-10" disabled title="Example">
                        {APP.moveToCore}
                      </button>
                    </>
                  }
                />
              ) : sample.isError ? (
                <p className="border border-dashed border-ink/25 p-4 text-[14px] text-ink/60">The example appears once price history has loaded.</p>
              ) : (
                <div className="skeleton h-[230px]" />
              )}
            </div>
          </div>
        </div>
      ) : q.isLoading ? (
        <div className="mt-8 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {[0, 1].map((i) => (
            <div key={i} className="skeleton h-[230px]" />
          ))}
        </div>
      ) : (
        <div className="mt-8 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {streaks.map((s, i) => (
            <StreakCard
              key={s.id}
              s={s}
              tour={i === 0 ? { card: "streak-card", actions: "streak-actions" } : undefined}
              actions={<StreakActions s={s} />}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function StreakActions({ s }: { s: StreakDto }) {
  const [listing, setListing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setMsg(/user rejected|denied/i.test(m) ? "You cancelled in your wallet. Nothing was sent." : m.split("\n")[0]!.slice(0, 200));
    } finally {
      setBusy(false);
    }
  };
  const live = s.status === "Live" || s.status === "Rolling" || s.status === "Pending";
  return (
    <div className="grid w-full gap-2">
      <div className="flex flex-wrap gap-2">
        {live && (
          <button type="button" className="btn btn-secondary h-10" onClick={() => setListing((v) => !v)} aria-expanded={listing}>
            {APP.listForSale}
          </button>
        )}
        {s.status === "Paid" && (
          <button type="button" className="btn btn-primary h-10" disabled={busy} onClick={() => run(() => redeemStreak(BigInt(s.id)), "Redeemed. The USDC is in your wallet on Elysium.")}>
            {APP.redeem}
            <ArrowIcon />
          </button>
        )}
        {s.status === "Redeemed" && s.payout && (
          <button
            type="button"
            className="btn btn-secondary h-10"
            disabled={busy}
            onClick={() => run(() => moveToHyperCore(BigInt(Math.floor(Number(s.payout) * 1e6))), "Sent with Relay. It reaches HyperCore in a few seconds.")}
          >
            {APP.moveToCore}
          </button>
        )}
        {!live && s.status !== "Paid" && s.status !== "Redeemed" && <p className="text-[14px] text-ink/65">{APP.payoutOnWay}</p>}
      </div>
      {listing && <ListForm s={s} onDone={(m) => (setListing(false), setMsg(m))} />}
      {msg && (
        <p className="text-[14px]" role="status">
          {msg}
        </p>
      )}
    </div>
  );
}

function ListForm({ s, onDone }: { s: StreakDto; onDone: (msg: string) => void }) {
  const [price, setPrice] = useState(Number(s.value).toFixed(2));
  const [days, setDays] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const valid = /^\d+(\.\d{0,6})?$/.test(price) && Number(price) > 0;
  return (
    <form
      className="grid gap-3 border border-[var(--line-soft)] p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setBusy(true);
        setErr(null);
        try {
          await listStreak(BigInt(s.id), BigInt(Math.round(Number(price) * 1e6)), Math.floor(Date.now() / 1000) + days * 86_400);
          onDone("Listed. Buyers see it on the Market tab.");
        } catch (er) {
          const m = er instanceof Error ? er.message : String(er);
          setErr(/user rejected|denied/i.test(m) ? "You cancelled in your wallet. Nothing was sent." : m.split("\n")[0]!.slice(0, 200));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="grid gap-1">
        <span className="caption text-ink/60">{APP.price}, USDC</span>
        <input className="field" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(",", "."))} />
      </label>
      <fieldset>
        <legend className="caption text-ink/60">{APP.listingEnds}</legend>
        <div className="mt-1 grid grid-cols-3 gap-1" role="radiogroup">
          {[1, 3, 7].map((d) => (
            <button key={d} type="button" role="radio" aria-checked={days === d} className="chip h-9 justify-center" onClick={() => setDays(d)}>
              {d === 1 ? "1 day" : `${d} days`}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="text-[13px] leading-snug text-ink/60">The listing closes by itself if the streak changes before someone buys it.</p>
      <button type="submit" className="btn btn-primary h-10" disabled={!valid || busy}>
        {APP.list}
        <ArrowIcon />
      </button>
      {err && <p className="border-l-2 border-miss bg-white px-3 py-2 text-[14px]">{err}</p>}
    </form>
  );
}
