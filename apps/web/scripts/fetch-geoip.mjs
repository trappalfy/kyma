#!/usr/bin/env node
/**
 * Downloads the DB-IP "IP to Country Lite" database (CC BY 4.0, https://db-ip.com) for the region check in proxy.ts.
 * It is published monthly as dbip-country-lite-YYYY-MM.mmdb.gz; when this month's file is not out yet, the previous
 * month is used.
 *
 *   node apps/web/scripts/fetch-geoip.mjs [outFile] [--force] [--optional]
 *
 * outFile    default apps/web/geo/country.mmdb (git-ignored). The server reads GEOIP_DB_PATH, else <cwd>/geo/country.mmdb.
 * --force    download even if the file is younger than 20 days.
 * --optional on failure print a warning and exit 0 (the region check then lets everyone in); default is exit 1.
 */
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const args = process.argv.slice(2);
const force = args.includes("--force");
const optional = args.includes("--optional");
const outArg = args.find((a) => !a.startsWith("--"));
const out = outArg ? resolve(outArg) : fileURLToPath(new URL("../geo/country.mmdb", import.meta.url));

const MAX_AGE_MS = 20 * 24 * 3600 * 1000;
if (!force && existsSync(out) && Date.now() - statSync(out).mtimeMs < MAX_AGE_MS) {
  console.log(`geoip: ${out} is recent, skipping (use --force to refresh)`);
  process.exit(0);
}

function month(offset) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - offset);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function download() {
  let lastErr = "";
  for (const offset of [0, 1]) {
    const url = `https://download.db-ip.com/free/dbip-country-lite-${month(offset)}.mmdb.gz`;
    const res = await fetch(url, { headers: { "User-Agent": "kyma-geoip-fetch" } });
    if (!res.ok) {
      lastErr = `${url}: HTTP ${res.status}`;
      continue;
    }
    const buf = gunzipSync(Buffer.from(await res.arrayBuffer()));
    // an .mmdb ends with its metadata block, marked by this byte sequence
    if (buf.length < 1_000_000 || buf.lastIndexOf(Buffer.from("\xAB\xCD\xEFMaxMind.com", "binary")) < 0) {
      lastErr = `${url}: not an mmdb file (${buf.length} bytes)`;
      continue;
    }
    return { url, buf };
  }
  throw new Error(lastErr || "no download");
}

try {
  const { url, buf } = await download();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(`${out}.tmp`, buf);
  renameSync(`${out}.tmp`, out);
  console.log(`geoip: ${url} -> ${out} (${(buf.length / 1e6).toFixed(1)} MB)`);
} catch (e) {
  const msg = `geoip: download failed: ${e instanceof Error ? e.message : String(e)}`;
  if (optional) {
    console.warn(`${msg}. Continuing without it: the region check lets everyone in until the database is present.`);
    process.exit(0);
  }
  console.error(msg);
  process.exit(1);
}
