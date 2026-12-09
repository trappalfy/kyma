/**
 * Indexer REST/WS shapes (brief §5.2). Money and prices are decimal strings to keep bigint precision over JSON:
 * usdc = "123.456789", px = "0.52341". Times are unix seconds.
 */
import type { Side, Underlying, StreakStatusName } from "@kyma/core";

export interface BoardSide {
  /** best ask: what buying this side costs now */
  ask: string | null;
  bid: string | null;
  /** 1 / ask */
  multiple: number | null;
}

export interface BoardMarket {
  asset: Underlying;
  outcome: number;
  expiry: number;
  targetPrice: number;
  markPrice: number | null;
  up: BoardSide;
  down: BoardSide;
  /** p_est for a future leg on this asset: 0.50 + typical roll-window spread / 2 (brief §3.3) */
  estNextPx: string;
}

export interface BoardResponse {
  updatedAt: number;
  settlesAt: number;
  roll: { inWindow: boolean; endsAt: number };
  markets: BoardMarket[];
}

export interface HistoryDay {
  asset: Underlying;
  outcome: number;
  expiry: number;
  targetPrice: number;
  settlePrice: number | null;
  /** Yes settle fraction, "1" | "0" | "0.5" */
  yesSettle: string;
  /** Yes VWAP over the first hour of the market (the roll window), null if nothing traded */
  yesEntryPx: string | null;
  /** shares traded in the first hour */
  firstHourVolume: number;
}

export interface HistoryResponse {
  asset: Underlying | "ALL";
  days: HistoryDay[];
}

export interface SampleCellDto {
  index: number;
  expiry: number;
  outcome: number;
  px: string;
  legMultiple: number;
  state: "hit" | "miss" | "partial" | "void";
}

export interface SampleStreakResponse {
  asset: Underlying;
  side: Side;
  cells: SampleCellDto[];
  status: "won" | "busted" | "closed" | "live";
  bustedOn?: number;
  multiple: number;
}

export interface StreakLegDto {
  index: number;
  asset: Underlying;
  side: Side;
  outcome: number | null;
  expiry: number | null;
  px: string | null;
  shares: string | null;
  result: "hit" | "miss" | "partial" | null;
}

export interface StreakDto {
  id: string;
  owner: string;
  account: string;
  status: StreakStatusName;
  stake: string;
  bankBps: number;
  legs: StreakLegDto[];
  currentLeg: number;
  value: string;
  banked: string;
  payout: string | null;
  updateNonce: number;
  openedAt: number;
  updatedAt: number;
}

export interface ListingDto {
  id: string;
  tokenId: string;
  seller: string;
  price: string;
  expiry: number;
  updateNonce: number;
  streak: StreakDto | null;
  createdAt: number;
}

export type FeedKind = "opened" | "leg_hit" | "leg_miss" | "busted" | "won" | "paid" | "redeemed" | "sold" | "listed";

export interface FeedEventDto {
  id: string;
  kind: FeedKind;
  streakId: string;
  actor: string | null;
  asset?: Underlying;
  side?: Side;
  leg?: number;
  amount?: string;
  multiple?: number;
  time: number;
  tx?: string;
}

export interface StatsDto {
  activeStreaks: number;
  streaksOpened: number;
  tvl: string;
  paidOut: string;
  live: boolean;
}

export interface StatusDto {
  now: number;
  indexer: { ok: boolean; lastMetaPoll: number | null; lastBookUpdate: number | null; historyDays: number };
  markets: { asset: Underlying; outcome: number | null; expiry: number | null }[];
  contracts: { configured: boolean; vault: string | null; streaks: string | null; market: string | null };
  keeper: { mode: string | null; lastHeartbeat: number | null };
  registry: { lastWrite: number | null; mismatches: string[] };
}

export type StreamMessage =
  | { type: "board"; data: BoardResponse }
  | { type: "feed"; data: FeedEventDto }
  | { type: "streak"; data: StreakDto };
