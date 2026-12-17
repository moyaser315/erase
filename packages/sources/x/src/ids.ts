import { isoSeconds } from "@erase/core";

const X_ID_RE = /^[0-9]{1,20}$/;
const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

/** An X id: 1–20 ASCII digits (safe in URLs, file names and selectors). */
export function isXId(v: unknown): v is string {
  return typeof v === "string" && X_ID_RE.test(v);
}

/** An X handle without @: 1–15 of letters, digits and underscore. */
export function isXHandle(v: unknown): v is string {
  return typeof v === "string" && X_HANDLE_RE.test(v);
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

/** `https://x.com/<username>/status/<id>`, or null unless both are valid (so nothing else ends up in a link). */
export function postUrl(username: string | null | undefined, id: string): string | null {
  return isXHandle(username) && isXId(id) ? `https://x.com/${username}/status/${id}` : null;
}
