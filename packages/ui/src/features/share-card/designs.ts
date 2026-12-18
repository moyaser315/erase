export type DesignId = "eras" | "topics" | "hours" | "thenNow";
export type SizeId = "x" | "portrait" | "square";
export type CardTheme = "light" | "dark";

export const DESIGN_IDS: readonly DesignId[] = ["eras", "topics", "hours", "thenNow"];
export const SIZE_IDS: readonly SizeId[] = ["x", "portrait", "square"];

export const SIZES: Record<SizeId, { width: number; height: number }> = {
  x: { width: 1200, height: 675 },
  portrait: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
};

export interface Include {
  numbers: boolean;
  languages: boolean;
  weekdays: boolean;
  handle: boolean;
}

export const DEFAULT_INCLUDE: Include = { numbers: true, languages: true, weekdays: true, handle: false };

export interface ThemeColors {
  bg: string;
  bg2: string;
  fg: string;
  muted: string;
  track: string;
  glow: string;
}

export const CARD_COLORS: Record<CardTheme, ThemeColors> = {
  light: { bg: "#FFFFFF", bg2: "#EAF4FD", fg: "#0F1419", muted: "#536471", track: "#E3E8EC", glow: "rgba(29,155,240,0.18)" },
  dark: { bg: "#0A0E13", bg2: "#12202E", fg: "#F2F4F5", muted: "#93A1AE", track: "#222B34", glow: "rgba(29,155,240,0.28)" },
};
