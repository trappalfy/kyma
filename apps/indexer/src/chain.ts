/**
 * Kyma contract events → streaks, listings, feed. Enabled only when contract addresses are configured
 * (they exist only after the owner-approved mainnet deploy). Until then every list is honestly empty.
 * Log polling and decoding live in chain-events.ts; struct to DTO mapping in chain-map.ts.
 */
import type { DailyMarketSpec } from "@kyma/core";
import type { FeedEventDto, StreakDto } from "@kyma/sdk";
import type { Store } from "./store";
import type { Alerts } from "./alerts";
import { config } from "./config";

export class ChainWatcher {
  onFeed: ((e: FeedEventDto) => void) | null = null;
  onStreak: ((s: StreakDto) => void) | null = null;
  private registry = new Map<string, { outcome: number; expiry: number; at: number }>();
  private lastRegistryWrite: number | null = null;

  constructor(
    private readonly store: Store,
    private readonly log: (m: string) => void,
    private readonly alerts: Alerts,
  ) {}

  get enabled(): boolean {
    return !!(config.addresses.vault && config.addresses.streaks);
  }

  async start() {
    if (!this.enabled) {
      this.log("contracts not configured: streaks, listings and feed stay empty");
      return;
    }
    const { startEventLoops } = await import("./chain-events");
    await startEventLoops(this, this.store, this.log);
  }

  /** Called by the event loop when OutcomeRegistry emits MarketRegistered. */
  recordRegistry(underlying: string, day: number, outcome: number, expiry: number, at: number) {
    this.registry.set(`${underlying}:${day}`, { outcome, expiry, at });
    this.lastRegistryWrite = at;
  }

  /** Cross-check the on-chain registry with outcomeMeta (brief §3.4, R2). */
  registryStatus(markets: DailyMarketSpec[]): { lastWrite: number | null; mismatches: string[] } {
    const mismatches: string[] = [];
    if (this.enabled) {
      for (const m of markets) {
        const day = Math.floor(m.expiry / 86_400);
        const r = this.registry.get(`${m.underlying}:${day}`);
        if (r && (r.outcome !== m.outcome || r.expiry !== m.expiry)) {
          const msg = `${m.underlying} day ${day}: registry ${r.outcome}, outcomeMeta ${m.outcome}`;
          mismatches.push(msg);
          void this.alerts.fire(`registry-mismatch-${m.underlying}-${day}`, `Registry mismatch: ${msg}`);
        }
      }
      const now = Date.now() / 1000;
      const sinceRoll = (now - 6 * 3600) % 86_400;
      if (sinceRoll > 600 && sinceRoll < 3600 && markets.some((m) => !this.registry.has(`${m.underlying}:${Math.floor(m.expiry / 86_400)}`))) {
        void this.alerts.fire("registry-late", "Market registry not written by 06:10 UTC");
      }
    }
    return { lastWrite: this.lastRegistryWrite, mismatches };
  }

  async emitFeed(e: FeedEventDto) {
    if (await this.store.addFeed(e)) this.onFeed?.(e);
  }

  async emitStreak(s: StreakDto) {
    await this.store.upsertStreak(s);
    this.onStreak?.(s);
  }
}
