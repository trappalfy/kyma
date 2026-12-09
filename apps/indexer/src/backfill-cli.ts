/**
 * One-off history backfill: load the seed, then settle and gap-fill daily markets for the last N days.
 * Usage: pnpm --filter @kyma/indexer backfill [days=40]. Reads mainnet only. Stop the running indexer first when
 * using the file store (both would write data/state.json).
 */
import { fileURLToPath } from "node:url";
import { HlInfo } from "@kyma/sdk";
import { config } from "./config";
import { makeStore } from "./store";
import { HistoryService } from "./history";

const days = Number(process.argv[2] ?? config.historyDays) || config.historyDays;
const log = (m: string) => console.log(`[backfill ${new Date().toISOString()}] ${m}`);

const hl = new HlInfo(config.hlInfoUrl);
const store = makeStore(config.databaseUrl, config.dataDir);
const history = new HistoryService(hl, store, log);
await history.loadSeed(fileURLToPath(new URL("../seed/daily-markets.json", import.meta.url)));
for (const m of await hl.dailyMarkets()) history.rememberActive([{ outcome: m.outcome, underlying: m.underlying, expiry: m.expiry }]);
for (let pass = 1; pass <= 5; pass++) {
  const before = (await store.history()).length;
  await history.tick(Math.floor(Date.now() / 1000), days);
  const after = (await store.history()).length;
  log(`pass ${pass}: ${after} days in history (+${after - before})`);
  if (after === before && pass > 1) break;
}
const all = await store.history();
log(`done: ${all.length} days, ${all.filter((d) => d.yesEntryPx).length} with an entry price`);
await (store as unknown as { flush?: () => Promise<void> }).flush?.();
process.exit(0);
