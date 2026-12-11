import { describe, expect, it } from "vitest";
import { BACKFILL_PER_TICK, RECENT_BLOCKS, TicketCursor } from "../src/ticket-cursor";

describe("TicketCursor", () => {
  it("starts with the newest blocks on the private node and the lookback as backfill", () => {
    const cur = new TicketCursor(2_000n);
    const { recent, old } = cur.plan(10_000n);
    expect(recent).toEqual({ from: 10_000n - RECENT_BLOCKS + 1n, to: 10_000n });
    expect(old).toEqual({ from: 8_001n, to: 8_001n + BACKFILL_PER_TICK - 1n });
    expect(cur.backfill).toEqual({ from: 8_001n, to: 9_900n });
  });

  it("works the backfill down one slice per tick while the newest blocks keep up", () => {
    const cur = new TicketCursor(2_000n);
    let p = cur.plan(10_000n);
    cur.recentDone(p.recent!.to);
    cur.oldDone(p.old!.to);
    expect(cur.backfill).toEqual({ from: 8_501n, to: 9_900n });

    p = cur.plan(10_060n);
    expect(p.recent).toEqual({ from: 10_001n, to: 10_060n });
    expect(p.old).toEqual({ from: 8_501n, to: 9_000n });
    cur.recentDone(p.recent!.to);
    cur.oldDone(p.old!.to);

    for (const head of [10_120n, 10_180n]) {
      p = cur.plan(head);
      cur.recentDone(p.recent!.to);
      cur.oldDone(p.old!.to);
    }
    expect(cur.backfill).toBeNull();
    expect(cur.behind).toBe(0n);
    expect(cur.plan(10_240n).old).toBeNull();
  });

  it("a failed backfill slice stays; the newest blocks are still scanned", () => {
    const cur = new TicketCursor(2_000n);
    let p = cur.plan(10_000n);
    cur.recentDone(p.recent!.to); // the public RPC rate limited: oldDone not called
    p = cur.plan(10_050n);
    expect(p.old?.from).toBe(8_001n);
    expect(p.recent).toEqual({ from: 10_001n, to: 10_050n });
  });

  it("a late tick moves the blocks the node no longer serves into the backfill", () => {
    const cur = new TicketCursor(0n);
    let p = cur.plan(10_000n);
    expect(p.old).toBeNull();
    cur.recentDone(p.recent!.to);
    p = cur.plan(10_300n);
    expect(p.recent).toEqual({ from: 10_201n, to: 10_300n });
    expect(cur.backfill).toEqual({ from: 10_001n, to: 10_200n });
    expect(p.old).toEqual({ from: 10_001n, to: 10_200n });
  });

  it("a failed recent scan is retried; the part the node no longer serves goes to the backfill", () => {
    const cur = new TicketCursor(0n);
    let p = cur.plan(10_000n); // recent scan fails: recentDone not called
    p = cur.plan(10_050n);
    expect(p.recent).toEqual({ from: 9_951n, to: 10_050n });
    expect(cur.backfill).toEqual({ from: 9_901n, to: 9_950n });
    p = cur.plan(10_150n); // fails again
    expect(p.recent).toEqual({ from: 10_051n, to: 10_150n });
    expect(cur.backfill).toEqual({ from: 9_901n, to: 10_050n });
  });
});
