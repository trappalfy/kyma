/**
 * Kyma contract events, read with paced eth_getLogs on both chains.
 *   HyperEVM: KymaVault (streak lifecycle), OutcomeRegistry (daily markets).
 *   Elysium:  KymaStreaks (tokens, payouts), KymaMarket (listings).
 * Every touched streak is read back from both chains, so the stored DTO is always the current state,
 * and a restart that replays a block range rewrites the same rows. Feed ids are per log, so replays don't duplicate.
 * The public RPC rate limits bursts of getLogs (-32005): spans stay small and requests are spaced out.
 */
import { createPublicClient, parseEventLogs, type Abi, type Address, type Log, type PublicClient } from "viem";
import { UNDERLYINGS } from "@kyma/core";
import {
  elysium,
  hyperEvm,
  kymaMarketAbi,
  kymaStreaksAbi,
  kymaVaultAbi,
  outcomeRegistryAbi,
  rpcTransport,
  withRpc,
  type FeedEventDto,
  type ListingDto,
  type StreakDto,
} from "@kyma/sdk";
import type { ChainWatcher } from "./chain";
import type { Store } from "./store";
import { config } from "./config";
import {
  feedId,
  legFeedKind,
  statusFeedKind,
  toListingDto,
  toStreakDto,
  usdc6,
  type MarketListing,
  type VaultLeg,
  type VaultStreak,
} from "./chain-map";

const SPAN = BigInt(process.env.INDEXER_LOG_SPAN ?? 500);
const PACE_MS = Number(process.env.INDEXER_LOG_PACE_MS ?? 400);
const POLL_MS = Number(process.env.INDEXER_LOG_POLL_MS ?? 4000);
const PRUNE_MS = 5 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Parsed = Log & { eventName: string; args: Record<string, unknown> };

class Indexer {
  private readonly hyper: PublicClient;
  private readonly ely: PublicClient;
  private readonly blockTimes = new Map<string, number>();

  constructor(
    private readonly w: ChainWatcher,
    private readonly store: Store,
    private readonly log: (m: string) => void,
  ) {
    this.hyper = createPublicClient({
      chain: withRpc(hyperEvm, config.hyperEvmRpc),
      transport: rpcTransport(config.hyperEvmRpc, hyperEvm, { retryCount: 3, retryDelay: 1200 }),
    }) as PublicClient;
    this.ely = createPublicClient({
      chain: withRpc(elysium, config.elysiumRpc),
      transport: rpcTransport(config.elysiumRpc, elysium, { retryCount: 3, retryDelay: 1200 }),
    }) as PublicClient;
  }

  private get a() {
    return config.addresses;
  }

  start() {
    const hyperAddrs = [this.a.vault, this.a.registry].filter(Boolean) as Address[];
    const elyAddrs = [this.a.streaks, this.a.market].filter(Boolean) as Address[];
    void this.follow("hyperevm", this.hyper, hyperAddrs, [...kymaVaultAbi, ...outcomeRegistryAbi] as Abi, config.hyperEvmFromBlock, (l) =>
      this.onHyper(l),
    );
    void this.follow("elysium", this.ely, elyAddrs, [...kymaStreaksAbi, ...kymaMarketAbi] as Abi, config.elysiumFromBlock, (l) => this.onEly(l));
    void this.pruneLoop();
  }

  /** Walk one chain from its saved cursor to the head, then keep polling. */
  private async follow(name: string, client: PublicClient, address: Address[], abi: Abi, from: bigint, handle: (logs: Parsed[]) => Promise<void>) {
    if (!address.length) return;
    const key = `cursor:${name}`;
    let cursor: bigint;
    const saved = await this.store.getMeta<string>(key);
    if (saved) cursor = BigInt(saved);
    else if (from > 0n) cursor = from - 1n;
    else {
      cursor = await client.getBlockNumber();
      this.log(`${name}: no start block set, following from head ${cursor}. Set ${name === "hyperevm" ? "HYPEREVM" : "ELYSIUM"}_FROM_BLOCK to the deploy block to index history.`);
    }
    let backoff = PACE_MS;
    for (;;) {
      try {
        const head = await client.getBlockNumber();
        if (head <= cursor) {
          await sleep(POLL_MS);
          continue;
        }
        const to = head < cursor + SPAN ? head : cursor + SPAN;
        const raw = await client.getLogs({ address, fromBlock: cursor + 1n, toBlock: to });
        const logs = parseEventLogs({ abi, logs: raw }) as unknown as Parsed[];
        if (logs.length) await handle(logs);
        cursor = to;
        await this.store.setMeta(key, cursor.toString());
        backoff = PACE_MS;
        await sleep(to < head ? PACE_MS : POLL_MS);
      } catch (e) {
        const msg = e instanceof Error ? e.message.split("\n")[0] : String(e);
        backoff = Math.min(backoff * 2, 60_000);
        this.log(`${name}: getLogs failed at ${cursor + 1n} (${msg}), retry in ${Math.round(backoff / 1000)}s`);
        await sleep(backoff);
      }
    }
  }

  private async timeOf(client: PublicClient, chain: string, blockNumber: bigint | null): Promise<number> {
    if (blockNumber === null) return Math.floor(Date.now() / 1000);
    const k = `${chain}:${blockNumber}`;
    const hit = this.blockTimes.get(k);
    if (hit) return hit;
    const b = await client.getBlock({ blockNumber });
    const t = Number(b.timestamp);
    if (this.blockTimes.size > 2000) this.blockTimes.clear();
    this.blockTimes.set(k, t);
    return t;
  }

  // ---------------------------------------------------------------- HyperEVM

  private async onHyper(logs: Parsed[]) {
    const touched = new Map<bigint, number>();
    const feed: Array<{ l: Parsed; t: number }> = [];
    for (const l of logs) {
      const t = await this.timeOf(this.hyper, "h", l.blockNumber);
      const id = l.args.streakId as bigint | undefined;
      if (l.eventName === "MarketRegistered") {
        const u = UNDERLYINGS[Number(l.args.underlying)];
        if (u) this.w.recordRegistry(u, Number(l.args.day), Number(l.args.outcome), Number(l.args.expiry), t);
        continue;
      }
      if (id === undefined) continue;
      touched.set(id, t);
      if (["StreakOpened", "LegSettled", "StatusChanged", "StreakPaid"].includes(l.eventName)) feed.push({ l, t });
    }
    const dtos = await this.refresh(touched);
    for (const { l, t } of feed) {
      const id = l.args.streakId as bigint;
      const s = dtos.get(id) ?? (await this.stored(id));
      const e = this.hyperFeed(l, s, t);
      if (e) await this.w.emitFeed(e);
    }
  }

  private hyperFeed(l: Parsed, s: StreakDto | null, time: number): FeedEventDto | null {
    const base = { id: feedId("h", l.transactionHash ?? "0x", l.logIndex ?? 0), streakId: String(l.args.streakId), time, tx: l.transactionHash ?? undefined };
    const leg = (i: number) => s?.legs[i];
    switch (l.eventName) {
      case "StreakOpened":
        return { ...base, kind: "opened", actor: String(l.args.owner), asset: leg(0)?.asset, side: leg(0)?.side, leg: 1, amount: usdc6(l.args.stake6 as bigint) };
      case "LegSettled": {
        const kind = legFeedKind(Number(l.args.result));
        const i = Number(l.args.leg);
        return kind ? { ...base, kind, actor: s?.owner ?? null, asset: leg(i)?.asset, side: leg(i)?.side, leg: i + 1 } : null;
      }
      case "StatusChanged": {
        const kind = statusFeedKind(Number(l.args.status));
        if (!kind) return null;
        const value = l.args.value6 as bigint;
        const stake = s ? Number(s.stake) : 0;
        const multiple = kind === "won" && stake > 0 ? Number(usdc6(value)) / stake : undefined;
        const at = s ? s.currentLeg : undefined;
        return { ...base, kind, actor: s?.owner ?? null, leg: at, amount: kind === "won" ? usdc6(value) : undefined, multiple };
      }
      case "StreakPaid":
        return { ...base, kind: "paid", actor: String(l.args.owner), amount: usdc6(l.args.amount6 as bigint) };
    }
    return null;
  }

  // ----------------------------------------------------------------- Elysium

  private async onEly(logs: Parsed[]) {
    const touched = new Map<bigint, number>();
    const after: Array<() => Promise<void>> = [];
    for (const l of logs) {
      const t = await this.timeOf(this.ely, "e", l.blockNumber);
      const fid = feedId("e", l.transactionHash ?? "0x", l.logIndex ?? 0);
      const tx = l.transactionHash ?? undefined;
      switch (l.eventName) {
        case "StreakMinted":
        case "StreakUpdated":
        case "StreakSettled":
          touched.set(l.args.tokenId as bigint, t);
          break;
        case "Transfer":
          touched.set(l.args.tokenId as bigint, t);
          break;
        case "StreakRedeemed": {
          const id = l.args.tokenId as bigint;
          touched.set(id, t);
          after.push(() =>
            this.w.emitFeed({ id: fid, kind: "redeemed", streakId: id.toString(), actor: String(l.args.holder), amount: usdc6(l.args.payout6 as bigint), time: t, tx }),
          );
          break;
        }
        case "Listed": {
          const listingId = l.args.listingId as bigint;
          const id = l.args.tokenId as bigint;
          touched.set(id, t);
          after.push(async () => {
            await this.upsertListing(listingId, t);
            await this.w.emitFeed({ id: fid, kind: "listed", streakId: id.toString(), actor: String(l.args.seller), amount: usdc6(l.args.price6 as bigint), time: t, tx });
          });
          break;
        }
        case "Bought": {
          const id = l.args.tokenId as bigint;
          touched.set(id, t);
          after.push(async () => {
            await this.store.deleteListing((l.args.listingId as bigint).toString());
            await this.w.emitFeed({ id: fid, kind: "sold", streakId: id.toString(), actor: String(l.args.buyer), amount: usdc6(l.args.price6 as bigint), time: t, tx });
          });
          break;
        }
        case "Cancelled":
          after.push(() => this.store.deleteListing((l.args.listingId as bigint).toString()));
          break;
      }
    }
    await this.refresh(touched);
    for (const f of after) await f();
  }

  // ------------------------------------------------------------- read-backs

  private async stored(id: bigint): Promise<StreakDto | null> {
    return (await this.store.streaks()).find((s) => s.id === id.toString()) ?? null;
  }

  /** Read every touched streak from both chains, store it, and refresh listings that show it. */
  private async refresh(touched: Map<bigint, number>): Promise<Map<bigint, StreakDto>> {
    const out = new Map<bigint, StreakDto>();
    for (const [id, t] of touched) {
      try {
        const dto = await this.readStreak(id, t);
        if (!dto) continue;
        await this.w.emitStreak(dto);
        out.set(id, dto);
      } catch (e) {
        this.log(`streak ${id}: read-back failed (${e instanceof Error ? e.message.split("\n")[0] : e})`);
      }
    }
    if (out.size) await this.syncListings(out);
    return out;
  }

  private async readStreak(id: bigint, updatedAt: number): Promise<StreakDto | null> {
    const vault = this.a.vault as Address;
    const [s, legs] = (await Promise.all([
      this.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "getStreak", args: [id] }),
      this.hyper.readContract({ address: vault, abi: kymaVaultAbi, functionName: "getLegs", args: [id] }),
    ])) as unknown as [VaultStreak, readonly VaultLeg[]];
    if (!s || s.nLegs === 0) return null;
    let holder: string | null = null;
    let redeemed = false;
    let payout6: bigint | null = null;
    if (this.a.streaks) {
      const streaks = this.a.streaks as Address;
      const [own, pay] = await Promise.allSettled([
        this.ely.readContract({ address: streaks, abi: kymaStreaksAbi, functionName: "ownerOf", args: [id] }),
        this.ely.readContract({ address: streaks, abi: kymaStreaksAbi, functionName: "payoutOf", args: [id] }),
      ]);
      if (own.status === "fulfilled") holder = String(own.value);
      if (pay.status === "fulfilled") {
        const p = pay.value as unknown as { payout6: bigint; settled: boolean; redeemed: boolean };
        redeemed = p.redeemed;
        if (p.settled) payout6 = p.payout6;
      }
    }
    return toStreakDto(id, s, legs, { holder, redeemed, payout6 }, updatedAt);
  }

  private async readListing(listingId: bigint): Promise<MarketListing> {
    return (await this.ely.readContract({
      address: this.a.market as Address,
      abi: kymaMarketAbi,
      functionName: "listingOf",
      args: [listingId],
    })) as unknown as MarketListing;
  }

  private async isValid(listingId: string): Promise<boolean> {
    return (await this.ely.readContract({
      address: this.a.market as Address,
      abi: kymaMarketAbi,
      functionName: "isValid",
      args: [BigInt(listingId)],
    })) as boolean;
  }

  private async upsertListing(listingId: bigint, createdAt: number) {
    if (!this.a.market) return;
    const l = await this.readListing(listingId);
    if (!l.active) return;
    const streak = await this.stored(l.tokenId);
    await this.store.upsertListing(toListingDto(listingId, l, streak, createdAt));
  }

  /** Listings carry a streak snapshot; a new nonce or a new holder can also make a listing unbuyable. */
  private async syncListings(changed: Map<bigint, StreakDto>) {
    if (!this.a.market) return;
    for (const l of await this.store.listings()) {
      const s = changed.get(BigInt(l.tokenId));
      if (!s) continue;
      if (!(await this.isValid(l.id).catch(() => true))) {
        await this.store.deleteListing(l.id);
        continue;
      }
      await this.store.upsertListing({ ...l, streak: s } satisfies ListingDto);
    }
  }

  /** Expired listings disappear on their own; there is no event for that. */
  private async pruneLoop() {
    for (;;) {
      await sleep(PRUNE_MS);
      try {
        const now = Math.floor(Date.now() / 1000);
        for (const l of await this.store.listings()) if (l.expiry < now) await this.store.deleteListing(l.id);
      } catch (e) {
        this.log(`listing prune failed: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
}

export async function startEventLoops(w: ChainWatcher, store: Store, log: (m: string) => void) {
  new Indexer(w, store, log).start();
  log(`event loops: HyperEVM vault${config.addresses.registry ? " + registry" : ""}, Elysium ${config.addresses.market ? "streaks + market" : "streaks"}`);
}
