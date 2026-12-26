// Text helpers: name folding, name sanitizing, tiny stable hash.

const DIACRITICS = /[\u064B-\u065F\u0670\u0640]/gu;
const ALEF = /[أإآٱ]/gu;

/** Case and Arabic spelling folded, for matching only. */
export function fold(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(DIACRITICS, "")
    .replace(ALEF, "ا")
    .replace(/ى/gu, "ي")
    .replace(/ة/gu, "ه")
    .replace(/\s+/gu, " ")
    .trim();
}

const NAME_MAX = 60;

/** A topic name safe to export: no handles, no links, one line, capped. Empty when nothing is left. */
export function cleanName(raw: string): string {
  const s = raw
    .normalize("NFC")
    .replace(/https?:\/\/\S+/giu, " ")
    .replace(/(^|[^\p{L}\p{N}_])@[\p{L}\p{N}_]+/gu, "$1")
    .replace(/[\u202A-\u202E\u2066-\u2069]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return [...s].slice(0, NAME_MAX).join("").trim();
}

/** Free text written by the user: same cleaning, longer cap. */
export function cleanUserText(raw: string, max = 600): string {
  const s = raw.normalize("NFC").replace(/[\u202A-\u202E\u2066-\u2069]/gu, "").replace(/[ \t]+/gu, " ").trim();
  return [...s].slice(0, max).join("");
}

/** FNV-1a over UTF-16 code units, 8 hex digits. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function compareText(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

export function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

export function hasArabic(s: string): boolean {
  return /\p{Script=Arabic}/u.test(s);
}
