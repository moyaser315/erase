import { describe, expect, it } from "vitest";
import {
  brandAlignment,
  computeCentroids,
  nearestCategory,
  percentileRank,
  primaryOf,
  scoreVectors,
} from "../../src/score.ts";
import { matrix } from "../helpers.ts";

const unit = (deg: number) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];

describe("computeCentroids", () => {
  it("normalizes the mean of each category and skips rejected ones", () => {
    const v = matrix([unit(0), unit(90), unit(180), unit(170)]);
    const c = computeCentroids(v, 2, [0, 0, 1, 1]);
    expect(c.ids).toEqual([0, 1]);
    expect(c.data[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(c.data[1]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(Math.hypot(c.data[2]!, c.data[3]!)).toBeCloseTo(1, 12);
    expect(computeCentroids(v, 2, [0, 0, 1, -1], [0]).ids).toEqual([1]);
  });
});

describe("scoreVectors", () => {
  // Centroids at 0°, 10°, 90° (exact unit vectors).
  const centroids = { ids: [0, 1, 2], dim: 2, data: Float64Array.from([...unit(0), ...unit(10), ...unit(90)]) };

  it("keeps categories above tau and within delta of the best, best first", () => {
    const [scores] = scoreVectors(matrix([unit(4)]), centroids, { tau: 0.5, delta: 0.03 });
    expect(scores!.map(([c]) => c)).toEqual([0, 1]);
    expect(scores![0]![1]).toBeCloseTo(Math.cos((4 * Math.PI) / 180), 6);
    expect(scores![1]![1]).toBeCloseTo(Math.cos((6 * Math.PI) / 180), 6);
  });

  it("orders exact ties by category id", () => {
    const axes = { ids: [4, 2], dim: 2, data: Float64Array.from([1, 0, 0, 1]) };
    const [scores] = scoreVectors(matrix([[0.6, 0.6]]), axes, { tau: 0.5, delta: 0.03 });
    expect(scores!.map(([c]) => c)).toEqual([2, 4]);
  });

  it("drops categories outside delta even above tau", () => {
    const [scores] = scoreVectors(matrix([unit(2)]), centroids, { tau: 0.5, delta: 0.001 });
    expect(scores!.map(([c]) => c)).toEqual([0]);
  });

  it("always keeps the best category, even below tau", () => {
    const [scores] = scoreVectors(matrix([unit(225)]), centroids, { tau: 0.9, delta: 1 });
    expect(scores).toHaveLength(1);
    expect(scores![0]![1]).toBeLessThan(0);
  });

  it("rounds similarities to 6 decimals", () => {
    const [scores] = scoreVectors(matrix([unit(33)]), centroids, { tau: 0, delta: 2 });
    for (const [, s] of scores!) expect(s).toBe(Number(s.toFixed(6)));
  });

  it("falls back to the next category when one is rejected", () => {
    const v = matrix([unit(0), unit(1), unit(10), unit(11), unit(90), unit(91)]);
    const cats = [0, 0, 1, 1, 2, 2];
    expect(Array.from(primaryOf(scoreVectors(v, computeCentroids(v, 2, cats))))).toEqual([0, 0, 1, 1, 2, 2]);
    const without1 = scoreVectors(v, computeCentroids(v, 2, cats, [1]));
    expect(Array.from(primaryOf(without1))).toEqual([0, 0, 0, 0, 2, 2]);
    expect(without1.flat().some(([c]) => c === 1)).toBe(false);
  });

  it("gives -1 when every category is rejected", () => {
    const v = matrix([unit(0)]);
    expect(Array.from(primaryOf(scoreVectors(v, computeCentroids(v, 2, [0], [0]))))).toEqual([-1]);
  });
});

describe("nearestCategory", () => {
  it("assigns by dot product", () => {
    const centroids = { ids: [3, 7], dim: 2, data: Float64Array.from([...unit(0), ...unit(90)]) };
    expect(Array.from(nearestCategory(matrix([unit(10), unit(80)]), centroids))).toEqual([3, 7]);
  });
});

describe("brandAlignment", () => {
  it("scores by dot product and ranks by share of other posts strictly lower", () => {
    const v = matrix([unit(0), unit(90), unit(45), unit(90)]);
    const { scores, percentiles } = brandAlignment(v, unit(0));
    expect(scores[0]).toBeCloseTo(1, 6);
    expect(Array.from(percentiles)).toEqual([100, 0, 200 / 3, 0]);
    expect(Array.from(percentileRank([5]))).toEqual([100]);
  });
});
