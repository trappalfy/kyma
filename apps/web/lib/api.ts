"use client";

import { useEffect, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BoardResponse,
  FeedEventDto,
  HistoryResponse,
  ListingDto,
  SampleStreakResponse,
  StatsDto,
  StatusDto,
  StreakDto,
  StreamMessage,
} from "@kyma/sdk";
import type { Side, Underlying } from "@kyma/core";
import { ENV } from "./env";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string): Promise<T> {
  const res = await fetch(`${ENV.apiUrl}${path}`, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

export function useBoard() {
  const qc = useQueryClient();
  useStream((m) => {
    if (m.type === "board") qc.setQueryData(["board"], m.data);
  });
  return useQuery({ queryKey: ["board"], queryFn: () => api<BoardResponse>("/markets/today"), refetchInterval: 15_000 });
}

export function useHistory(days = 30, asset?: Underlying) {
  return useQuery({
    queryKey: ["history", days, asset ?? "ALL"],
    queryFn: () => api<HistoryResponse>(`/markets/history?days=${days}${asset ? `&asset=${asset}` : ""}`),
    staleTime: 60_000,
  });
}

export function useSampleStreak(asset: Underlying, side: Side) {
  return useQuery({
    queryKey: ["sample", asset, side],
    queryFn: () => api<SampleStreakResponse>(`/sample-streak?asset=${asset}&side=${side}`),
    staleTime: 60_000,
    retry: 2,
  });
}

const SAMPLE_COMBOS: [Underlying, Side][] = (["BTC", "ETH", "HYPE", "SOL"] as Underlying[]).flatMap((a) =>
  (["up", "down"] as Side[]).map((s) => [a, s] as [Underlying, Side]),
);

/** Hits before the first miss, and the multiple reached by then. */
export function sampleRun(d: SampleStreakResponse) {
  let hits = 0;
  let peak = 1;
  for (const c of d.cells) {
    if (c.state !== "hit") break;
    hits++;
    peak *= c.legMultiple;
  }
  return { hits, peak };
}

/** The call (asset and side) that rolled furthest over the last five days, for the How it works replay. */
export function useLongestSample() {
  const qs = useQueries({
    queries: SAMPLE_COMBOS.map(([asset, side]) => ({
      queryKey: ["sample", asset, side],
      queryFn: () => api<SampleStreakResponse>(`/sample-streak?asset=${asset}&side=${side}`),
      staleTime: 60_000,
      retry: 2,
    })),
  });
  if (qs.some((q) => q.isPending)) return undefined;
  let best: SampleStreakResponse | undefined;
  let bestRun = { hits: -1, peak: 0 };
  for (const q of qs) {
    if (!q.data) continue;
    const r = sampleRun(q.data);
    if (r.hits > bestRun.hits || (r.hits === bestRun.hits && r.peak > bestRun.peak)) {
      best = q.data;
      bestRun = r;
    }
  }
  return best;
}

export function useStats() {
  return useQuery({ queryKey: ["stats"], queryFn: () => api<StatsDto>("/stats"), staleTime: 30_000 });
}

export function useStatus() {
  return useQuery({ queryKey: ["status"], queryFn: () => api<StatusDto>("/status"), refetchInterval: 20_000 });
}

export function useStreaks(owner?: string) {
  return useQuery({
    queryKey: ["streaks", owner?.toLowerCase() ?? ""],
    queryFn: () => api<{ streaks: StreakDto[] }>(`/streaks${owner ? `?owner=${owner}` : ""}`),
    enabled: !!owner,
    refetchInterval: 20_000,
  });
}

export function useListings() {
  return useQuery({ queryKey: ["listings"], queryFn: () => api<{ listings: ListingDto[] }>("/market/listings"), refetchInterval: 20_000 });
}

export function useFeed(limit = 50) {
  const qc = useQueryClient();
  useStream((m) => {
    if (m.type === "feed")
      qc.setQueryData<{ events: FeedEventDto[] }>(["feed", limit], (old) => ({
        events: [m.data, ...(old?.events ?? []).filter((e) => e.id !== m.data.id)].slice(0, limit),
      }));
  });
  return useQuery({ queryKey: ["feed", limit], queryFn: () => api<{ events: FeedEventDto[] }>(`/feed?limit=${limit}`), refetchInterval: 30_000 });
}

/* One shared WebSocket for the whole page. */
type Listener = (m: StreamMessage) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let retry = 0;

function ensureSocket() {
  if (typeof window === "undefined" || socket) return;
  try {
    socket = new WebSocket(ENV.wsUrl);
  } catch {
    return;
  }
  socket.onmessage = (ev) => {
    try {
      const m = JSON.parse(ev.data) as StreamMessage;
      listeners.forEach((l) => l(m));
    } catch {
      /* ignore */
    }
  };
  socket.onopen = () => {
    retry = 0;
  };
  socket.onclose = () => {
    socket = null;
    if (listeners.size) setTimeout(ensureSocket, Math.min(30_000, 1_000 * 2 ** retry++));
  };
}

export function useStream(fn: Listener) {
  useEffect(() => {
    listeners.add(fn);
    ensureSocket();
    return () => {
      listeners.delete(fn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Seconds ticking clock (for countdowns). */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function fmtCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (x: number) => String(x).padStart(2, "0");
  return h > 0 ? `${p(h)}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
}

export function fmtPrice(x: number | null | undefined, asset?: string): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "";
  const digits = asset === "BTC" ? 0 : asset === "ETH" ? 1 : x < 100 ? 3 : 2;
  return x.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}
