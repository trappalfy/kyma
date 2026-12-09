/**
 * Persistence. Postgres when DATABASE_URL is set (brief §2.4), otherwise JSON files in apps/indexer/data/
 * so the indexer runs locally with no services. Same interface for both.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import type { FeedEventDto, HistoryDay, ListingDto, StreakDto } from "@kyma/sdk";

export interface KV {
  meta: Record<string, unknown>;
}

export interface Store {
  init(): Promise<void>;
  upsertHistory(days: HistoryDay[]): Promise<void>;
  history(): Promise<HistoryDay[]>;
  upsertStreak(s: StreakDto): Promise<void>;
  streaks(): Promise<StreakDto[]>;
  upsertListing(l: ListingDto): Promise<void>;
  deleteListing(id: string): Promise<void>;
  listings(): Promise<ListingDto[]>;
  addFeed(e: FeedEventDto): Promise<boolean>;
  feed(limit: number): Promise<FeedEventDto[]>;
  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, v: unknown): Promise<void>;
}

const histKey = (d: HistoryDay) => `${d.asset}:${d.expiry}`;

export class FileStore implements Store {
  private data = {
    history: {} as Record<string, HistoryDay>,
    streaks: {} as Record<string, StreakDto>,
    listings: {} as Record<string, ListingDto>,
    feed: [] as FeedEventDto[],
    meta: {} as Record<string, unknown>,
  };
  private file: string;
  private dirty = false;
  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, "state.json");
  }
  async init() {
    if (existsSync(this.file)) this.data = { ...this.data, ...JSON.parse(readFileSync(this.file, "utf8")) };
    setInterval(() => this.flush(), 2_000).unref();
  }
  private touch() {
    this.dirty = true;
  }
  flush() {
    if (!this.dirty) return;
    const tmp = this.file + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.data));
    renameSync(tmp, this.file);
    this.dirty = false;
  }
  async upsertHistory(days: HistoryDay[]) {
    for (const d of days) this.data.history[histKey(d)] = d;
    this.touch();
  }
  async history() {
    return Object.values(this.data.history).sort((a, b) => a.expiry - b.expiry);
  }
  async upsertStreak(s: StreakDto) {
    this.data.streaks[s.id] = s;
    this.touch();
  }
  async streaks() {
    return Object.values(this.data.streaks);
  }
  async upsertListing(l: ListingDto) {
    this.data.listings[l.id] = l;
    this.touch();
  }
  async deleteListing(id: string) {
    delete this.data.listings[id];
    this.touch();
  }
  async listings() {
    return Object.values(this.data.listings);
  }
  async addFeed(e: FeedEventDto) {
    if (this.data.feed.some((x) => x.id === e.id)) return false;
    this.data.feed.push(e);
    this.data.feed.sort((a, b) => b.time - a.time);
    if (this.data.feed.length > 2000) this.data.feed.length = 2000;
    this.touch();
    return true;
  }
  async feed(limit: number) {
    return this.data.feed.slice(0, limit);
  }
  async getMeta<T>(key: string) {
    return this.data.meta[key] as T | undefined;
  }
  async setMeta(key: string, v: unknown) {
    this.data.meta[key] = v;
    this.touch();
  }
}

export class PgStore implements Store {
  private pool: pg.Pool;
  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 5 });
  }
  async init() {
    await this.pool.query(`
      create table if not exists kyma_history (key text primary key, expiry bigint not null, body jsonb not null);
      create table if not exists kyma_streaks (id text primary key, body jsonb not null);
      create table if not exists kyma_listings (id text primary key, body jsonb not null);
      create table if not exists kyma_feed (id text primary key, time bigint not null, body jsonb not null);
      create index if not exists kyma_feed_time on kyma_feed (time desc);
      create table if not exists kyma_meta (key text primary key, body jsonb not null);
    `);
  }
  async upsertHistory(days: HistoryDay[]) {
    for (const d of days) {
      await this.pool.query(
        "insert into kyma_history (key, expiry, body) values ($1,$2,$3) on conflict (key) do update set body = excluded.body",
        [histKey(d), d.expiry, d],
      );
    }
  }
  async history() {
    const r = await this.pool.query("select body from kyma_history order by expiry asc");
    return r.rows.map((x) => x.body as HistoryDay);
  }
  async upsertStreak(s: StreakDto) {
    await this.pool.query("insert into kyma_streaks (id, body) values ($1,$2) on conflict (id) do update set body = excluded.body", [s.id, s]);
  }
  async streaks() {
    return (await this.pool.query("select body from kyma_streaks")).rows.map((x) => x.body as StreakDto);
  }
  async upsertListing(l: ListingDto) {
    await this.pool.query("insert into kyma_listings (id, body) values ($1,$2) on conflict (id) do update set body = excluded.body", [l.id, l]);
  }
  async deleteListing(id: string) {
    await this.pool.query("delete from kyma_listings where id = $1", [id]);
  }
  async listings() {
    return (await this.pool.query("select body from kyma_listings")).rows.map((x) => x.body as ListingDto);
  }
  async addFeed(e: FeedEventDto) {
    const r = await this.pool.query("insert into kyma_feed (id, time, body) values ($1,$2,$3) on conflict do nothing", [e.id, e.time, e]);
    return (r.rowCount ?? 0) > 0;
  }
  async feed(limit: number) {
    return (await this.pool.query("select body from kyma_feed order by time desc limit $1", [limit])).rows.map((x) => x.body as FeedEventDto);
  }
  async getMeta<T>(key: string) {
    const r = await this.pool.query("select body from kyma_meta where key = $1", [key]);
    return r.rows[0]?.body as T | undefined;
  }
  async setMeta(key: string, v: unknown) {
    await this.pool.query("insert into kyma_meta (key, body) values ($1,$2) on conflict (key) do update set body = excluded.body", [key, JSON.stringify(v)]);
  }
}

export function makeStore(databaseUrl: string, dataDir: string): Store {
  return databaseUrl ? new PgStore(databaseUrl) : new FileStore(dataDir);
}
