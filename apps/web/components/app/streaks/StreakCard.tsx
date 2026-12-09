"use client";

import { useState, type ReactNode } from "react";
import type { StreakDto } from "@kyma/sdk";
import { SideChip } from "@kyma/ui";
import { elysiumExplorerToken, hlExplorerAddress } from "@kyma/sdk";
import { TokenArt, type TokenLeg } from "@/components/mark/TokenArt";
import { Term } from "@/components/app/Term";
import { APP } from "@/lib/copy";
import { ENV } from "@/lib/env";
import { shortAddr } from "@/lib/api";

const LIVE_STATUSES = new Set(["Pending", "Live", "Rolling"]);
const PAYOUT_PENDING = new Set(["Won", "Busted", "Closing", "Closed"]);

export function tokenLegs(s: StreakDto): TokenLeg[] {
  return Array.from({ length: 5 }, (_, i) => {
    const l = s.legs[i];
    if (!l) return "unused";
    if (l.result === "hit" || l.result === "partial") return "hit";
    if (l.result === "miss") return "miss";
    if (LIVE_STATUSES.has(s.status) && l.index === s.currentLeg) return "live";
    return "next";
  });
}

export const streakMultiple = (s: StreakDto) => (Number(s.stake) > 0 ? Number(s.value) / Number(s.stake) : 0);
export const legsLeft = (s: StreakDto) => s.legs.filter((l) => l.result === null).length;

const fmtUsd = (v: string | null | undefined) =>
  v === null || v === undefined ? "" : Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (expiry: number | null) =>
  expiry ? new Date((expiry - 86_400) * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "";

export function StatusChip({ status }: { status: string }) {
  const busted = status === "Busted";
  const done = status === "Won" || status === "Paid" || status === "Redeemed";
  return (
    <span className={`chip h-7 ${busted ? "border-miss" : ""} ${done ? "bg-ink text-cy" : ""}`}>
      {status}
    </span>
  );
}

export function StreakCard({
  s,
  actions,
  example = false,
  tour,
}: {
  s: StreakDto;
  actions?: ReactNode;
  example?: boolean;
  tour?: { card?: string; actions?: string };
}) {
  const [open, setOpen] = useState(false);
  const m = streakMultiple(s);
  return (
    <article data-tour={tour?.card} className="flex flex-col border border-[var(--line-soft)] bg-white">
      <div className="grid grid-cols-[112px_1fr] gap-4 p-4 sm:grid-cols-[136px_1fr]">
        <TokenArt legs={tokenLegs(s)} label={`${APP.streak(s.id)} token`} className="h-auto w-full" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[17px] font-semibold">{example ? "Example streak" : APP.streak(s.id)}</h3>
            <StatusChip status={s.status} />
          </div>
          <p className="num mt-2 text-[44px]">{m ? `${m.toFixed(2)}×` : ""}</p>
          {!example && PAYOUT_PENDING.has(s.status) && <p className="caption mt-1 text-ink/65">{APP.payoutOnWay}</p>}
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[14px]">
            <dt className="text-ink/60">
              <Term k="value">{APP.valueEst}</Term>
            </dt>
            <dd className="text-right tnum">{fmtUsd(s.value)} USDC</dd>
            <dt className="text-ink/60">
              <Term k="bank">{APP.bankedLabel}</Term>
            </dt>
            <dd className="text-right tnum">{fmtUsd(s.banked)} USDC</dd>
            <dt className="text-ink/60">{APP.stake}</dt>
            <dd className="text-right tnum">{fmtUsd(s.stake)} USDC</dd>
          </dl>
        </div>
      </div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="caption flex items-center justify-between border-t border-[var(--line-soft)] px-4 py-3 text-left hover:bg-foam-2"
      >
        <span>{open ? "Hide legs" : `Legs (${s.legs.length})`}</span>
        <span aria-hidden>{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="border-t border-[var(--line-soft)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-[14px]">
              <thead>
                <tr className="caption text-ink/60">
                  {APP.cols.map((c) => (
                    <th key={c} scope="col" className="px-4 py-2 text-left font-normal">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.legs.map((l) => (
                  <tr key={l.index} className="border-t border-[var(--line-soft)]">
                    <td className="px-4 py-2 tnum">{day(l.expiry) || `Leg ${l.index}`}</td>
                    <td className="px-4 py-2">{l.asset} daily</td>
                    <td className="px-4 py-2">
                      <SideChip side={l.side} size="sm" />
                    </td>
                    <td className="px-4 py-2 tnum">{l.px ? Number(l.px).toFixed(3) : ""}</td>
                    <td className="px-4 py-2 tnum">{l.shares ?? ""}</td>
                    <td className={`px-4 py-2 ${l.result === "miss" ? "font-semibold" : ""}`}>
                      {l.result === "hit" ? APP.hit : l.result === "miss" ? <span className="border-b-2 border-miss">{APP.miss}</span> : l.result === "partial" ? "Split" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!example && (
            <div className="grid gap-1 border-t border-[var(--line-soft)] px-4 py-3 text-[14px]">
              <span className="caption text-ink/60">
                <Term k="hypercore">{APP.account}</Term>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <code className="tnum">{shortAddr(s.account)}</code>
                <button type="button" className="text-sea underline underline-offset-4" onClick={() => navigator.clipboard?.writeText(s.account)}>
                  Copy
                </button>
                <a href={hlExplorerAddress(ENV.hlExplorer, s.account)} target="_blank" rel="noreferrer" className="text-sea underline underline-offset-4">
                  {APP.viewExplorer}
                </a>
                {ENV.addresses.streaks && (
                  <a
                    href={elysiumExplorerToken(ENV.elysiumExplorer, ENV.addresses.streaks, s.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sea underline underline-offset-4"
                  >
                    Token on Elysium
                  </a>
                )}
              </span>
            </div>
          )}
        </div>
      )}
      {actions && (
        <div data-tour={tour?.actions} className="mt-auto flex flex-wrap gap-2 border-t border-[var(--line-soft)] p-4">
          {actions}
        </div>
      )}
    </article>
  );
}
