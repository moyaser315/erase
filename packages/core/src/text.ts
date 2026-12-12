import { ARABIZI_WORDS, STOPWORDS_AR, STOPWORDS_EN } from "./resources.ts";
import type { LangClass, PostKind } from "./types.ts";
import { codePointLength } from "./util.ts";

// Whitespace as Python's `str.isspace()` / `re` `\s` define it (JS `\s` differs slightly:
// it includes U+FEFF and excludes U+001C–U+001F and U+0085).
const WS = "\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

const ENTITY_RE = /&(amp|lt|gt);/g;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">" };
/** A repost starts with `RT @handle:` (X handles are ASCII letters, digits, underscore). */
export const REPOST_RE = /^RT @([A-Za-z0-9_]+):/;
const RT_PREFIX_RE = /^RT @[A-Za-z0-9_]+: ?/;
const URL_RE = new RegExp(`https?://[^${WS}]+`, "gu");
// The leading run of @mentions: each followed by whitespace or the end of the text.
const LEADING_MENTIONS_RE = new RegExp(`^[${WS}]*(?:@[A-Za-z0-9_]+(?:[${WS}]+|$))+`, "u");
const WS_RUN_RE = new RegExp(`[${WS}]+`, "gu");
const WS_EDGE_RE = new RegExp(`^[${WS}]+|[${WS}]+$`, "gu");

/** Unescape the three HTML entities X uses, in a single pass (`&amp;lt;` → `&lt;`). */
export function unescapeEntities(s: string): string {
  return s.replace(ENTITY_RE, (_, name: string) => ENTITIES[name]!);
}

/** Collapse whitespace runs to one space and trim (Python `" ".join(s.split())`). */
export function collapseWhitespace(s: string): string {
  return s.replace(WS_RUN_RE, " ").replace(WS_EDGE_RE, "");
}

/** The text used for embeddings and labels (spec §2, steps in order). */
export function cleanText(text: string, kind: PostKind): string {
  let s = unescapeEntities(text);
  if (kind === "repost") s = s.replace(RT_PREFIX_RE, "");
  s = s.replace(URL_RE, "");
  if (kind === "reply") s = s.replace(LEADING_MENTIONS_RE, "");
  return collapseWhitespace(s);
}

const ARABIC_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0600, 0x06ff],
  [0x0750, 0x077f],
  [0x08a0, 0x08ff],
  [0xfb50, 0xfdff],
  [0xfe70, 0xfeff],
];
// Basic Latin letters, Latin-1 Supplement letters (minus × and ÷), Latin Extended-A/-B and
// Latin Extended Additional.
const LATIN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x41, 0x5a],
  [0x61, 0x7a],
  [0xc0, 0xd6],
  [0xd8, 0xf6],
  [0xf8, 0x24f],
  [0x1e00, 0x1eff],
];

function inRanges(cp: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  for (const [lo, hi] of ranges) if (cp >= lo && cp <= hi) return true;
  return false;
}

/**
 * Count Arabic and Latin letters. Every code point in the Arabic ranges counts (including
 * Arabic punctuation, digits and marks); Latin counts the letter ranges above.
 */
export function countLetters(s: string): { arabic: number; latin: number } {
  let arabic = 0;
  let latin = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (inRanges(cp, ARABIC_RANGES)) arabic++;
    else if (inRanges(cp, LATIN_RANGES)) latin++;
  }
  return { arabic, latin };
}

// ASCII word boundaries and ASCII-only case folding (no `u` flag), as in the Python
// prototype's `re.IGNORECASE | re.ASCII`.
const ARABIZI_DIGIT_INSIDE_RE = /\b[a-z]*[a-z][2356789][a-z]*\b/i;
const ARABIZI_DIGIT_START_RE = /\b[2356789][a-z]+\b/i;
const ARABIZI_SET: ReadonlySet<string> = new Set(ARABIZI_WORDS.map((w) => w.toLowerCase()));
const TOKEN_RE = /[\p{L}\p{N}]+/gu;

/** Lowercased letter/number runs. */
export function simpleTokens(s: string): string[] {
  return s.toLowerCase().match(TOKEN_RE) ?? [];
}

export function looksArabizi(s: string): boolean {
  if (ARABIZI_DIGIT_INSIDE_RE.test(s) || ARABIZI_DIGIT_START_RE.test(s)) return true;
  let hits = 0;
  for (const tok of simpleTokens(s)) {
    if (ARABIZI_SET.has(tok) && ++hits >= 2) return true;
  }
  return false;
}

/** Language class of a clean_text (spec §2). */
export function langClass(cleanText: string): LangClass {
  const { arabic, latin } = countLetters(cleanText);
  const total = arabic + latin;
  if (total < 3) return "none";
  if (arabic * 2 > total) return "arabic";
  if (looksArabizi(cleanText)) return "arabizi";
  return "latin";
}

// Tashkeel, combining hamza and maddah, superscript alef, Quranic marks, and tatweel.
const ARABIC_MARKS_RE = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g;
const ALEF_VARIANTS_RE = /[\u0623\u0625\u0622\u0671]/g; // أ إ آ ٱ
const ALEF_MAQSURA_RE = /\u0649/g; // ى

/** Arabic normalization for labels: drop Arabic marks and tatweel, unify alef forms (أ إ آ ٱ), ى → ي. */
export function normalizeArabic(s: string): string {
  return s.replace(ARABIC_MARKS_RE, "").replace(ALEF_VARIANTS_RE, "\u0627").replace(ALEF_MAQSURA_RE, "\u064a");
}

function normalizeForLabels(s: string): string {
  return normalizeArabic(s.toLowerCase());
}

/**
 * Stopwords, compared after the same lowercasing and Arabic normalization as tokens
 * (so `على` also removes its normalized form `علي`).
 */
export const STOPWORDS: ReadonlySet<string> = new Set([...STOPWORDS_EN, ...STOPWORDS_AR].map(normalizeForLabels));

// Tokens made only of numbers (any Unicode number category).
const DIGITS_ONLY_RE = /^\p{N}+$/u;

/** Tokenizer for labels and vocabulary (spec §5). */
export function labelTokens(text: string): string[] {
  const out: string[] = [];
  for (const tok of normalizeForLabels(text).match(TOKEN_RE) ?? []) {
    if (codePointLength(tok) < 2) continue;
    if (DIGITS_ONLY_RE.test(tok)) continue;
    if (STOPWORDS.has(tok)) continue;
    out.push(tok);
  }
  return out;
}
