import { describe, expect, it } from "vitest";
import { centeringToJson, centerVectors, GLOBAL, languageMeans, meanFor, pairwiseSum } from "../../src/center.ts";
import { likeCategories } from "../../src/pipeline.ts";

describe("pairwiseSum", () => {
  it("sums like numpy (exact for small integers, any length)", () => {
    for (const n of [0, 3, 8, 13, 128, 129, 384, 1000]) {
      const a = Array.from({ length: n }, (_, i) => (i % 7) - 3);
      expect(pairwiseSum(a)).toBe(a.reduce((x, y) => x + y, 0));
    }
  });
});

describe("languageMeans / centerVectors", () => {
  // dim 2. Five Arabic posts around (1, 1), five Latin around (-1, 1), two Arabizi posts.
  const rows: Array<[string, number, number]> = [
    ["arabic", 1, 1.2],
    ["arabic", 1.2, 1],
    ["arabic", 0.8, 1],
    ["arabic", 1, 0.8],
    ["arabic", 1, 1],
    ["latin", -1, 1.2],
    ["latin", -1.2, 1],
    ["latin", -0.8, 1],
    ["latin", -1, 0.8],
    ["latin", -1, 1],
    ["arabizi", 0, 3],
    ["arabizi", 0, 1],
  ];
  const raw = Float32Array.from(rows.flatMap(([, x, y]) => [x, y]));
  const langs = rows.map(([lc]) => lc);
  const c = languageMeans(raw, 2, langs);

  it("computes per-group means with a global fallback for small groups", () => {
    expect(c.groupSizes).toEqual({ arabic: 5, arabizi: 2, latin: 5 });
    expect(c.fallbackGroups).toEqual(["arabizi"]);
    expect(c.means.arabic![0]).toBeCloseTo(1, 6);
    expect(c.means.arabic![1]).toBeCloseTo(1, 6);
    expect(c.means.latin![0]).toBeCloseTo(-1, 6);
    expect(c.means[GLOBAL]![0]).toBeCloseTo(0, 6);
    expect(c.means[GLOBAL]![1]).toBeCloseTo(14 / 12, 6);
    expect(c.means.arabizi).toBe(c.means[GLOBAL]);
    expect(meanFor(c, "none")).toBe(c.means[GLOBAL]);
  });

  it("subtracts the group mean and normalizes in float64", () => {
    const v = centerVectors(raw, 2, langs, c);
    expect(v).toBeInstanceOf(Float64Array);
    // Arabic (1, 1.2) - (1, 1) → (0, 0.2) → (0, 1); Latin (-1.2, 1) - (-1, 1) → (-1, 0).
    expect(v[1]).toBeCloseTo(1, 6);
    expect(v[2 * 6]).toBeCloseTo(-1, 6);
    // Arabizi (0, 3) - global (0, 14/12) → (0, 1).
    expect(v[2 * 10 + 1]).toBeCloseTo(1, 6);
    // After centering, Arabic and Latin posts that point the same way are similar.
    expect(v[1]! * v[2 * 5 + 1]!).toBeGreaterThan(0.99);
  });

  it("keeps the raw vector when the centered one is ~zero", () => {
    const v = centerVectors(raw, 2, langs, c);
    // (1, 1) is exactly the Arabic mean (up to float32) → kept raw.
    const i = 4;
    const exact = Math.hypot(raw[i * 2]! - c.means.arabic![0]!, raw[i * 2 + 1]! - c.means.arabic![1]!) < 1e-9;
    if (exact) {
      expect(v[i * 2]).toBe(raw[i * 2]);
      expect(v[i * 2 + 1]).toBe(raw[i * 2 + 1]);
    } else {
      expect(Math.hypot(v[i * 2]!, v[i * 2 + 1]!)).toBeCloseTo(1, 9);
    }
    const one = languageMeans(Float32Array.from([0.6, 0.8]), 2, ["latin"], 1);
    expect(Array.from(centerVectors(Float32Array.from([0.6, 0.8]), 2, ["latin"], one))).toEqual([
      Math.fround(0.6),
      Math.fround(0.8),
    ]);
  });

  it("serializes like the golden centering.json", () => {
    const json = centeringToJson(c);
    expect(Object.keys(json)).toEqual(["center_min_group", "group_sizes", "fallback_groups", "means"]);
    expect(Object.keys(json.means)).toEqual(["_global", "arabic", "arabizi", "latin"]);
    expect(json.center_min_group).toBe(5);
  });

  it("centers likes with their own language mean, or the global one", () => {
    // Category 0 points up, category 1 points left.
    const centroids = { ids: [0, 1], dim: 2, data: Float64Array.from([0, 1, -1, 0]) };
    const base = { dim: 2, centering: c } as Parameters<typeof likeCategories>[0];
    // Latin likes: (-1, 1.3) centers to (0, 0.3) → up; (-1.3, 1) centers to (-0.3, 0) → left.
    const cats = likeCategories(base, { centroids }, Float32Array.from([-1, 1.3, -1.3, 1]), ["latin", "latin"]);
    expect(Array.from(cats)).toEqual([0, 1]);
  });
});
