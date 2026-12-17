// Shared checks for values that reach URLs, file names, selectors or the screen. They match
// `prototype/src/erase_proto/schemas/validation.py` exactly (contracts, project file version 2).
import { codePointLength } from "./util.ts";

/** Longest category name, in code points. */
export const LABEL_NAME_MAX = 60;
/** Longest category description, in code points. */
export const LABEL_DESCRIPTION_MAX = 200;

// Python `str.strip()` removes these (Unicode White_Space plus the C0/C1 separators), not JS `trim()`'s set.
const PY_SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const STRIP_RE = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "gu");
// One line, no control characters and none of the Markdown or HTML characters `[ ] ( ) ! < > ` * _ # |`.
const LABEL_NAME_RE = /^[^\x00-\x1f\x7f[\]()!<>`*_#|]+$/u;
const ONE_LINE_RE = /^[^\x00-\x1f\x7f]*$/u;

/** Python `str.strip()`. */
export function pyStrip(s: string): string {
  return s.replace(STRIP_RE, "");
}

/**
 * A category name the model or the user wrote, stripped, when it is valid: 1–60 characters on
 * one line without control or Markdown characters. Null otherwise.
 */
export function labelName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = pyStrip(v);
  const n = codePointLength(s);
  return n >= 1 && n <= LABEL_NAME_MAX && LABEL_NAME_RE.test(s) && isWellFormed(s) ? s : null;
}

/** A category description, stripped, when it is valid: at most 200 characters on one line. Null otherwise. */
export function labelDescription(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = pyStrip(v);
  return codePointLength(s) <= LABEL_DESCRIPTION_MAX && ONE_LINE_RE.test(s) && isWellFormed(s) ? s : null;
}

/** True when the value is a valid category name that needs no stripping. */
export function isLabelName(v: unknown): v is string {
  return labelName(v) === v;
}

/** True for a string of at most `max` characters (code points) on one line, no control characters. */
export function isLine(v: unknown, max: number): v is string {
  return typeof v === "string" && ONE_LINE_RE.test(v) && codePointLength(v) <= max && isWellFormed(v);
}

const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** True when the string has no lone surrogate, so it can be written as UTF-8. */
export function isWellFormed(s: string): boolean {
  return !LONE_SURROGATE_RE.test(s);
}
