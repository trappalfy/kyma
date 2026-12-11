/**
 * Which HyperEVM blocks the keeper scans for the vault's retryable tickets on each tick.
 *
 * The first RPC (a free-tier node) answers eth_getLogs only for the newest ~110 blocks, so the newest blocks are always
 * scanned through it and never wait behind anything else. Older blocks (the lookback after a restart, or the gap when a
 * tick ran late) go to a backfill range that the public RPC works through one slice per tick; when the public RPC rate
 * limits, the backfill waits and the newest blocks are still watched.
 */

/** Newest blocks the free-tier node serves for eth_getLogs, with a margin: it answers 110 back and refuses 130 back. */
export const RECENT_BLOCKS = 100n;
/** Older blocks scanned per tick through the public RPC (its eth_getLogs range limit is 1000 blocks). */
export const BACKFILL_PER_TICK = 500n;
/** Blocks looked back at after a restart, about 20 minutes. */
export const TICKET_LOOKBACK = 2_000n;

export interface BlockRange {
  from: bigint;
  to: bigint;
}

export class TicketCursor {
  /** next block the recent scan starts from; null until the first tick */
  recentFrom: bigint | null = null;
  /** older blocks still to scan */
  backfill: BlockRange | null = null;

  constructor(private readonly lookback: bigint = TICKET_LOOKBACK) {}

  /** The ranges to scan this tick: the newest blocks, and one slice of the backfill. */
  plan(head: bigint): { recent: BlockRange | null; old: BlockRange | null } {
    const edge = head - RECENT_BLOCKS + 1n;
    if (this.recentFrom === null) {
      this.recentFrom = edge;
      if (this.lookback > 0n) this.addBackfill(head - this.lookback + 1n, edge - 1n);
    } else if (this.recentFrom < edge) {
      // the last tick ran late (or its recent scan failed): blocks the node no longer serves move to the backfill
      this.addBackfill(this.recentFrom, edge - 1n);
      this.recentFrom = edge;
    }
    const recent = this.recentFrom <= head ? { from: this.recentFrom, to: head } : null;
    const b = this.backfill;
    const old = b ? { from: b.from, to: b.from + BACKFILL_PER_TICK - 1n < b.to ? b.from + BACKFILL_PER_TICK - 1n : b.to } : null;
    return { recent, old };
  }

  recentDone(to: bigint) {
    this.recentFrom = to + 1n;
  }

  oldDone(to: bigint) {
    const b = this.backfill;
    if (!b) return;
    this.backfill = to >= b.to ? null : { from: to + 1n, to: b.to };
  }

  /** Blocks left in the backfill. */
  get behind(): bigint {
    return this.backfill ? this.backfill.to - this.backfill.from + 1n : 0n;
  }

  private addBackfill(from: bigint, to: bigint) {
    if (from > to) return;
    const b = this.backfill;
    // one covering range: a gap between two pieces is scanned twice at worst, which only repeats a ticket the keeper already tracks
    this.backfill = b ? { from: b.from < from ? b.from : from, to: b.to > to ? b.to : to } : { from, to };
  }
}
