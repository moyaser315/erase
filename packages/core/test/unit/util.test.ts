import { describe, expect, it } from "vitest";
import { adjustedRandIndex, cosine } from "../../src/metrics.ts";
import { compareCodePoints, compareIds, parseXDate, quarterOf, round6 } from "../../src/util.ts";

describe("adjustedRandIndex", () => {
  it("is 1 for identical partitions under relabeling", () => {
    expect(adjustedRandIndex([0, 0, 1, 1, 2], [5, 5, 3, 3, 9])).toBe(1);
  });
  it("matches known values", () => {
    // Hand-computed: index 1, expected 1/3, max 3/2 → (1 - 1/3) / (3/2 - 1/3) = 4/7.
    expect(adjustedRandIndex([0, 0, 1, 1], [0, 0, 1, 2])).toBeCloseTo(4 / 7, 12);
    expect(adjustedRandIndex([0, 0, 0, 0], [0, 1, 2, 3])).toBe(0);
    expect(adjustedRandIndex([0, 0, 1, 1], [0, 1, 0, 1])).toBeCloseTo(-0.5, 12);
  });
  it("rejects different lengths", () => {
    expect(() => adjustedRandIndex([0], [0, 1])).toThrow();
  });
});

describe("cosine", () => {
  it("computes cosine similarity", () => {
    expect(cosine([1, 0], [2, 0])).toBe(1);
    expect(cosine([1, 0], [0, 3])).toBe(0);
  });
});

describe("round6", () => {
  it("rounds like Python round(x, 6)", () => {
    expect(round6(0.1234564)).toBe(0.123456);
    expect(round6(0.1234566)).toBe(0.123457);
    expect(round6(-0.9999996)).toBe(-1);
    // Exact binary ties go to even: 1/128 = 0.0078125, 3/128 = 0.0234375.
    expect(round6(1 / 128)).toBe(0.007812);
    expect(round6(3 / 128)).toBe(0.023438);
    expect(round6(-1 / 128)).toBe(-0.007812);
  });
});

describe("ids and dates", () => {
  it("compares ids numerically", () => {
    expect(["1000", "999", "1600000000000000001", "21"].sort(compareIds)).toEqual([
      "21",
      "999",
      "1000",
      "1600000000000000001",
    ]);
  });
  it("compares strings by code point", () => {
    expect(["b", "\u{1F600}", "～", "a"].sort(compareCodePoints)).toEqual(["a", "b", "～", "\u{1F600}"]);
  });
  it("parses X dates to UTC", () => {
    expect(parseXDate("Thu Dec 11 09:15:02 +0000 2026")).toBe("2026-12-11T09:15:02Z");
    expect(parseXDate("Thu Dec 11 01:15:02 +0300 2026")).toBe("2026-12-10T22:15:02Z");
    expect(parseXDate("2026-12-11")).toBeNull();
  });
  it("labels quarters", () => {
    expect(quarterOf("2021-01-01T00:00:00Z")).toBe("2021Q1");
    expect(quarterOf("2021-06-30T23:59:59Z")).toBe("2021Q2");
    expect(quarterOf("2021-12-31T00:00:00Z")).toBe("2021Q4");
  });
});
