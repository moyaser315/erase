import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrast } from "./contrast.ts";
import { DARK, LIGHT, THEMES, type ThemeMode, type ThemeTokens } from "./modes.ts";
import { MUTED, PALETTE } from "./tokens.ts";

const WHITE = "#FFFFFF";
const TEXT = 4.5;
const UI = 3;
const SURFACES = ["bg", "surface", "surface2"] as const;

describe.each(["light", "dark"] as ThemeMode[])("%s theme contrast", (mode) => {
  const t: ThemeTokens = THEMES[mode];

  it("body and muted text pass AA on every surface", () => {
    for (const s of SURFACES) {
      expect(contrast(t.fg, t[s]), `fg on ${s}`).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(t.fgMuted, t[s]), `fgMuted on ${s}`).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("accent, green, amber and red text pass AA on every surface", () => {
    for (const s of SURFACES) {
      for (const key of ["accentText", "keepText", "borderlineText", "dangerText"] as const) {
        expect(contrast(t[key], t[s]), `${key} on ${s}`).toBeGreaterThanOrEqual(TEXT);
      }
    }
  });

  it("white text on every fill passes AA", () => {
    for (const key of ["accent", "keep", "borderline", "danger"] as const) {
      expect(contrast(WHITE, t[key]), `white on ${key}`).toBeGreaterThanOrEqual(TEXT);
    }
  });

  it("control borders, focus ring and the semantic fills pass 3:1 on every surface", () => {
    for (const s of SURFACES) {
      for (const key of ["lineStrong", "ring", "accent", "keep", "danger"] as const) {
        expect(contrast(t[key], t[s]), `${key} on ${s}`).toBeGreaterThanOrEqual(UI);
      }
    }
  });

  it("topic colors and the no-topic gray pass 3:1 on every surface", () => {
    for (const color of [...PALETTE, MUTED]) {
      for (const s of SURFACES) expect(contrast(color, t[s]), `${color} on ${s}`).toBeGreaterThanOrEqual(UI);
    }
  });
});

describe("styles.css matches modes.ts", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const names: Record<keyof ThemeTokens, string> = {
    bg: "bg", surface: "surface", surface2: "surface-2", fg: "fg", fgMuted: "fg-muted", line: "line",
    lineStrong: "line-strong", accent: "accent", accentText: "accent-text", keep: "keep", keepText: "keep-text",
    borderline: "borderline", borderlineText: "borderline-text", danger: "danger", dangerText: "danger-text", ring: "ring",
  };
  it.each([
    ["light", LIGHT, ":root {"],
    ["dark", DARK, ':root[data-theme="dark"] {'],
  ] as const)("has the %s values", (_mode, tokens, opener) => {
    const start = css.indexOf(opener);
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf("}", start));
    for (const [key, name] of Object.entries(names)) {
      expect(block.toLowerCase(), `--${name}`).toContain(`--${name}: ${tokens[key as keyof ThemeTokens].toLowerCase()};`);
    }
  });
});
