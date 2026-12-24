import { DECIMALS } from "./net";

const UNIT = 10n ** BigInt(DECIMALS);

/** "12.5" to 125000000n. Null when it is not a plain positive decimal. */
export function parseAmount(text: string): bigint | null {
  const m = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!m) return null;
  const v = BigInt(m[1]) * UNIT + BigInt((m[2] ?? "").padEnd(DECIMALS, "0"));
  return v > 0n ? v : null;
}

/** 125000000n to "12.5". Exact, never rounded. */
export function formatAmount(v: bigint): string {
  const sign = v < 0n ? "-" : "";
  const a = v < 0n ? -v : v;
  const frac = (a % UNIT).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return `${sign}${(a / UNIT).toLocaleString("en-GB")}${frac && `.${frac}`}`;
}
