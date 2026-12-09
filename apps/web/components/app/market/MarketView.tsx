"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { UNDERLYINGS, type Underlying } from "@kyma/core";
import type { ListingDto } from "@kyma/sdk";
import { ArrowIcon, SideChip } from "@kyma/ui";
import { APP, ERRORS } from "@/lib/copy";
import { CONTRACTS_LIVE } from "@/lib/env";
import { shortAddr, useBoard, useListings, useNow } from "@/lib/api";
import { currentLeg, impliedFor, payoutIfAllHit } from "@/lib/market";
import { buyListing, cancelListing } from "@/lib/elysium-actions";
import { TokenArt } from "@/components/mark/TokenArt";
import { Term } from "@/components/app/Term";
import { tokenLegs, legsLeft } from "@/components/app/streaks/StreakCard";

type Sort = "price" | "implied" | "newest";

export function MarketView() {
  const { address } = useAccount();
  const { data: board } = useBoard();
  const q = useListings();
  const now = useNow(10_000);
  const [tab, setTab] = useState<"all" | "mine">("all");
  const [asset, setAsset] = useState<Underlying | "all">("all");
  const [left, setLeft] = useState<number | "any">("any");
  const [sort, setSort] = useState<Sort>("implied");

  const listings = useMemo(() => {
    let ls = (q.data?.listings ?? []).filter((l) => l.expiry > now && l.streak);
    if (tab === "mine") ls = ls.filter((l) => address && l.seller.toLowerCase() === address.toLowerCase());
    if (asset !== "all") ls = ls.filter((l) => l.streak && currentLeg(l.streak)?.asset === asset);
    if (left !== "any") ls = ls.filter((l) => l.streak && legsLeft(l.streak) === left);
    const key = (l: ListingDto) => (sort === "price" ? Number(l.price) : sort === "implied" ? -(impliedFor(l, board) ?? 0) : -l.createdAt);
    return [...ls].sort((a, b) => key(a) - key(b));
  }, [q.data, tab, address, asset, left, sort, board, now]);

  return (
    <div className="px-4 py-6 sm:px-6 lg:py-8">
      <h1 className="display text-[44px] sm:text-[60px]">{APP.tabs[2]}</h1>
      <p className="mt-3 max-w-[42rem] text-[15px] leading-snug text-ink/75">
        Streaks for sale before they end. Buy one and you ride its remaining legs; whoever holds the token at the end gets the payout.
      </p>

      <div className="mt-6 flex gap-0 border-b border-[var(--line-soft)]" role="tablist">
        {(["all", "mine"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`border-b-2 px-4 py-2.5 text-[15px] font-medium ${tab === t ? "border-ink" : "border-transparent text-ink/60 hover:text-ink"}`}
          >
            {t === "all" ? "All listings" : APP.yourListings}
          </button>
        ))}
      </div>

      <div data-tour="market-filters" className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
        <fieldset>
          <legend className="caption text-ink/60">Live leg</legend>
          <div className="mt-1 flex flex-wrap gap-1">
            {(["all", ...UNDERLYINGS] as const).map((a) => (
              <button key={a} type="button" aria-pressed={asset === a} onClick={() => setAsset(a)} className="chip h-9 hover:bg-foam-2 aria-pressed:hover:bg-ink">
                {a === "all" ? "All" : a}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="caption text-ink/60">{APP.legsLeft}</legend>
          <div className="mt-1 flex flex-wrap gap-1">
            {(["any", 1, 2, 3, 4] as const).map((n) => (
              <button key={n} type="button" aria-pressed={left === n} onClick={() => setLeft(n)} className="chip h-9 hover:bg-foam-2 aria-pressed:hover:bg-ink">
                {n === "any" ? "Any" : n}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="grid gap-1">
          <span className="caption text-ink/60">Sort</span>
          <select className="field h-9 w-auto pr-8 text-[14px]" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="implied">{APP.implied}</option>
            <option value="price">{APP.price}</option>
            <option value="newest">Newest</option>
          </select>
        </label>
      </div>

      <div data-tour="market-grid" className="mt-6">
        {q.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-[300px]" />
            ))}
          </div>
        ) : listings.length === 0 ? (
          <div className="border border-dashed border-ink/30 p-6">
            <h2 className="text-[19px] font-semibold">{tab === "mine" ? "You have no listings" : "No streaks for sale right now"}</h2>
            <p className="mt-2 max-w-[38rem] text-[15px] leading-snug text-ink/70">
              {!CONTRACTS_LIVE
                ? "Kyma's contracts are not on mainnet yet, so there is nothing to list or buy. When streaks exist, holders can sell them here at their own price."
                : tab === "mine"
                  ? "List a streak from My streaks: set a price and how long the listing stays open."
                  : "When a holder lists a streak, it appears here with its legs, the live leg and an implied multiplier."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href={tab === "mine" ? "/app/streaks" : "/app"} className="btn btn-secondary">
                {tab === "mine" ? APP.tabs[1] : "Build a streak"}
                <ArrowIcon />
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {listings.map((l) => (
              <ListingCard key={l.id} l={l} mine={!!address && l.seller.toLowerCase() === address.toLowerCase()} board={board} />
            ))}
          </div>
        )}
      </div>

      <p className="mt-6 max-w-[42rem] text-[13px] leading-snug text-ink/60">
        <Term k="implied">{APP.implied}</Term> uses est. prices for legs that have not started yet. A streak for sale can still lose every remaining leg.
      </p>
    </div>
  );
}

function ListingCard({ l, mine, board }: { l: ListingDto; mine: boolean; board: ReturnType<typeof useBoard>["data"] }) {
  const s = l.streak!;
  const { isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const cur = currentLeg(s);
  const implied = impliedFor(l, board);
  const ifAll = payoutIfAllHit(s, board);

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setMsg(
        /NonceMismatch|StreakChanged|nonce/i.test(m)
          ? ERRORS.listingChanged
          : /user rejected|denied/i.test(m)
            ? "You cancelled in your wallet. Nothing was sent."
            : m.split("\n")[0]!.slice(0, 200),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="flex flex-col border border-[var(--line-soft)] bg-white">
      <div className="grid grid-cols-[112px_1fr] gap-4 p-4">
        <TokenArt legs={tokenLegs(s)} label={`${APP.streak(s.id)} token`} className="h-auto w-full" />
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold">{APP.streak(s.id)}</h3>
          <p className="caption mt-1 text-ink/60">Seller {shortAddr(l.seller)}</p>
          {cur && (
            <p className="mt-2 flex items-center gap-2 text-[14px]">
              <span className="text-ink/60">Live leg</span>
              <span className="font-semibold">{cur.asset}</span>
              <SideChip side={cur.side} size="sm" />
            </p>
          )}
          <p className="mt-1 text-[14px]">
            <span className="text-ink/60">{APP.legsLeft}</span> <span className="font-semibold tnum">{legsLeft(s)}</span>
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-[var(--line-soft)] px-4 py-3 text-[14px]">
        <dt className="text-ink/60">{APP.valueEst}</dt>
        <dd className="text-right tnum">{Number(s.value).toFixed(2)} USDC</dd>
        <dt className="text-ink/60">If every leg hits, est.</dt>
        <dd className="text-right tnum">{ifAll.toFixed(2)} USDC</dd>
        <dt className="font-semibold">{APP.price}</dt>
        <dd className="text-right font-semibold tnum">{Number(l.price).toFixed(2)} USDC</dd>
        <dt className="text-ink/60">{APP.implied}</dt>
        <dd className="num text-right text-[28px]">{implied ? `${implied.toFixed(2)}×` : ""}</dd>
      </dl>
      <div className="mt-auto grid gap-2 border-t border-[var(--line-soft)] p-4">
        {mine ? (
          <button type="button" className="btn btn-secondary h-10" disabled={busy || !CONTRACTS_LIVE} onClick={() => act(() => cancelListing(BigInt(l.id)), "Listing cancelled.")}>
            {APP.cancelListing}
          </button>
        ) : !isConnected ? (
          <button type="button" className="btn btn-primary h-10" onClick={() => openConnectModal?.()}>
            {APP.connect}
            <ArrowIcon />
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary h-10"
            disabled={busy || !CONTRACTS_LIVE}
            onClick={() =>
              act(() => buyListing(BigInt(l.id), BigInt(Math.round(Number(l.price) * 1e6)), l.updateNonce), "Bought. The streak is now in My streaks.")
            }
          >
            {APP.buy} for {Number(l.price).toFixed(2)} USDC
            <ArrowIcon />
          </button>
        )}
        {msg && (
          <p className="text-[14px]" role="status">
            {msg}
          </p>
        )}
      </div>
    </article>
  );
}
