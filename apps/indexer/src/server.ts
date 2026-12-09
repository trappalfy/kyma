/**
 * REST + WS API (brief §5.2):
 *   GET /markets/today, /markets/history?asset=&days=, /sample-streak?asset=&side=, /tape?days=
 *   GET /streaks?owner=, /streaks/:id, /market/listings, /feed, /stats, /status
 *   WS  /stream  (board, feed, streak updates)
 * No logs that tie an address to an IP. Rate limited.
 */
import Fastify from "fastify";
import { timingSafeEqual } from "node:crypto";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import type { WebSocket } from "ws";
import { DEFAULT_PARAMS, ONE8, isUnderlying, sampleStreak, type Side, type Underlying, UNDERLYINGS } from "@kyma/core";
import type { HistoryDay, SampleStreakResponse, StatsDto, StatusDto, StreamMessage } from "@kyma/sdk";
import type { Store } from "./store";
import type { BoardService } from "./board";
import { config } from "./config";

export function sampleFromHistory(history: HistoryDay[], asset: Underlying, side: Side, n = 5): SampleStreakResponse | null {
  const days = history
    .filter((d) => d.asset === asset && d.settlePrice !== null && d.yesEntryPx !== null)
    .sort((a, b) => a.expiry - b.expiry)
    .slice(-n);
  if (days.length < n) return null;
  const toPx8 = (s: string) => BigInt(Math.round(Number(s) * 1e8));
  // A price outside the protocol bounds could not have been bought; clamp to keep the replay honest about cost.
  const clamp = (p: bigint) => (p < DEFAULT_PARAMS.minLegPx8 ? DEFAULT_PARAMS.minLegPx8 : p > DEFAULT_PARAMS.maxLegPx8 ? DEFAULT_PARAMS.maxLegPx8 : p);
  const s = sampleStreak(
    asset,
    side,
    days.map((d) => {
      const yes = toPx8(d.yesEntryPx!);
      return {
        expiry: d.expiry,
        outcome: d.outcome,
        yesEntryPx8: side === "up" ? clamp(yes) : ONE8 - clamp(ONE8 - yes),
        yesSf8: toPx8(d.yesSettle),
      };
    }),
  );
  return {
    asset,
    side,
    status: s.status,
    bustedOn: s.bustedOn,
    multiple: s.multiple,
    cells: s.cells.map((c) => ({
      index: c.index,
      expiry: c.expiry,
      outcome: c.outcome,
      px: (Number(c.px8) / 1e8).toFixed(4),
      legMultiple: c.legMultiple,
      state: c.state,
    })),
  };
}

export async function buildServer(deps: {
  store: Store;
  board: BoardService;
  status: () => Promise<StatusDto>;
  stats: () => Promise<StatsDto>;
}) {
  const { store, board } = deps;
  const app = Fastify({ logger: false, trustProxy: true });
  await app.register(cors, { origin: config.allowedOrigins, methods: ["GET"] });
  await app.register(rateLimit, { max: 240, timeWindow: "1 minute" });
  await app.register(websocket);

  const clients = new Set<WebSocket>();
  const broadcast = (m: StreamMessage) => {
    const s = JSON.stringify(m);
    for (const c of clients) if (c.readyState === c.OPEN) c.send(s);
  };

  app.get("/health", async () => ({ ok: true }));

  // Keeper heartbeat for /status. Token when configured; otherwise only direct (not proxied) localhost connections.
  app.post<{ Body: { mode?: string } }>("/keeper/heartbeat", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const token = config.keeperHeartbeatToken;
    let ok: boolean;
    if (token) {
      const a = Buffer.from(req.headers.authorization ?? "");
      const b = Buffer.from(`Bearer ${token}`);
      ok = a.length === b.length && timingSafeEqual(a, b);
    } else {
      ok = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") && !req.headers["x-forwarded-for"];
    }
    if (!ok) return reply.code(401).send({ error: "unauthorized" });
    await store.setMeta("keeperHeartbeat", { mode: req.body?.mode === "live" ? "live" : "dry", at: Math.floor(Date.now() / 1000) });
    return { ok: true };
  });

  app.get("/markets/today", async (_req, reply) => {
    reply.header("Cache-Control", "public, max-age=2");
    return board.snapshot();
  });

  app.get<{ Querystring: { asset?: string; days?: string } }>("/markets/history", async (req, reply) => {
    const days = Math.min(Math.max(Number(req.query.days ?? 30) || 30, 1), 120);
    const asset = req.query.asset && isUnderlying(req.query.asset) ? req.query.asset : null;
    const all = (await store.history()).filter((d) => d.settlePrice !== null);
    const cutoff = Math.floor(Date.now() / 1000) - days * 86_400;
    reply.header("Cache-Control", "public, max-age=60");
    return {
      asset: asset ?? "ALL",
      days: all.filter((d) => d.expiry >= cutoff && (!asset || d.asset === asset)),
    };
  });

  app.get<{ Querystring: { asset?: string; side?: string } }>("/sample-streak", async (req, reply) => {
    const asset = req.query.asset && isUnderlying(req.query.asset) ? req.query.asset : "BTC";
    const side: Side = req.query.side === "down" ? "down" : "up";
    const r = sampleFromHistory(await store.history(), asset, side);
    reply.header("Cache-Control", "public, max-age=60");
    if (!r) return reply.code(503).send({ error: "Price data is catching up. Try again in a few seconds." });
    return r;
  });

  app.get("/sample-streak/all", async (_req, reply) => {
    const h = await store.history();
    const out: Record<string, SampleStreakResponse | null> = {};
    for (const a of UNDERLYINGS) for (const s of ["up", "down"] as const) out[`${a}:${s}`] = sampleFromHistory(h, a, s);
    reply.header("Cache-Control", "public, max-age=60");
    return out;
  });

  app.get<{ Querystring: { owner?: string } }>("/streaks", async (req) => {
    const owner = req.query.owner?.toLowerCase();
    const all = await store.streaks();
    return { streaks: owner ? all.filter((s) => s.owner.toLowerCase() === owner) : all.slice(-200) };
  });

  app.get<{ Params: { id: string } }>("/streaks/:id", async (req, reply) => {
    const s = (await store.streaks()).find((x) => x.id === req.params.id);
    if (!s) return reply.code(404).send({ error: "not found" });
    return s;
  });

  app.get("/market/listings", async () => ({ listings: await store.listings() }));
  app.get<{ Querystring: { limit?: string } }>("/feed", async (req) => ({
    events: await store.feed(Math.min(Number(req.query.limit ?? 50) || 50, 200)),
  }));
  app.get("/stats", async () => deps.stats());
  app.get("/status", async () => deps.status());

  app.get("/stream", { websocket: true }, (socket) => {
    clients.add(socket);
    socket.send(JSON.stringify({ type: "board", data: board.snapshot() } satisfies StreamMessage));
    socket.on("close", () => clients.delete(socket));
  });

  return { app, broadcast };
}
