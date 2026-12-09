import { fileURLToPath } from "node:url";
import { HlInfo, type StatsDto, type StatusDto } from "@kyma/sdk";
import { UNDERLYINGS } from "@kyma/core";
import { config } from "./config";
import { makeStore } from "./store";
import { HistoryService } from "./history";
import { BoardService } from "./board";
import { buildServer } from "./server";
import { ChainWatcher } from "./chain";
import { Alerts } from "./alerts";

const log = (m: string) => console.log(`[indexer ${new Date().toISOString()}] ${m}`);

async function main() {
  const hl = new HlInfo(config.hlInfoUrl);
  const store = makeStore(config.databaseUrl, config.dataDir);
  await store.init();
  const alerts = new Alerts(config.alertWebhook, log);

  const history = new HistoryService(hl, store, log);
  await history.loadSeed(fileURLToPath(new URL("../seed/daily-markets.json", import.meta.url)));

  const board = new BoardService(hl, config.hlWsUrl, log);
  board.onMarkets = (ms) => history.rememberActive(ms);

  const chain = new ChainWatcher(store, log, alerts);

  const status = async (): Promise<StatusDto> => {
    const now = Math.floor(Date.now() / 1000);
    const hist = await store.history();
    const keeper = (await store.getMeta<{ mode: string; at: number }>("keeperHeartbeat")) ?? null;
    return {
      now,
      indexer: {
        ok: !!board.lastMetaPoll && now - board.lastMetaPoll < 180,
        lastMetaPoll: board.lastMetaPoll,
        lastBookUpdate: board.lastBookUpdate,
        historyDays: new Set(hist.filter((d) => d.settlePrice !== null).map((d) => d.expiry)).size,
      },
      markets: UNDERLYINGS.map((a) => {
        const m = board.markets.find((x) => x.underlying === a);
        return { asset: a, outcome: m?.outcome ?? null, expiry: m?.expiry ?? null };
      }),
      contracts: {
        configured: chain.enabled,
        vault: config.addresses.vault ?? null,
        streaks: config.addresses.streaks ?? null,
        market: config.addresses.market ?? null,
      },
      keeper: { mode: keeper?.mode ?? null, lastHeartbeat: keeper?.at ?? null },
      registry: chain.registryStatus(board.markets),
    };
  };

  const stats = async (): Promise<StatsDto> => {
    const streaks = await store.streaks();
    const active = streaks.filter((s) => ["Pending", "Live", "Rolling", "Closing"].includes(s.status));
    const sum = (xs: string[]) => xs.reduce((a, b) => a + Number(b), 0);
    return {
      activeStreaks: active.length,
      streaksOpened: streaks.length,
      tvl: sum(active.map((s) => s.value)).toFixed(6),
      paidOut: sum(streaks.filter((s) => s.payout).map((s) => s.payout!)).toFixed(6),
      live: chain.enabled,
    };
  };

  const { app, broadcast } = await buildServer({ store, board, status, stats });
  board.onChange = (b) => broadcast({ type: "board", data: b });
  chain.onFeed = (e) => broadcast({ type: "feed", data: e });
  chain.onStreak = (s) => broadcast({ type: "streak", data: s });

  await board.start();
  await chain.start();
  const runHistory = () => history.tick(Math.floor(Date.now() / 1000), config.historyDays);
  void runHistory();
  setInterval(runHistory, 120_000).unref();

  // brief §5.3 "keeper down": the keeper posts a heartbeat every tick (15 s by default)
  const startedAt = Math.floor(Date.now() / 1000);
  setInterval(async () => {
    if (!chain.enabled) return;
    const now = Math.floor(Date.now() / 1000);
    const last = (await store.getMeta<{ at: number }>("keeperHeartbeat"))?.at ?? startedAt;
    if (now - last > config.keeperStaleSec) void alerts.fire("keeper-down", `no keeper heartbeat for ${Math.round((now - last) / 60)} min`);
  }, 60_000).unref();

  await app.listen({ port: config.port, host: "0.0.0.0" });
  log(`listening on :${config.port}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
