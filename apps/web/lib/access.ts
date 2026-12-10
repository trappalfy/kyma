import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Pre-launch gate. Server-only: proxy.ts calls it on every page request.
 *
 * While SITE_ACCESS_KEY is set, visitors see /soon ("in development") on every page. Opening /access/<key> once sets
 * a cookie on that browser and the whole site opens for it. The key itself lives only in the server environment
 * (Railway variable, never in git); the cookie holds an HMAC of it, so changing the key signs everyone out.
 * Unset or empty SITE_ACCESS_KEY: the gate is off and the site is public.
 */

export const ACCESS_COOKIE = "kyma_access";
export const ACCESS_PREFIX = "/access/";
/** How long one visit to the access link lasts on a browser. */
export const ACCESS_MAX_AGE_SEC = 180 * 24 * 3600;

const TAG = "kyma-access-v1";

/** The key from the environment, read at request time; "" when the gate is off. */
export function accessKey(): string {
  return (process.env.SITE_ACCESS_KEY ?? "").trim();
}

function sign(key: string): Buffer {
  return createHmac("sha256", key).update(TAG).digest();
}

/** Cookie value for the current key. */
export function accessToken(key: string): string {
  return sign(key).toString("hex");
}

/** True when the cookie was issued for the current key. */
export function tokenValid(token: string | undefined, key: string): boolean {
  if (!token || !key || !/^[0-9a-f]{64}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(token, "hex"), sign(key));
}

/** True when the candidate from /access/<candidate> is the key. Compared as HMACs, so in constant time. */
export function keyMatches(candidate: string, key: string): boolean {
  if (!candidate || !key) return false;
  return timingSafeEqual(sign(candidate), sign(key));
}

/** The candidate key from an /access/<candidate> path, or null for any other path. */
export function candidateFrom(pathname: string): string | null {
  if (!pathname.startsWith(ACCESS_PREFIX)) return null;
  const raw = pathname.slice(ACCESS_PREFIX.length).replace(/\/+$/, "");
  if (!raw || raw.includes("/")) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}
