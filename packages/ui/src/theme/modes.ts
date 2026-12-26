/**
 * The color tokens of both themes. `styles.css` repeats these values as CSS variables; `theme.test.ts`
 * fails when the two drift apart, and `contrast.test.ts` checks every text and UI pair for WCAG AA.
 *
 * Dark is not inverted light: surfaces step up in lightness, borders are softer, accents are lighter and
 * less saturated. Each semantic color has a fill (a button background that carries white text) and a
 * `*Text` twin (the same hue as readable text on the page).
 */
export interface ThemeTokens {
  bg: string;
  surface: string;
  surface2: string;
  fg: string;
  fgMuted: string;
  /** Decorative borders and dividers. */
  line: string;
  /** Borders that identify a control (inputs, switch tracks); at least 3:1 against the page. */
  lineStrong: string;
  accent: string;
  accentText: string;
  keep: string;
  keepText: string;
  borderline: string;
  borderlineText: string;
  danger: string;
  dangerText: string;
  /** Focus ring. */
  ring: string;
}

export type ThemeMode = "light" | "dark";

export const LIGHT: ThemeTokens = {
  bg: "#F7F7F8",
  surface: "#FFFFFF",
  surface2: "#EFF0F3",
  fg: "#14161B",
  fgMuted: "#585E6E",
  line: "#E1E3E8",
  lineStrong: "#7A7F8E",
  accent: "#4F46E5",
  accentText: "#4338CA",
  keep: "#0B7A55",
  keepText: "#0B7A55",
  borderline: "#B45309",
  borderlineText: "#9A4308",
  danger: "#D1242F",
  dangerText: "#C21F2A",
  ring: "#4F46E5",
};

export const DARK: ThemeTokens = {
  bg: "#0D0E11",
  surface: "#15171B",
  surface2: "#1D1F25",
  fg: "#ECEDF0",
  fgMuted: "#A0A5B1",
  line: "#272A31",
  lineStrong: "#6B7180",
  accent: "#5B58E6",
  accentText: "#A5A8FF",
  keep: "#0F8559",
  keepText: "#4FD6A2",
  borderline: "#B45309",
  borderlineText: "#F2B25C",
  danger: "#D42F3B",
  dangerText: "#FF8A91",
  ring: "#A5A8FF",
};

export const THEMES: Record<ThemeMode, ThemeTokens> = { light: LIGHT, dark: DARK };
