import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Reader, type CountryResponse } from "mmdb-lib";

/**
 * Region check for the app (/app). Server-only: proxy.ts calls it on every /app request.
 * The visitor's country comes from their IP (Railway sets X-Real-IP; there is no country header) looked up in the
 * DB-IP "IP to Country Lite" database (CC BY 4.0, https://db-ip.com), downloaded by scripts/fetch-geoip.mjs.
 *
 * Env (server, read at request time):
 *   GEO_BLOCK=off                 disables the check
 *   GEO_BLOCKED_COUNTRIES=US,...  ISO 3166-1 alpha-2 codes; default DEFAULT_BLOCKED
 *   GEOIP_DB_PATH                 the .mmdb file; default <cwd>/geo/country.mmdb
 * A missing database, a private or unknown IP, or an IP the database does not know: the visitor is let in.
 */

/** United States, Cuba, Iran, North Korea, Syria. Crimea, Donetsk and Luhansk are regions, not countries: the Terms cover them. */
export const DEFAULT_BLOCKED = ["US", "CU", "IR", "KP", "SY"] as const;

/** Parse a comma list of ISO codes; empty or unset gives the default. */
export function parseBlockedList(raw: string | undefined): string[] {
  const list = (raw ?? "")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c));
  return list.length ? list : [...DEFAULT_BLOCKED];
}

/** True when the country code is on the list. Unknown codes are never blocked. */
export function countryBlocked(code: string | null | undefined, list: readonly string[]): boolean {
  if (!code) return false;
  return list.includes(code.toUpperCase());
}

/** The visitor's IP: X-Real-IP (set by Railway's edge), else the first X-Forwarded-For entry. */
export function clientIp(headers: Headers): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return stripPort(real);
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd ? stripPort(fwd) : null;
}

function stripPort(ip: string): string {
  if (ip.startsWith("[")) return ip.slice(1, ip.indexOf("]"));
  // IPv4 with a port ("1.2.3.4:5678"); IPv6 has more than one colon and is left alone
  return /^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip) ? ip.slice(0, ip.indexOf(":")) : ip;
}

/** Loopback, private, link-local and carrier-grade NAT ranges: never looked up. */
export function isPrivateIp(ip: string): boolean {
  const v4 = ip.toLowerCase().startsWith("::ffff:") ? ip.slice(7) : ip;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v4);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  const s = ip.toLowerCase();
  return s === "::1" || s === "::" || s.startsWith("fc") || s.startsWith("fd") || s.startsWith("fe8") || s.startsWith("fe9") || s.startsWith("fea") || s.startsWith("feb");
}

let reader: Reader<CountryResponse> | null | undefined;

function db(): Reader<CountryResponse> | null {
  if (reader !== undefined) return reader;
  // Runtime-only paths: the magic comments keep Turbopack's file tracing from pulling the whole project into the
  // standalone output. The Docker image sets GEOIP_DB_PATH.
  const path = process.env.GEOIP_DB_PATH || join(/* turbopackIgnore: true */ process.cwd(), "geo", "country.mmdb");
  try {
    reader = new Reader<CountryResponse>(readFileSync(/* turbopackIgnore: true */ path));
  } catch {
    console.warn(`[geo] no IP country database at ${path}; the region check lets everyone in. Run: node apps/web/scripts/fetch-geoip.mjs`);
    reader = null;
  }
  return reader;
}

/** ISO country code for an IP, or null when unknown. */
export function countryOf(ip: string): string | null {
  if (isPrivateIp(ip)) return null;
  try {
    return db()?.get(ip)?.country?.iso_code ?? null;
  } catch {
    return null; // not a valid IP
  }
}

/** The region decision for one request. */
export function regionBlocked(headers: Headers): { blocked: boolean; country: string | null } {
  if ((process.env.GEO_BLOCK ?? "").toLowerCase() === "off") return { blocked: false, country: null };
  const ip = clientIp(headers);
  const country = ip ? countryOf(ip) : null;
  return { blocked: countryBlocked(country, parseBlockedList(process.env.GEO_BLOCKED_COUNTRIES)), country };
}
