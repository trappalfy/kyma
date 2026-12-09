/**
 * Generates vectors/random.json: deterministic pseudo-random streaks computed by packages/core.
 * Foundry (contracts/hyperevm/test/StreakMathVectors.t.sol) reads the same file and must match bit for bit.
 * Neutral asset names only (ASSET_A, ASSET_B) per brief §0.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ONE8, runStreak } from "../src/math";

let seed = 0x6b796d61; // "kyma"
function rnd(): number {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 0x1_0000_0000;
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

const STATUS = { live: 0, won: 1, busted: 2, closed: 3 } as const;
const cases: Record<string, unknown>[] = [];
for (let n = 0; cases.length < 64; n++) {
  const legs = 2 + Math.floor(rnd() * 4);
  const stake6 = BigInt(20_000_000 + Math.floor(rnd() * 980_000_000));
  const bankBps = pick([0n, 2_500n, 5_000n]);
  const lot8 = pick([1_000_000n, ONE8]);
  const openFeeBps = pick([0n, 50n, 100n, 200n]);
  const settleFeeBps = pick([0n, 14n, 7n]);
  const maxLegValue6 = rnd() < 0.2 ? BigInt(100_000_000 + Math.floor(rnd() * 900_000_000)) : 0n;
  const px8: bigint[] = [];
  const sf8: bigint[] = [];
  const fillBps: bigint[] = [];
  for (let i = 0; i < legs; i++) {
    px8.push(BigInt(10_000_000 + Math.floor(rnd() * 75_000_000))); // 0.10..0.85
    const r = rnd();
    sf8.push(r < 0.7 ? ONE8 : r < 0.95 ? 0n : ONE8 / 2n);
    fillBps.push(rnd() < 0.85 ? 10_000n : BigInt(5_000 + Math.floor(rnd() * 5_000)));
  }
  const run = runStreak(
    { stake6, openFeeBps, bankBps, settleFeeBps, lot8, maxLegValue6: maxLegValue6 || undefined },
    px8.map((px, i) => ({ px8: px, sf8: sf8[i]!, fillBps: fillBps[i]! })),
  );
  const used = run.rows.length;
  const nums = [...run.rows.flatMap((r) => [r.shares8, r.value6, r.payout6]), run.value6];
  if (nums.some((v) => v > BigInt(Number.MAX_SAFE_INTEGER))) continue; // keep JSON numbers exact
  cases.push({
    name: `ASSET_A_ASSET_B_${String(cases.length).padStart(2, "0")}`,
    stake6: Number(stake6),
    openFeeBps: Number(openFeeBps),
    bankBps: Number(bankBps),
    settleFeeBps: Number(settleFeeBps),
    lot8: Number(lot8),
    maxLegValue6: Number(maxLegValue6),
    px8: px8.slice(0, used).map(Number),
    sf8: sf8.slice(0, used).map(Number),
    fillBps: fillBps.slice(0, used).map(Number),
    expectShares8: run.rows.map((r) => Number(r.shares8)),
    expectRest6: run.rows.map((r) => Number(r.rest6)),
    expectPayout6: run.rows.map((r) => Number(r.payout6)),
    expectValue6: run.rows.map((r) => Number(r.value6)),
    expectFinal6: Number(run.value6),
    expectStatus: STATUS[run.status],
  });
}


const out = fileURLToPath(new URL("../vectors/random.json", import.meta.url));
writeFileSync(out, JSON.stringify({ source: "packages/core/scripts/gen-vectors.ts", cases }, null, 1) + "\n");
console.log(`wrote ${cases.length} cases to ${out}`);
