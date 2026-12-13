import { describe, expect, it } from "vitest";
import {
  buildLinkage,
  checkLinkageSize,
  condensedIndex,
  cutTree,
  euclideanDistances,
  linkageFromRows,
  linkageRows,
  renumberBySize,
  linkageBytes,
  wardLinkage,
} from "../../src/cluster.ts";
import { CoreError } from "../../src/errors.ts";
import { matrix, readFixture } from "../helpers.ts";

describe("condensedIndex", () => {
  it("matches scipy's layout", () => {
    // n = 4: (0,1) (0,2) (0,3) (1,2) (1,3) (2,3)
    expect([condensedIndex(4, 0, 1), condensedIndex(4, 0, 3), condensedIndex(4, 1, 2), condensedIndex(4, 3, 2)]).toEqual([
      0, 2, 3, 5,
    ]);
  });
});

describe("euclideanDistances", () => {
  it("is the Euclidean distance between rows", () => {
    const D = euclideanDistances(matrix([[1, 0], [0, 2], [-3, 0], [1, 1]]), 2, "float64");
    expect(D[condensedIndex(4, 0, 1)]).toBeCloseTo(Math.sqrt(5), 12);
    expect(D[condensedIndex(4, 0, 2)]).toBe(4);
    expect(D[condensedIndex(4, 0, 3)]).toBe(1);
  });

  it("is sqrt(2 - 2 cos) on unit vectors", () => {
    const D = euclideanDistances(matrix([[1, 0], [Math.SQRT1_2, Math.SQRT1_2]]), 2, "float64");
    expect(D[0]).toBeCloseTo(Math.sqrt(2 - Math.SQRT2), 7);
  });

  it("stores float32 by default", () => {
    expect(euclideanDistances(matrix([[1, 0], [0, 1]]), 2)).toBeInstanceOf(Float32Array);
  });
});

/** Condensed Euclidean distances between 1-D points. */
function lineDistances(pts: number[]): Float64Array {
  const y: number[] = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) y.push(Math.abs(pts[i]! - pts[j]!));
  return Float64Array.from(y);
}

describe("wardLinkage (hand-computed)", () => {
  it("merges at sqrt(2 * nx * ny / (nx + ny)) times the centroid distance", () => {
    // 0, 1, 3, 10: {0,1} at 1; 3 joins (2 points, centroid 0.5) at sqrt(4/3) * 2.5;
    // 10 joins (3 points, centroid 4/3) at sqrt(3/2) * (10 - 4/3).
    const rows = linkageRows(wardLinkage(lineDistances([0, 1, 3, 10]), 4));
    expect(rows.map((r) => [r[0], r[1], r[3]])).toEqual([
      [0, 1, 2],
      [2, 4, 3],
      [3, 5, 4],
    ]);
    expect(rows[0]![2]).toBe(1);
    expect(rows[1]![2]).toBeCloseTo(Math.sqrt(4 / 3) * 2.5, 12);
    expect(rows[2]![2]).toBeCloseTo(Math.sqrt(1.5) * (10 - 4 / 3), 12);
  });

  it("merges two pairs, then joins them", () => {
    // 0, 1, 10, 11: pairs at 1, then centroids 0.5 and 10.5 (2 points each) at sqrt(2) * 10.
    const L = wardLinkage(lineDistances([0, 1, 10, 11]), 4);
    const rows = linkageRows(L);
    expect(rows.slice(0, 2)).toEqual([
      [0, 1, 1, 2],
      [2, 3, 1, 2],
    ]);
    expect(rows[2]![2]).toBeCloseTo(Math.SQRT2 * 10, 12);
    expect(Array.from(cutTree(L, 2))).toEqual([0, 0, 1, 1]);
  });

  it("handles 1 and 2 points", () => {
    expect(linkageRows(wardLinkage(new Float64Array(0), 1))).toEqual([]);
    expect(Array.from(cutTree(wardLinkage(new Float64Array(0), 1), 3))).toEqual([0]);
    const L2 = wardLinkage(Float64Array.from([0.5]), 2);
    expect(linkageRows(L2)).toEqual([[0, 1, 0.5, 2]]);
    expect(Array.from(cutTree(L2, 1))).toEqual([0, 0]);
    expect(Array.from(cutTree(L2, 2))).toEqual([0, 1]);
  });
});

describe("cutTree", () => {
  // Points 0, 1, 2, 3 on a line: two merges tie at height 1 (scipy: [[0,1,1,2],[2,3,1,2],[4,5,2,4]]).
  const tied = linkageFromRows([
    [0, 1, 1, 2],
    [2, 3, 1, 2],
    [4, 5, 2, 4],
  ]);

  it("returns fewer than k clusters when merge heights tie (like fcluster maxclust)", () => {
    expect(Array.from(cutTree(tied, 1))).toEqual([0, 0, 0, 0]);
    expect(Array.from(cutTree(tied, 2))).toEqual([0, 0, 1, 1]);
    expect(Array.from(cutTree(tied, 3))).toEqual([0, 0, 1, 1]);
    expect(Array.from(cutTree(tied, 4))).toEqual([0, 1, 2, 3]);
    expect(Array.from(cutTree(tied, 40))).toEqual([0, 1, 2, 3]);
  });

  it("numbers categories by size, then by smallest member", () => {
    // 1-D points 0, 10, 11, 12, 30, 31: k=3 → {0}, {10,11,12}, {30,31}
    const pts = [0, 10, 11, 12, 30, 31];
    const y: number[] = [];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) y.push(Math.abs(pts[i]! - pts[j]!));
    expect(Array.from(cutTree(wardLinkage(Float64Array.from(y), 6), 3))).toEqual([2, 0, 0, 0, 1, 1]);
  });
});

describe("renumberBySize", () => {
  it("orders by size descending, ties by first index, keeps -1", () => {
    expect(Array.from(renumberBySize([7, 3, 3, -1, 7, 9, 9]))).toEqual([0, 1, 1, -1, 0, 2, 2]);
  });
});

interface ScipyCase {
  kind: "condensed" | "vectors";
  n: number;
  y?: number[];
  dim?: number;
  x?: number[];
  Z: number[][];
  fcluster: Record<string, number[]>;
}

describe("against scipy (fixture generated with scipy, including ties and duplicate points)", () => {
  const { cases } = JSON.parse(readFixture("scipy-linkage-cases.json")) as { cases: ScipyCase[] };

  it("has cases", () => {
    expect(cases.length).toBeGreaterThan(30);
  });

  it.each(cases.map((c, i) => [i, c] as const))("case %i: identical merges and flat clusters", (_, c) => {
    const L =
      c.kind === "condensed"
        ? wardLinkage(Float64Array.from(c.y!), c.n)
        : buildLinkage(Float64Array.from(c.x!), c.dim!, { precision: "float64" });
    const rows = linkageRows(L);
    // scipy's arm64 build fuses multiply-adds in the Ward update: heights may differ by a few ulp.
    expect(rows.map((r) => [r[0], r[1], r[3]])).toEqual(c.Z.map((r) => [r[0], r[1], r[3]]));
    rows.forEach((r, i) => expect(Math.abs(r[2] - c.Z[i]![2]!)).toBeLessThan(1e-12));
    for (const [k, labels] of Object.entries(c.fcluster)) {
      expect(Array.from(cutTree(L, Number(k)))).toEqual(Array.from(renumberBySize(labels)));
    }
  });
});

/** Naive O(n³) Ward: merge the pair that adds the least within-cluster sum of squares. */
function naiveWard(points: number[][]): { heights: number[]; members: number[][] } {
  const sse = (idx: number[]) => {
    const dim = points[0]!.length;
    const mean = new Array<number>(dim).fill(0);
    for (const i of idx) points[i]!.forEach((v, d) => (mean[d]! += v / idx.length));
    let s = 0;
    for (const i of idx) points[i]!.forEach((v, d) => (s += (v - mean[d]!) ** 2));
    return s;
  };
  let clusters = points.map((_, i) => [i]);
  const heights: number[] = [];
  const members: number[][] = [];
  while (clusters.length > 1) {
    let best = Infinity;
    let bi = 0;
    let bj = 1;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const cost = sse([...clusters[i]!, ...clusters[j]!]) - sse(clusters[i]!) - sse(clusters[j]!);
        if (cost < best) [best, bi, bj] = [cost, i, j];
      }
    }
    const merged = [...clusters[bi]!, ...clusters[bj]!].sort((a, b) => a - b);
    heights.push(Math.sqrt(2 * best));
    members.push(merged);
    clusters = clusters.filter((_, i) => i !== bi && i !== bj).concat([merged]);
  }
  return { heights, members };
}

describe("nearest-neighbor chain vs naive Ward", () => {
  it("builds the same tree on random vectors (Ward is reducible)", () => {
    let seed = 12345;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
    for (let trial = 0; trial < 5; trial++) {
      const points = Array.from({ length: 25 }, () => Array.from({ length: 6 }, rand));
      const naive = naiveWard(points);
      const L = buildLinkage(Float64Array.from(points.flat()), 6, { precision: "float64" });
      const rows = linkageRows(L);
      const sets: number[][] = [];
      const membersOf = (node: number): number[] => (node < 25 ? [node] : sets[node - 25]!);
      rows.forEach(([a, b, d], i) => {
        sets.push([...membersOf(a), ...membersOf(b)].sort((x, y) => x - y));
        expect(d).toBeCloseTo(naive.heights[i]!, 9);
        expect(sets[i]).toEqual(naive.members[i]);
      });
    }
  });
});

describe("clustering memory limit", () => {
  it("refuses before allocating when the distance matrix would pass the limit", () => {
    // 50,000 posts would need about 5 GB of float32 distances; the check throws before any allocation.
    expect(linkageBytes(50_000, 384)).toBeGreaterThan(4.9e9);
    expect(() => checkLinkageSize(50_000, 384)).toThrow(CoreError);
    expect(() => checkLinkageSize(50_000, 384)).toThrow(/50000 posts needs about \d+ MB, above the 1024 MB limit/);
    expect(() => buildLinkage(new Float32Array(10 * 4), 4, { maxBytes: 100 })).toThrow(
      expect.objectContaining({ code: "cluster_too_large" }),
    );
  });

  it("counts float64 storage twice and clusters when it fits", () => {
    expect(linkageBytes(1000, 4, "float64") - linkageBytes(1000, 4, "float32")).toBe(((1000 * 999) / 2) * 4);
    const vectors = matrix([[0, 0], [0, 1], [5, 5], [5, 6]]);
    expect(buildLinkage(vectors, 2, { maxBytes: linkageBytes(4, 2) }).n).toBe(4);
  });
});
