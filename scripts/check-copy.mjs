#!/usr/bin/env node
/**
 * Brief §0/§11 copy rules for everything a visitor reads (site, app, docs, tour, OG text):
 * never "audited"; no "risk-free", "guaranteed", "can't lose", "sure win", "instant withdrawals to HyperEVM";
 * no "Soon on", "launch soon", "build in public"; no long dashes or arrows in English text; no emoji;
 * no tickers beyond BTC, ETH, HYPE, SOL.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const WEB = join(ROOT, "apps/web");
const SKIP = new Set(["node_modules", ".next", "public", "stubs"]);
const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx|ts|mdx|md)$/.test(name) && !name.endsWith(".d.ts") && name !== "AGENTS.md" && name !== "CLAUDE.md") files.push(p);
  }
}
walk(join(WEB, "app"));
walk(join(WEB, "components"));
walk(join(WEB, "lib"));
files.push(join(ROOT, "packages/core/src/params.ts")); // validation copy

const RULES = [
  { name: "audited", re: /\baudited\b/i },
  { name: "risk-free", re: /risk[- ]free/i },
  { name: "guaranteed", re: /\bguarantee(d|s)?\b/i },
  { name: "can't lose", re: /\b(can['’]?t|cannot|can not) lose\b/i },
  { name: "sure win", re: /\bsure win\b/i },
  { name: "instant withdrawals", re: /instant withdrawals?/i },
  { name: "Soon on", re: /\bsoon on\b/i },
  { name: "launch soon", re: /launch(ing)? soon/i },
  { name: "build in public", re: /build(ing)? in public/i },
  { name: "long dash", re: /[—–]/ },
  { name: "arrow", re: /[←-⇿⟵-⟿]|(?<![-=])->(?!>)|=>\s*[A-Z][a-z]+ [a-z]/ },
  { name: "emoji", re: /\p{Extended_Pictographic}/u },
  { name: "unknown ticker", re: /\b(DOGE|XRP|PEPE|BNB|ADA|AVAX|LINK|PURR|TRUMP|FARTCOIN|kPEPE)\b/ },
];

// Only scan text a visitor can read: string literals, JSX text and MDX prose. Code comments are skipped.
function visibleText(src, file) {
  if (file.endsWith(".mdx") || file.endsWith(".md")) return src.split("\n").map((l) => (l.trim().startsWith("import ") || l.trim().startsWith("export ") ? "" : l));
  return src.split("\n").map((l) => {
    const t = l.trim();
    if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return "";
    const noComment = l.replace(/\s\/\/\s.*$/, "");
    const strings = [...noComment.matchAll(/"([^"\\]|\\.)*"|'([^'\\]|\\.)*'|`([^`\\]|\\.)*`/g)].map((m) => m[0]).join(" ");
    const jsxText = [...noComment.matchAll(/>([^<>{}]+)</g)].map((m) => m[1]).join(" ");
    const bareJsx = /^[A-Za-z][^=;{}()<>]*[.,:]?$/.test(t) && !/^(import|export|return|const|let|if|else|type|interface)\b/.test(t) ? t : "";
    return `${strings} ${jsxText} ${bareJsx}`;
  });
}

const hits = [];
for (const f of files) {
  const lines = visibleText(readFileSync(f, "utf8"), f);
  lines.forEach((line, i) => {
    if (/no external audit|not audited|has not been audited|have had no external audit/i.test(line) && !/\baudited\b(?![^.]*\bno\b)/i.test(line.replace(/not audited|has not been audited/gi, ""))) return;
    for (const r of RULES) {
      if (r.name === "arrow" && /=>/.test(line) && !/[←-⇿]/.test(line) && !/->/.test(line)) continue;
      if (r.re.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1}  ${r.name}: ${line.trim().slice(0, 140)}`);
    }
  });
}
if (hits.length) {
  console.error(`check-copy: ${hits.length} problem(s)\n` + hits.join("\n"));
  process.exit(1);
}
console.log(`check-copy: ok (${files.length} files)`);
