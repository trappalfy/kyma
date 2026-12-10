import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { HlInfo } from "@kyma/sdk";
import { HistoryService } from "../src/history";
import { FileStore } from "../src/store";

const DAY = 86_400;
const EXPIRY = Date.UTC(2026, 11, 10, 6) / 1000; // 20261210-0600
const OUTCOME = 64735;

/** Hyperliquid stub: one first-hour candle while live; settledOutcome only after expiry. */
function fakeHl(): HlInfo {
  return {
    candles: vi.fn(async () => [{ h: "0.52", l: "0.48", c: "0.50", v: "100" }]),
    settledOutcome: vi.fn(async (o: number) =>
      o === OUTCOME
        ? {
            spec: {
              outcome: OUTCOME,
              name: "Recurring",
              description: "class:priceBinary|underlying:BTC|expiry:20261210-0600|targetPrice:47544|period:1d",
            },
            settleFraction: "1",
            details: "price:48641.8",
          }
        : null,
    ),
  } as unknown as HlInfo;
}

describe("HistoryService restart", () => {
  it("keeps the captured entry price when the indexer restarts between capture and settlement", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kyma-hist-"));
    const store = new FileStore(dir);
    await store.init();
    const log = () => {};

    // first process: sees the market live and captures its first-hour VWAP
    const a = new HistoryService(fakeHl(), store, log);
    a.rememberActive([{ outcome: OUTCOME, underlying: "BTC", expiry: EXPIRY }]);
    await a.tick(EXPIRY - DAY + 2 * 3600, 0);

    // restart after the market expired: the new process never sees it as active
    const b = new HistoryService(fakeHl(), store, log);
    await b.tick(EXPIRY + 600, 0);

    const day = (await store.history()).find((d) => d.outcome === OUTCOME);
    expect(day?.settlePrice).toBe(48641.8);
    expect(day?.yesEntryPx).toBe("0.50000");
    expect(day?.firstHourVolume).toBe(100);
  });
});
