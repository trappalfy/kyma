"use client";

import Link from "next/link";
import type { FeedEventDto } from "@kyma/sdk";
import { ArrowIcon, SideChip } from "@kyma/ui";
import { APP } from "@/lib/copy";
import { CONTRACTS_LIVE } from "@/lib/env";
import { shortAddr, useFeed, useNow } from "@/lib/api";

function sentence(e: FeedEventDto): string {
  const who = e.actor ? shortAddr(e.actor) : "Someone";
  const s = `#${e.streakId}`;
  const amt = e.amount ? `${Number(e.amount).toFixed(2)} USDC` : "";
  switch (e.kind) {
    case "opened":
      return `${who} opened streak ${s}${amt ? ` with ${amt}` : ""}`;
    case "leg_hit":
      return `Streak ${s}: leg ${e.leg ?? ""} hit`;
    case "leg_miss":
      return `Streak ${s}: leg ${e.leg ?? ""} missed`;
    case "busted":
      return `Streak ${s} ended on leg ${e.leg ?? ""}`;
    case "won":
      return `Streak ${s} won every leg${e.multiple ? `, ${e.multiple.toFixed(2)}×` : ""}`;
    case "paid":
      return `Streak ${s} paid ${amt}`;
    case "redeemed":
      return `${who} redeemed streak ${s}${amt ? `, ${amt}` : ""}`;
    case "listed":
      return `${who} listed streak ${s}${amt ? ` for ${amt}` : ""}`;
    case "sold":
      return `Streak ${s} sold${amt ? ` for ${amt}` : ""}`;
  }
}

function ago(now: number, t: number) {
  const d = Math.max(0, now - t);
  if (d < 60) return `${d}s ago`;
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86_400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86_400)}d ago`;
}

export function FeedView() {
  const q = useFeed(80);
  const now = useNow(15_000);
  const events = q.data?.events ?? [];
  return (
    <div className="px-4 py-6 sm:px-6 lg:py-8">
      <h1 className="display text-[44px] sm:text-[60px]">{APP.feed}</h1>
      <p className="mt-3 max-w-[40rem] text-[15px] leading-snug text-ink/75">
        What happens across Kyma, read from the chain: streaks opened, legs that hit or missed, payouts and sales.
      </p>
      <div className="mt-6 max-w-[52rem]">
        {q.isLoading ? (
          <div className="grid gap-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-14" />
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="border border-dashed border-ink/30 p-6">
            <h2 className="text-[19px] font-semibold">Nothing yet</h2>
            <p className="mt-2 text-[15px] leading-snug text-ink/70">
              {CONTRACTS_LIVE
                ? "No events so far. The first streak opened shows up here within seconds."
                : "Kyma's contracts are not on mainnet yet, so there are no events. This feed only shows what really happens on chain."}
            </p>
            <Link href="/app" className="btn btn-secondary mt-4">
              Build a streak
              <ArrowIcon />
            </Link>
          </div>
        ) : (
          <ol className="border-t border-[var(--line-soft)]" aria-live="polite">
            {events.map((e) => (
              <li key={e.id} className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-[var(--line-soft)] py-3">
                <span className="flex flex-wrap items-center gap-2 text-[15px]">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 border border-ink ${e.kind === "leg_hit" || e.kind === "won" || e.kind === "paid" ? "bg-ink" : ""} ${
                      e.kind === "leg_miss" || e.kind === "busted" ? "border-miss" : ""
                    }`}
                    aria-hidden
                  />
                  {sentence(e)}
                  {e.asset && e.side && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="caption">{e.asset}</span>
                      <SideChip side={e.side} size="sm" />
                    </span>
                  )}
                </span>
                <span className="caption text-ink/60">{ago(now, e.time)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
