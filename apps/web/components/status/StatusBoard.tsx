"use client";

import { useStatus, useNow, fmtCountdown } from "@/lib/api";
import { ENV } from "@/lib/env";

function Row({ label, ok, value }: { label: string; ok: boolean | null; value: string }) {
  return (
    <div className="grid grid-cols-[20px_1fr_auto] items-center gap-4 border-b border-[var(--line-soft)] py-4">
      <span
        className={`h-3 w-3 border ${ok === null ? "border-ink/40" : ok ? "border-ink bg-ink" : "border-miss bg-miss"}`}
        role="img"
        aria-label={ok === null ? "not applicable" : ok ? "ok" : "problem"}
      />
      <span className="text-[17px]">{label}</span>
      <span className="caption text-right text-ink/70">{value}</span>
    </div>
  );
}

export function StatusBoard() {
  const { data, isError } = useStatus();
  const now = useNow();
  if (isError) return <p className="mt-10 text-[17px]">The indexer is not answering. Data on the site may be out of date.</p>;
  if (!data) return <div className="skeleton mt-10 h-64 max-w-3xl" />;
  const ago = (t: number | null) => (t ? `${Math.max(0, now - t)}s ago` : "never");
  return (
    <div className="mt-10 grid max-w-3xl">
      <Row label="Indexer" ok={data.indexer.ok} value={`market list ${ago(data.indexer.lastMetaPoll)}`} />
      <Row label="Order books" ok={!!data.indexer.lastBookUpdate && now - data.indexer.lastBookUpdate < 60} value={`updated ${ago(data.indexer.lastBookUpdate)}`} />
      <Row label="Market history" ok={data.indexer.historyDays >= 30} value={`${data.indexer.historyDays} days`} />
      {data.markets.map((m) => (
        <Row key={m.asset} label={`${m.asset} daily market`} ok={!!m.outcome} value={m.outcome ? `#${m.outcome} · settles in ${fmtCountdown((m.expiry ?? now) - now)}` : "not found"} />
      ))}
      <Row
        label="Contracts"
        ok={data.contracts.configured ? true : null}
        value={data.contracts.configured ? "configured" : "not deployed yet"}
      />
      {data.contracts.vault && <Row label="KymaVault (HyperEVM)" ok value={data.contracts.vault} />}
      {data.contracts.streaks && <Row label="KymaStreaks (Elysium)" ok value={data.contracts.streaks} />}
      {data.contracts.market && <Row label="KymaMarket (Elysium)" ok value={data.contracts.market} />}
      <Row
        label="Keeper"
        ok={data.keeper.lastHeartbeat ? now - data.keeper.lastHeartbeat < 600 : null}
        value={data.keeper.lastHeartbeat ? `${data.keeper.mode} · ${ago(data.keeper.lastHeartbeat)}` : "no heartbeat"}
      />
      <Row
        label="Market registry"
        ok={data.contracts.configured ? data.registry.mismatches.length === 0 : null}
        value={data.registry.mismatches.length ? data.registry.mismatches.join("; ") : data.registry.lastWrite ? `written ${ago(data.registry.lastWrite)}` : "no writes yet"}
      />
      <p className="caption mt-6 text-ink/60">Explorer: {ENV.hlExplorer}</p>
    </div>
  );
}
