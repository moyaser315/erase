import { MUTED, PALETTE } from "./tokens.ts";

/** Names and ids that mean "no topic": unlabeled posts, the built-in no-text category. */
const NEUTRAL = new Set(["-1", "unlabeled", "no topic", "other", ""]);

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * A stable color for a topic from its name or id: the same key gives the same color on every screen
 * and every launch. Neutral keys get the muted gray. Two topics can share a color; use
 * `assignColors` when a screen shows many at once and they must differ.
 */
export function categoryColor(key: string | number): string {
  const k = String(key).trim().toLowerCase();
  if (NEUTRAL.has(k)) return MUTED;
  return PALETTE[hash(k) % PALETTE.length]!;
}

/** Distinct colors in display order (first 16 get distinct hues); neutral keys stay muted. */
export function assignColors(keys: readonly (string | number)[]): Map<string, string> {
  const out = new Map<string, string>();
  let next = 0;
  for (const key of keys) {
    const k = String(key);
    if (out.has(k)) continue;
    if (NEUTRAL.has(k.trim().toLowerCase())) out.set(k, MUTED);
    else out.set(k, PALETTE[next++ % PALETTE.length]!);
  }
  return out;
}
