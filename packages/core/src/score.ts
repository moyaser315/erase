import { DEFAULTS } from "./resources.ts";
import type { ScoreList } from "./types.ts";
import { rowNorm } from "./center.ts";
import { round6 } from "./util.ts";

export interface Centroids {
  /** Category id of each centroid row. */
  ids: number[];
  dim: number;
  /** Row-major, normalized. */
  data: Float64Array;
}

/**
 * Centroid of each category = normalized mean of its members' vectors.
 * Rejected categories (and -1) are left out.
 */
export function computeCentroids(
  vectors: Float32Array | Float64Array,
  dim: number,
  categories: ArrayLike<number>,
  rejected: Iterable<number> = [],
): Centroids {
  const skip = new Set(rejected);
  let m = 0;
  for (let i = 0; i < categories.length; i++) m = Math.max(m, categories[i]! + 1);
  const sums = new Float64Array(m * dim);
  const counts = new Float64Array(m);
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i]!;
    if (c < 0) continue;
    counts[c]!++;
    const o = i * dim;
    const oc = c * dim;
    for (let d = 0; d < dim; d++) sums[oc + d]! += vectors[o + d]!;
  }
  const ids: number[] = [];
  for (let c = 0; c < m; c++) if (counts[c]! > 0 && !skip.has(c)) ids.push(c);
  const data = new Float64Array(ids.length * dim);
  ids.forEach((c, row) => {
    for (let d = 0; d < dim; d++) data[row * dim + d] = sums[c * dim + d]! / counts[c]!;
    const norm = rowNorm(data, row, dim);
    if (norm > 0) for (let d = 0; d < dim; d++) data[row * dim + d]! /= norm;
  });
  return { ids, dim, data };
}

export interface ScoreOptions {
  tau?: number;
  delta?: number;
}

/**
 * Multi-label scores (spec §6). For each vector: dot product with every centroid; keep
 * categories with `sim >= tau` and `sim >= best - delta`, best first (ties by id). The best
 * category is always kept, so every embedded post has a primary category. Sims are rounded to
 * 6 decimals.
 */
export function scoreVectors(
  vectors: Float32Array | Float64Array,
  centroids: Centroids,
  options: ScoreOptions = {},
): ScoreList[] {
  const tau = options.tau ?? DEFAULTS.tau;
  const delta = options.delta ?? DEFAULTS.delta;
  const { dim, ids, data } = centroids;
  const n = Math.floor(vectors.length / dim);
  const out: ScoreList[] = [];
  const sims = new Float64Array(ids.length);
  const order = ids.map((_, j) => j);
  for (let i = 0; i < n; i++) {
    const o = i * dim;
    for (let j = 0; j < ids.length; j++) {
      let s = 0;
      const oc = j * dim;
      for (let d = 0; d < dim; d++) s += vectors[o + d]! * data[oc + d]!;
      sims[j] = s;
    }
    order.sort((a, b) => sims[b]! - sims[a]! || ids[a]! - ids[b]!);
    const list: ScoreList = [];
    if (order.length > 0) {
      const best = sims[order[0]!]!;
      order.forEach((j, rank) => {
        const s = sims[j]!;
        if (rank === 0 || (s >= tau && s >= best - delta)) list.push([ids[j]!, round6(s)]);
      });
    }
    out.push(list);
  }
  return out;
}

/** Primary category (first entry) of each score list, -1 when empty. */
export function primaryOf(scores: readonly ScoreList[]): Int32Array {
  return Int32Array.from(scores, (s) => s[0]?.[0] ?? -1);
}

/** Index of the nearest centroid (by dot product) for each vector, as a category id. */
export function nearestCategory(vectors: Float32Array | Float64Array, centroids: Centroids): Int32Array {
  const { dim, ids, data } = centroids;
  const n = Math.floor(vectors.length / dim);
  const out = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let best = -Infinity;
    for (let j = 0; j < ids.length; j++) {
      let s = 0;
      for (let d = 0; d < dim; d++) s += vectors[i * dim + d]! * data[j * dim + d]!;
      if (s > best) {
        best = s;
        out[i] = ids[j]!;
      }
    }
  }
  return out;
}

export interface BrandAlignment {
  /** dot(post, query) per vector. */
  scores: Float64Array;
  /** Percentile rank 0–100: share of the other posts with a strictly lower score (0 = lowest). */
  percentiles: Float64Array;
}

/** Percentile rank 0–100 of each value: 100 × (number of values strictly lower) / (n − 1). */
export function percentileRank(values: ArrayLike<number>): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  if (n <= 1) return out.fill(100);
  const sorted = Float64Array.from(values).sort();
  for (let i = 0; i < n; i++) {
    // First index with sorted[idx] >= value.
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < values[i]!) lo = mid + 1;
      else hi = mid;
    }
    out[i] = (100 * lo) / (n - 1);
  }
  return out;
}

/** Brand alignment of each vector with an embedded description (`"query: " + text`). */
export function brandAlignment(vectors: Float32Array | Float64Array, query: ArrayLike<number>): BrandAlignment {
  const dim = query.length;
  const n = Math.floor(vectors.length / dim);
  const scores = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let d = 0; d < dim; d++) s += vectors[i * dim + d]! * query[d]!;
    scores[i] = s;
  }
  return { scores, percentiles: percentileRank(scores) };
}
