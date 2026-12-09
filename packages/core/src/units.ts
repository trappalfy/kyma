/** Conversions between decimal strings and fixed-point bigints. No floats on the money path. */

export function parseFixed(value: string, decimals: number): bigint {
  const s = value.trim();
  if (!/^-?\d*(\.\d*)?$/.test(s) || s === "" || s === "." || s === "-") throw new Error(`not a number: ${value}`);
  const neg = s.startsWith("-");
  const [intPart = "0", frac = ""] = (neg ? s.slice(1) : s).split(".");
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  const v = BigInt(intPart || "0") * 10n ** BigInt(decimals) + BigInt(fracPadded || "0");
  return neg ? -v : v;
}

export function formatFixed(value: bigint, decimals: number, maxFrac = decimals, minFrac = 0): string {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const int = v / base;
  let frac = (v % base).toString().padStart(decimals, "0").slice(0, maxFrac);
  frac = frac.replace(/0+$/, "");
  if (frac.length < minFrac) frac = frac.padEnd(minFrac, "0");
  const intStr = int.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${intStr}${frac ? "." + frac : ""}`;
}

export const usdc6 = (s: string) => parseFixed(s, 6);
export const px8 = (s: string) => parseFixed(s, 8);
export const sz8 = (s: string) => parseFixed(s, 8);

/** "1,234.56" style for UI. */
export function formatUsdc(v6: bigint, frac = 2): string {
  return formatFixed(v6, 6, frac, frac);
}

/** Price 0.52 style. */
export function formatPx(v8: bigint, frac = 2): string {
  return formatFixed(v8, 8, frac, frac);
}

export function formatMultiple(m: number, frac = 2): string {
  if (!Number.isFinite(m)) return "-";
  return `${m.toFixed(frac)}×`;
}

/** HyperCore USDC (8 decimals) → EVM USDC (6 decimals), floored. */
export function core8ToEvm6(v8: bigint): bigint {
  return v8 / 100n;
}

export function evm6ToCore8(v6: bigint): bigint {
  return v6 * 100n;
}
