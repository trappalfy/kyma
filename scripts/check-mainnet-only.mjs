#!/usr/bin/env node
/**
 * Brief §0: mainnet only. Fails if code or config mentions a testnet chain id (998, 99801), testnet RPCs, faucets,
 * a mainnet/testnet switch or *_TESTNET_* variables. Scans apps/, packages/, contracts/ (own sources only) and .env.example.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SKIP_DIRS = new Set(["node_modules", ".next", ".turbo", "out", "cache", "broadcast", "data", "dist", "coverage", ".git"]);
// build output folders (.next, .next-check, ...) hold third-party bundles, not our code
const skipDir = (name) => SKIP_DIRS.has(name) || name.startsWith(".next");
const EXT = /\.(ts|tsx|js|mjs|cjs|json|sol|md|mdx|toml|yaml|yml|env|example|css|html)$/;
const RULES = [
  { name: "testnet chain id 998", re: /(?<![\w.$])998(?![\w.])/ },
  { name: "Elysium testnet chain id 99801", re: /(?<![\w.$])99801(?![\w.])/ },
  { name: "testnet", re: /testnet/i },
  { name: "faucet", re: /faucet/i },
  { name: "_TESTNET_ variable", re: /_TESTNET_/ },
];
// Lines that state the rule itself are allowed (e.g. docs saying there is no testnet build).
const ALLOW_LINE = /(no testnet|not on testnet|never a testnet|mainnet only|check-mainnet-only)/i;

const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skipDir(name)) continue;
    // forge dependencies (contracts/<project>/lib next to foundry.toml) are third-party code
    if (name === "lib" && existsSync(join(dir, "foundry.toml"))) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (EXT.test(name) && !/\.lock$|lock\.(json|yaml)$/.test(name)) files.push(p);
  }
}
for (const d of ["apps", "packages", "contracts"]) walk(join(ROOT, d));
files.push(join(ROOT, ".env.example"));

const hits = [];
for (const f of files) {
  if (f.endsWith("seed/daily-markets.json") || f.endsWith("mark-paths.ts") || /vectors\/.*\.json$/.test(f) || /\.svg$/.test(f)) continue;
  const lines = readFileSync(f, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (ALLOW_LINE.test(line)) return;
    for (const r of RULES) if (r.re.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1}  ${r.name}: ${line.trim().slice(0, 140)}`);
  });
}
if (hits.length) {
  console.error(`check-mainnet-only: ${hits.length} problem(s)\n` + hits.join("\n"));
  process.exit(1);
}
console.log(`check-mainnet-only: ok (${files.length} files)`);
