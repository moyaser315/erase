const X_ID_RE = /^[0-9]{1,20}$/;
const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const WEB_URL_RE = /^https?:\/\//i;

/** An X id: 1–20 ASCII digits (safe in URLs, file names and selectors). */
export function isXId(v: unknown): v is string {
  return typeof v === "string" && X_ID_RE.test(v);
}

/** An X handle without @: 1–15 of letters, digits and underscore. */
export function isXHandle(v: unknown): v is string {
  return typeof v === "string" && X_HANDLE_RE.test(v);
}

/** The URL when its scheme is http or https, else null (no `javascript:`, `data:` or `file:` links). */
export function webUrl(v: string | null): string | null {
  return v !== null && WEB_URL_RE.test(v) ? v : null;
}

/** Compare decimal ID strings numerically (length first, then lexicographic). */
export function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compare strings by Unicode code point, like Python's default string ordering. */
export function compareCodePoints(a: string, b: string): number {
  if (a === b) return 0;
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const ca = ia.next();
    const cb = ib.next();
    if (ca.done) return cb.done ? 0 : -1;
    if (cb.done) return 1;
    const da = ca.value.codePointAt(0)!;
    const db = cb.value.codePointAt(0)!;
    if (da !== db) return da - db;
  }
}

/** Length in code points (Python `len`). */
export function codePointLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/**
 * Round to 6 decimals using the exact binary value, ties to even (Python `round(x, 6)`).
 */
export function round6(x: number): number {
  if (!Number.isFinite(x)) return x;
  // A double is exactly halfway between two 6-decimal values only when it is an odd multiple
  // of 1/128. toFixed breaks those ties away from zero; Python breaks them to even.
  const t = x * 128;
  if (Number.isInteger(t) && Math.abs(t) % 2 === 1) {
    const lo = Math.floor(x * 1e6); // x * 1e6 is an exact half-integer here
    const even = lo % 2 === 0 ? lo : lo + 1;
    return even / 1e6;
  }
  return Number(x.toFixed(6));
}

/** `YYYY-MM-DDTHH:MM:SSZ` for a Date (no milliseconds). */
export function isoSeconds(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/**
 * Parse X's `created_at` (`Thu Dec 11 09:15:02 +0000 2026`) into a UTC ISO string
 * (`2026-12-11T09:15:02Z`). Returns null when the format doesn't match.
 */
export function parseXDate(s: string): string | null {
  const m = /^[A-Za-z]{3} ([A-Za-z]{3}) (\d{1,2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2}) (\d{4})$/.exec(s.trim());
  if (!m) return null;
  const month = MONTHS[m[1]!];
  if (month === undefined) return null;
  const offsetMin = (m[6] === "-" ? -1 : 1) * (Number(m[7]) * 60 + Number(m[8]));
  const ms =
    Date.UTC(Number(m[9]), month, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) - offsetMin * 60_000;
  return isoSeconds(new Date(ms));
}

/** Calendar quarter label (`2021Q1`) of a `YYYY-MM-DD...` UTC timestamp. */
export function quarterOf(iso: string): string {
  const month = Number(iso.slice(5, 7));
  return `${iso.slice(0, 4)}Q${Math.floor((month - 1) / 3) + 1}`;
}

export function utf8Encode(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export function utf8Decode(bytes: Uint8Array): string {
  // ignoreBOM: false strips a leading BOM.
  return new TextDecoder("utf-8").decode(bytes);
}

/** Dot product of row `i` of `a` and row `j` of `b` (both row-major with the same dim). */
export function dotRows(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number, dim: number): number {
  let s = 0;
  const oa = i * dim;
  const ob = j * dim;
  for (let d = 0; d < dim; d++) s += a[oa + d]! * b[ob + d]!;
  return s;
}
