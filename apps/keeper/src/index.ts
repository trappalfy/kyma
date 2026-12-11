/**
 * Kyma keeper (brief §5.1). KEEPER_MODE=dry (default): reads mainnet, plans, simulates, prints, sends nothing.
 * KEEPER_MODE=live sends transactions with KEEPER_PRIVATE_KEY and is switched on by the owner only.
 *
 * Each tick:
 *  1. Daily markets from outcomeMeta -> OutcomeRegistry plan (register inside its window; mismatch alert).
 *  2. Books of all eight sides -> entry plans for probe capitals (what a leg of that size would get right now).
 *  3. Streak duties from the vault (enterLeg slices, confirmLeg, settleLeg, markOutOfBounds, payout, pushUpdates).
 *  4. Retryable tickets to Elysium: watched until executed; one still open after RETRY_STUCK_MIN (10) is alerted
 *     and planned for ArbRetryableTx.redeem.
 *  5. Heartbeat to the indexer (/status) and a JSON plan in apps/keeper/plans/.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { UNDERLYINGS, coinOf, encoding, underlyingIndex, type Underlying } from "@kyma/core";
import { HlInfo, kymaVaultAbi, outcomeRegistryAbi, SYSTEM } from "@kyma/sdk";
import type { Abi } from "viem";
import { describe, loadConfig } from "./config";
import { TicketCursor } from "./ticket-cursor";
import { ARB_RETRYABLE_ABI, connect, execute, executeVaultBatch, loadStreaks, registeredOutcome, registryState, scanTickets, ticketTimeout, vaultParams, type PlannedTx, type TicketStatus, type TxResult } from "./chain";
import {
  accountMismatch,
  chunks,
  dutiesFor,
  entryWindow,
  fmt8,
  inShard,
  iso,
  isStuck,
  needsPayout,
  needsPush,
  planEntry,
  planRegistry,
  slicesFor,
  STATUS,
  DAY,
  type DailyMarket,
} from "./plan";

const c = loadConfig();
const once = process.argv.includes("--once");
const log = (...a: unknown[]) => console.log(`[keeper ${new Date().toISOString()}]`, ...a);

if (c.mode === "live" && !c.privateKey) {
  console.error("KEEPER_MODE=live needs KEEPER_PRIVATE_KEY. Refusing to start.");
  process.exit(1);
}
log("config", describe(c));
if (c.mode === "live") log("LIVE MODE: transactions will be sent from the keeper key.");

const hl = new HlInfo(c.hlInfoUrl);
const ch = connect(c);
const alerted = new Map<string, number>();
const ticketCursor = new TicketCursor();
/** tickets still open on Elysium, rechecked every tick until executed */
const watching = new Map<string, TicketStatus>();
/** set by each tick: something is due soon, so the next tick comes after KEEPER_TICK_MS instead of KEEPER_IDLE_TICK_MS */
let busy = true;

async function alert(key: string, text: string) {
  log("ALERT", text);
  const now = Date.now();
  if ((alerted.get(key) ?? 0) > now - 3_600_000) return;
  alerted.set(key, now);
  if (!c.alertWebhook) return;
  try {
    await fetch(c.alertWebhook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: `Kyma keeper: ${text}`, text: `Kyma keeper: ${text}` }) });
  } catch {
    /* best effort */
  }
}

async function heartbeat(summary: Record<string, unknown>) {
  try {
    await fetch(`${c.indexerUrl}/keeper/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(c.heartbeatToken ? { Authorization: `Bearer ${c.heartbeatToken}` } : {}) },
      body: JSON.stringify({ mode: c.mode, summary }),
    });
  } catch {
    /* indexer down: /status will show a stale heartbeat */
  }
}

async function tick() {
  const now = Math.floor(Date.now() / 1000);
  const plan: { at: string; mode: string; txs: PlannedTx[]; results: TxResult[]; notes: string[]; books: unknown[]; tickets: unknown[] } = {
    at: iso(now),
    mode: c.mode,
    txs: [],
    results: [],
    notes: [],
    books: [],
    tickets: [],
  };

  // the 06:00 UTC roll (registry window, leg entries) always runs on fast ticks
  const sinceRollSec = (((now - 6 * 3600) % DAY) + DAY) % DAY;
  busy = sinceRollSec < c.registryWindowSec + 600 || sinceRollSec > DAY - 300;

  // 1. markets + registry
  const specs = await hl.dailyMarkets();
  const markets: DailyMarket[] = specs
    .filter((s) => (UNDERLYINGS as readonly string[]).includes(s.underlying) && s.expiry > now)
    .map((s) => ({ asset: s.underlying as Underlying, underlying: underlyingIndex(s.underlying as Underlying), outcome: s.outcome, expiry: s.expiry }))
    .sort((a, b) => a.expiry - b.expiry)
    .filter((m, i, all) => all.findIndex((x) => x.asset === m.asset) === i); // today's market per asset
  plan.notes.push(`markets: ${markets.map((m) => `${m.asset}#${m.outcome} exp ${iso(m.expiry)}`).join(", ")}`);
  if (markets.length < 4) await alert("markets-missing", `only ${markets.length}/4 daily markets in outcomeMeta`);

  let windowSec = c.registryWindowSec;
  const reg = c.addresses.registry;
  const known = new Map<string, number | null>();
  if (reg) {
    const st = await registryState(ch, reg).catch(() => null);
    if (st) {
      windowSec = st.windowSec;
      if (st.frozen) await alert("registry-frozen", "OutcomeRegistry is frozen: legs cannot be entered");
    }
    for (const m of markets) known.set(`${Math.floor(m.expiry / DAY)}:${m.underlying}`, await registeredOutcome(ch, reg, Math.floor(m.expiry / DAY), m.underlying).catch(() => null));
  } else {
    plan.notes.push("registry not deployed: register calls are printed only");
  }
  const rp = planRegistry(now, markets, windowSec, (day, u) => known.get(`${day}:${u}`) ?? null);
  plan.notes.push(...rp.notes);
  for (const n of rp.notes) if (n.includes("MISMATCH")) await alert(`mismatch-${n.slice(0, 12)}`, n);
  // 06:10 UTC rule: registry must be written by then
  const sinceRoll = (now - 6 * 3600) % DAY;
  if (c.shard.k === 0 && reg && sinceRoll > 600 && sinceRoll < windowSec && rp.actions.length) await alert("registry-late", "registry not written by 06:10 UTC");
  const lead = c.shard.k === 0; // shard 0 holds the registrar key and watches retryables
  if (lead) for (const a of rp.actions) plan.txs.push({ chain: "hyperevm", to: (reg ?? "0x0000000000000000000000000000000000000000") as `0x${string}`, fn: a.fn, args: a.args, why: `${a.asset}: ${a.note}` });

  // 2. books: what a leg would get right now, per side and probe capital
  for (const m of markets) {
    for (const side of [0, 1] as const) {
      const coin = coinOf(encoding(m.outcome, side));
      const book = await hl.l2Book(coin).catch(() => null);
      if (!book) continue;
      const ask = book.levels[1]?.[0];
      const rows = c.probeCapitals.map((cap) => {
        const e = planEntry({
          book: structuredClone(book),
          capital6: BigInt(cap) * 1_000_000n,
          slices: slicesFor(BigInt(cap) * 1_000_000n, c.rollSlices, c.minSliceValue6),
          windowStart: now,
          windowSec: c.rollWindowSec,
          slipBps: c.slipBps,
          minPx8: c.minLegPx8,
          maxPx8: c.maxLegPx8,
          minFillBps: c.minFillBps,
        });
        return {
          capital: cap,
          shares: e.shares,
          filledPct: Number(e.fillBps) / 100,
          avgPx: e.shares ? +(Number(e.cost6) / 1e6 / e.shares).toFixed(4) : null,
          belowMinFill: e.belowMinFill,
          reason: e.slices.find((s) => s.reason)?.reason,
        };
      });
      plan.books.push({ asset: m.asset, side: side === 0 ? "Up" : "Down", coin, bestAsk: ask ? Number(ask.px) : null, askDepth: (book.levels[1] ?? []).reduce((s, l) => s + Number(l.sz), 0), probes: rows });
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  // 3. streak duties
  const vault = c.addresses.vault;
  if (vault && (await ch.hyper.getCode({ address: vault }).catch(() => undefined))?.length) {
    const p = await vaultParams(ch, vault);
    const streaks = (await loadStreaks(ch, vault)).filter((s) => inShard(s.id, c.shard));
    if (c.shard.n > 1) plan.notes.push(`shard ${c.shard.k}/${c.shard.n}: ${streaks.length} streak(s)`);
    const conf = {
      rollSlices: Number(p.rollSlices),
      rollWindowSec: Number(p.rollWindowSec),
      confirmDelaySec: Number(p.confirmDelaySec),
      minSliceValue6: BigInt(p.minSliceValue6 ?? 0),
    };
    // fast ticks while a leg can be bought or is about to expire (slice times matter); slow ticks otherwise
    busy ||= streaks.some((s) => {
      const st = STATUS[s.status];
      if (st === "Live") return s.legExpiry > 0 && s.legExpiry - now < 300;
      if (st === "Pending" || st === "Rolling") {
        const w = entryWindow(s, now, conf.rollWindowSec);
        return !!w && now >= w.start - 60 && now < w.end;
      }
      return st !== "Paid" && st !== "Redeemed";
    });
    for (const s of streaks)
      for (const d of dutiesFor(s, now, conf)) {
        plan.txs.push({ chain: "hyperevm", to: vault, fn: d.fn, args: d.fn === "enterLeg" ? [d.streakId, d.slice] : [d.streakId], why: `#${s.id}: ${d.why}` });
      }
    // brief §5.3: account balances on HyperCore must match the vault's accounting while a leg is held
    for (const s of streaks) {
      if (!s.held) continue;
      const st = await hl.spotClearinghouseState(s.held.account).catch(() => null);
      if (!st) continue;
      const m = accountMismatch(s.held, st.balances);
      if (m) {
        plan.notes.push(`#${s.id} BALANCE MISMATCH: ${m}`);
        await alert(`balance-${s.id}`, `streak #${s.id} account ${s.held.account}: ${m}`);
      }
    }
    for (const ids of chunks(streaks.filter(needsPayout).map((s) => s.id), 16)) plan.txs.push({ chain: "hyperevm", to: vault, fn: "payout", args: [ids], why: `pay ${ids.length} finished streak(s)` });
    for (const ids of chunks(streaks.filter(needsPush).map((s) => s.id), 32)) plan.txs.push({ chain: "hyperevm", to: vault, fn: "pushUpdates", args: [ids], why: `push ${ids.length} update(s) to Elysium` });
    // gas tank
    const bal = await ch.hyper.getBalance({ address: vault });
    if (bal < BigInt(p.gasTankMin ?? 0)) await alert("gas-tank", `vault gas tank ${Number(bal) / 1e18} HYPE is below the minimum; new streaks are paused`);

    // 4. retryables (incremental scan): one keeper watches them
    if (lead) {
    const head = await ch.hyper.getBlockNumber();
    const { recent, old } = ticketCursor.plan(head);
    const tickets: TicketStatus[] = [];
    const first = (e: unknown) => (e as Error).message.split("\n")[0];
    // a failed scan leaves its blocks in the cursor, so a later tick covers them instead of skipping them
    if (recent)
      await scanTickets(ch, c, vault, recent.from, recent.to).then(
        (t) => (tickets.push(...t), ticketCursor.recentDone(recent.to)),
        (e) => plan.notes.push(`ticket scan failed for blocks ${recent.from}-${recent.to}: ${first(e)}`),
      );
    if (old)
      await scanTickets(ch, c, vault, old.from, old.to, true).then(
        (t) => (tickets.push(...t), ticketCursor.oldDone(old.to)),
        (e) => plan.notes.push(`older blocks ${old.from}-${old.to} wait for the next tick: ${first(e)}`),
      );
    if (ticketCursor.behind) plan.notes.push(`ticket backfill: ${ticketCursor.behind} older block(s) left`);
    const fresh = new Set<string>();
    for (const t of tickets) {
      plan.tickets.push({ ...t, messageNum: t.messageNum.toString() });
      fresh.add(t.ticketId);
      if (t.pending) watching.set(t.ticketId, t);
    }
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [id, t] of watching) {
      if (!fresh.has(id)) {
        const timeout = await ticketTimeout(ch, t.ticketId);
        if (timeout === undefined) {
          watching.delete(id);
          continue;
        }
        t.timeout = timeout;
      }
      if (isStuck(t, nowSec, c.retryStuckSec)) {
        await alert(`ticket-${id}`, `retryable ${id} not executed on Elysium after ${Math.round((nowSec - t.createdAt) / 60)} min (timeout ${t.timeout ? iso(t.timeout) : "?"})`);
        plan.txs.push({ chain: "elysium", to: SYSTEM.elysium.arbRetryableTx, fn: "redeem", args: [t.ticketId], why: "auto-redeem did not run" });
      }
    }
    if (watching.size) plan.notes.push(`${watching.size} retryable ticket(s) still open on Elysium`);
    }
  } else {
    plan.notes.push("vault not deployed: no streak duties, no retryables to watch");
  }

  // execute (dry = simulate/print). Per-streak vault duties go out batched through Multicall3.
  const BATCHED = new Set(["enterLeg", "confirmLeg", "settleLeg", "markOutOfBounds"]);
  for (const tx of plan.txs.filter((t) => !BATCHED.has(t.fn))) {
    const abi = (tx.fn === "register" ? outcomeRegistryAbi : tx.chain === "elysium" ? ARB_RETRYABLE_ABI : kymaVaultAbi) as Abi;
    plan.results.push(await execute(ch, c, tx, abi));
  }
  plan.results.push(...(await executeVaultBatch(ch, c, plan.txs.filter((t) => BATCHED.has(t.fn)))));
  for (const r of plan.results) {
    if (r.tx.fn !== "markOutOfBounds" || (r.outcome !== "simulated-ok" && r.outcome !== "sent")) continue;
    const id = String(r.tx.args[0]);
    await alert(`no-entry-${id}`, `streak #${id} could not enter its leg in its window; it closes and pays back its capital`);
  }

  // print
  log(`tick: ${plan.txs.length} planned call(s)`);
  for (const r of plan.results) log(`  ${r.outcome.padEnd(16)} ${r.tx.chain} ${r.tx.fn}(${r.tx.args.map(String).join(", ")})  ${r.tx.why}${r.detail ? `  [${r.detail}]` : ""}`);
  for (const n of plan.notes) log("  note:", n);
  for (const b of plan.books as { asset: string; side: string; bestAsk: number | null; askDepth: number; probes: { capital: number; filledPct: number; avgPx: number | null; reason?: string }[] }[]) {
    log(
      `  book ${b.asset} ${b.side.padEnd(4)} ask ${b.bestAsk ?? "-"} depth ${Math.round(b.askDepth)} sh | ` +
        b.probes.map((p) => `${p.capital}: ${p.reason ? "skip" : `${p.filledPct.toFixed(0)}% @${p.avgPx ?? "-"}`}`).join("  "),
    );
  }

  busy ||= plan.txs.length > 0 || watching.size > 0;
  savePlan(plan);
  await heartbeat({ planned: plan.txs.length, markets: markets.length, maxLegPx: fmt8(c.maxLegPx8) });
}

/** One JSON per tick in apps/keeper/plans/; only the newest KEEPER_PLANS_KEEP (default 500) stay, so the disk never fills. */
function savePlan(plan: { at: string }) {
  if (c.plansKeep <= 0) return;
  mkdirSync(c.plansDir, { recursive: true });
  writeFileSync(join(c.plansDir, `${plan.at.replace(/[:]/g, "-")}.json`), JSON.stringify(plan, (_, v) => (typeof v === "bigint" ? v.toString() : v), 1));
  const files = readdirSync(c.plansDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - c.plansKeep))) rmSync(join(c.plansDir, f), { force: true });
}

async function main() {
  do {
    try {
      await tick();
    } catch (e) {
      await alert("tick-failed", `tick failed: ${(e as Error).message.split("\n")[0]}`);
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, busy ? c.tickMs : c.idleTickMs));
  } while (true);
}

main();
