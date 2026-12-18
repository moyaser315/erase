/**
 * Design tokens shared with the prototype, so a topic has the same color on every screen.
 * Every category color keeps at least 3:1 against both themes' surfaces (see `contrast.test.ts`),
 * and the first eight differ in hue and lightness so they stay apart for color-blind readers.
 */
export const PALETTE = [
  "#4775E1", // blue
  "#CC530D", // orange
  "#148A63", // green
  "#CF3DA3", // magenta
  "#8D60DA", // purple
  "#A06F0D", // amber
  "#11859C", // cyan
  "#D84641", // red
  "#56861F", // olive
  "#AA55C6", // orchid
  "#DC3879", // rose
  "#228779", // teal
  "#9A7142", // brown
  "#6770D3", // periwinkle
  "#D6455D", // coral
  "#7A7E0E", // moss
] as const;

export const ACCENT = "#4F46E5";
export const MUTED = "#78808E";
export const KEEP = "#148A63";
export const BORDERLINE = "#A06F0D";
export const DELETE = "#D84641";

export const RELEVANCE_COLORS = { keep: KEEP, borderline: BORDERLINE, off_topic: MUTED } as const;
export const LANG_COLORS = { arabic: KEEP, arabizi: "#CC530D", latin: "#4775E1", none: MUTED } as const;

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

/** A color that is safe to put in a style attribute: a 6-digit hex, else the muted gray. */
export function safeColor(color: string | null | undefined): string {
  return color != null && HEX_RE.test(color) ? color : MUTED;
}
