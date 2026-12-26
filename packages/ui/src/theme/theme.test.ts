import { describe, expect, it } from "vitest";
import { assignColors, categoryColor } from "./colors.ts";
import { MUTED, PALETTE, safeColor } from "./tokens.ts";

describe("theme", () => {
  it("has the prototype's 16 colors", () => {
    expect(PALETTE).toHaveLength(16);
    expect(new Set(PALETTE).size).toBe(16);
  });
  it("gives a topic the same color every time, whatever the case or spacing", () => {
    expect(categoryColor("Football")).toBe(categoryColor("  football "));
    expect(PALETTE).toContain(categoryColor("Football"));
    expect(PALETTE).toContain(categoryColor(7));
  });
  it("uses gray for posts without a topic", () => {
    for (const key of [-1, "-1", "Unlabeled", ""]) expect(categoryColor(key)).toBe(MUTED);
  });
  it("assigns distinct colors in order for the topics on one screen", () => {
    const map = assignColors(["a", "b", "Unlabeled", "c", "a"]);
    expect(new Set([map.get("a"), map.get("b"), map.get("c")]).size).toBe(3);
    expect(map.get("Unlabeled")).toBe(MUTED);
  });
  it("only lets 6-digit hex colors into styles", () => {
    expect(safeColor("#1D9BF0")).toBe("#1D9BF0");
    for (const bad of ["red", "url(x)", "#fff", "#12345g", null, undefined]) expect(safeColor(bad)).toBe(MUTED);
  });
});
