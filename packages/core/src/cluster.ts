import { CoreError } from "./errors.ts";
import type { Linkage } from "./types.ts";

export type DistancePrecision = "float32" | "float64";
export type DistanceMatrix = Float32Array | Float64Array;

/** Index of pair (i, j), i < j, in a condensed distance matrix of n points (scipy layout). */
export function condensedIndex(n: number, i: number, j: number): number {
  if (i > j) [i, j] = [j, i];
  return n * i - ((i * (i + 1)) >> 1) + (j - i - 1);
}

/**
 * Condensed Euclidean distance matrix, like scipy `pdist(X, "euclidean")`: squared differences
 * summed in dimension order in double precision, then the square root.
 * Stored as float32 by default (3,000 posts → 18 MB instead of 36 MB).
 */
export function euclideanDistances(
  vectors: Float32Array | Float64Array,
  dim: number,
  precision: DistancePrecision = "float32",
): DistanceMatrix {
  const n = Math.floor(vectors.length / dim);
  const size = (n * (n - 1)) / 2;
  const D = precision === "float32" ? new Float32Array(size) : new Float64Array(size);
  // Copy rows to float64 once so the inner loop works on doubles.
  const X = Float64Array.from(vectors.subarray(0, n * dim));
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const oi = i * dim;
    for (let j = i + 1; j < n; j++) {
      const oj = j * dim;
      let sum = 0;
      let d = 0;
      // Unrolled by 4, still summed strictly left to right like scipy (same rounding).
      for (; d + 3 < dim; d += 4) {
        const d0 = X[oi + d]! - X[oj + d]!;
        const d1 = X[oi + d + 1]! - X[oj + d + 1]!;
        const d2 = X[oi + d + 2]! - X[oj + d + 2]!;
        const d3 = X[oi + d + 3]! - X[oj + d + 3]!;
        sum = sum + d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
      }
      for (; d < dim; d++) {
        const diff = X[oi + d]! - X[oj + d]!;
        sum += diff * diff;
      }
      D[idx++] = Math.sqrt(sum);
    }
  }
  return D;
}

/**
 * Ward agglomerative clustering with the nearest-neighbor chain algorithm, O(n²) time (spec §4).
 * Mirrors scipy's `nn_chain` with its `_ward` Lance-Williams update (same scan order, tie handling
 * and arithmetic order), then sorts merges by height (stable) and relabels them with a union-find
 * like scipy, so the output is in scipy linkage format. Ward is reducible, so the chain gives the
 * same tree as always merging the closest pair. `D` holds Euclidean distances and is overwritten.
 */
export function wardLinkage(D: DistanceMatrix, n: number): Linkage {
  if (n < 1) return { n, z: new Float64Array(0) };
  const rows = n - 1;
  const zx = new Int32Array(rows);
  const zy = new Int32Array(rows);
  const zd = new Float64Array(rows);
  const zs = new Float64Array(rows);
  const size = new Int32Array(n).fill(1);
  const chain = new Int32Array(n);
  let chainLength = 0;
  // Start offset of row i in the condensed matrix: index(i, j) = rowStart[i] + j - i - 1.
  const rowStart = new Float64Array(n);
  for (let i = 0; i < n; i++) rowStart[i] = n * i - (i * (i + 1)) / 2;
  const at = (i: number, j: number) => (i < j ? rowStart[i]! + j - i - 1 : rowStart[j]! + i - j - 1);

  for (let k = 0; k < rows; k++) {
    if (chainLength === 0) {
      chainLength = 1;
      for (let i = 0; i < n; i++) {
        if (size[i]! > 0) {
          chain[0] = i;
          break;
        }
      }
    }
    let x = 0;
    let y = 0;
    let currentMin = Infinity;
    for (;;) {
      x = chain[chainLength - 1]!;
      // Prefer the previous element of the chain as the minimum, to avoid cycles on ties.
      if (chainLength > 1) {
        y = chain[chainLength - 2]!;
        currentMin = D[at(x, y)]!;
      } else {
        currentMin = Infinity;
      }
      for (let i = 0; i < n; i++) {
        if (size[i] === 0 || i === x) continue;
        const dist = D[at(x, i)]!;
        if (dist < currentMin) {
          currentMin = dist;
          y = i;
        }
      }
      if (chainLength > 1 && y === chain[chainLength - 2]) break;
      chain[chainLength++] = y;
    }
    chainLength -= 2;
    if (x > y) [x, y] = [y, x];
    const nx = size[x]!;
    const ny = size[y]!;
    zx[k] = x;
    zy[k] = y;
    zd[k] = currentMin;
    zs[k] = nx + ny;
    size[x] = 0;
    size[y] = nx + ny;
    const dxy = currentMin;
    for (let i = 0; i < n; i++) {
      const ni = size[i]!;
      if (ni === 0 || i === y) continue;
      const iy = at(i, y);
      const dxi = D[at(i, x)]!;
      const dyi = D[iy]!;
      // Same operation order as scipy's `_ward`.
      const t = 1.0 / (nx + ny + ni);
      D[iy] = Math.sqrt((ni + nx) * t * dxi * dxi + (ni + ny) * t * dyi * dyi - ni * t * dxy * dxy);
    }
  }

  // Stable sort by height (scipy: argsort kind="mergesort"); Array.prototype.sort is stable.
  const order = Array.from({ length: rows }, (_, i) => i).sort((a, b) => zd[a]! - zd[b]!);

  // Relabel with a union-find (scipy `label`).
  const parent = new Int32Array(2 * n - 1).fill(-1);
  const ufSize = new Float64Array(2 * n - 1).fill(1);
  let nextLabel = n;
  const find = (v: number): number => {
    let root = v;
    while (parent[root] !== -1) root = parent[root]!;
    while (parent[v] !== -1 && parent[v] !== root) {
      const next = parent[v]!;
      parent[v] = root;
      v = next;
    }
    return root;
  };
  const z = new Float64Array(rows * 4);
  order.forEach((src, row) => {
    const xr = find(zx[src]!);
    const yr = find(zy[src]!);
    const o = row * 4;
    z[o] = Math.min(xr, yr);
    z[o + 1] = Math.max(xr, yr);
    z[o + 2] = zd[src]!;
    parent[xr] = nextLabel;
    parent[yr] = nextLabel;
    const s = ufSize[xr]! + ufSize[yr]!;
    ufSize[nextLabel] = s;
    z[o + 3] = s;
    nextLabel++;
  });
  return { n, z };
}

export interface BuildLinkageOptions {
  /** Storage for the distance matrix. Default float32. */
  precision?: DistancePrecision;
  /**
   * Most bytes clustering may allocate (the n² distance matrix plus a copy of the vectors).
   * Default 1 GiB: about 23,000 posts at float32, 16,000 at float64.
   */
  maxBytes?: number;
}

export const DEFAULT_CLUSTER_MAX_BYTES = 1024 * 1024 * 1024;

/** Bytes `buildLinkage` allocates for n vectors of `dim` numbers. */
export function linkageBytes(n: number, dim: number, precision: DistancePrecision = "float32"): number {
  const distances = ((n * (n - 1)) / 2) * (precision === "float32" ? 4 : 8);
  return distances + n * dim * 8 + n * 64;
}

/** Throws `CoreError("cluster_too_large")` when clustering n vectors would allocate more than allowed. */
export function checkLinkageSize(n: number, dim: number, options: BuildLinkageOptions = {}): void {
  const need = linkageBytes(n, dim, options.precision);
  const maxBytes = options.maxBytes ?? DEFAULT_CLUSTER_MAX_BYTES;
  if (need > maxBytes) {
    const mb = (b: number) => Math.ceil(b / (1024 * 1024));
    throw new CoreError(
      "cluster_too_large",
      `clustering ${n} posts needs about ${mb(need)} MB, above the ${mb(maxBytes)} MB limit`,
    );
  }
}

/** Ward merge tree over row vectors (Euclidean distance). Checks the memory it needs before allocating. */
export function buildLinkage(
  vectors: Float32Array | Float64Array,
  dim: number,
  options: BuildLinkageOptions = {},
): Linkage {
  const n = Math.floor(vectors.length / dim);
  checkLinkageSize(n, dim, options);
  return wardLinkage(euclideanDistances(vectors, dim, options.precision ?? "float32"), n);
}

export function linkageRows(linkage: Linkage): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  for (let i = 0; i < linkage.n - 1; i++) {
    const o = i * 4;
    out.push([linkage.z[o]!, linkage.z[o + 1]!, linkage.z[o + 2]!, linkage.z[o + 3]!]);
  }
  return out;
}

export function linkageFromRows(rows: ArrayLike<ArrayLike<number>>): Linkage {
  const z = new Float64Array(rows.length * 4);
  for (let i = 0; i < rows.length; i++) for (let c = 0; c < 4; c++) z[i * 4 + c] = rows[i]![c]!;
  return { n: rows.length + 1, z };
}

/**
 * Flat clusters with at most k members, equivalent to scipy `fcluster(Z, k, "maxclust")`:
 * cut at the lowest merge height that leaves at most k clusters (ties at that height can leave
 * fewer than k). Then renumber per the spec: ids 0..m-1 by size descending, ties by the
 * smallest member index. Returns one id per leaf.
 */
export function cutTree(linkage: Linkage, kRequested: number): Int32Array {
  const { n, z } = linkage;
  const k = Math.max(1, Math.floor(kRequested));
  const rows = n - 1;
  if (n <= 0) return new Int32Array(0);
  // Max merge height in each subtree (scipy `get_max_dist_for_each_cluster`).
  const mc = new Float64Array(Math.max(rows, 0));
  for (let i = 0; i < rows; i++) {
    let m = z[i * 4 + 2]!;
    const a = z[i * 4]!;
    const b = z[i * 4 + 1]!;
    if (a >= n) m = Math.max(m, mc[a - n]!);
    if (b >= n) m = Math.max(m, mc[b - n]!);
    mc[i] = m;
  }
  // Smallest threshold t (no merges, or one of the subtree heights) with clusters(t) <= k,
  // where clusters(t) = n - #{i : mc[i] <= t}.
  let threshold = -Infinity;
  if (k < n) {
    const sorted = Float64Array.from(mc).sort();
    // After merging every row with mc <= sorted[j] there are n - (count) clusters.
    for (let j = 0; j < rows; j++) {
      const t = sorted[j]!;
      let count = j + 1;
      while (count < rows && sorted[count] === t) count++;
      if (n - count <= k) {
        threshold = t;
        break;
      }
      j = count - 1;
    }
  }
  // Union every merge at or below the threshold.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]!]!;
      v = parent[v]!;
    }
    return v;
  };
  // Representative leaf of each internal node.
  const rep = new Int32Array(Math.max(rows, 0));
  for (let i = 0; i < rows; i++) {
    const a = z[i * 4]!;
    const b = z[i * 4 + 1]!;
    const ra = a < n ? a : rep[a - n]!;
    const rb = b < n ? b : rep[b - n]!;
    rep[i] = ra;
    if (mc[i]! <= threshold) parent[find(rb)] = find(ra);
  }
  return renumberBySize(Array.from({ length: n }, (_, i) => find(i)));
}

/**
 * Renumber arbitrary cluster keys to 0..m-1 by size descending, ties by the smallest member
 * index. Negative keys are kept as -1 (not clustered).
 */
export function renumberBySize(keys: ArrayLike<number>): Int32Array {
  const stats = new Map<number, { size: number; first: number }>();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!;
    if (key < 0) continue;
    const s = stats.get(key);
    if (s) s.size++;
    else stats.set(key, { size: 1, first: i });
  }
  const ordered = [...stats.entries()].sort((a, b) => b[1].size - a[1].size || a[1].first - b[1].first);
  const id = new Map<number, number>(ordered.map(([key], i) => [key, i]));
  const out = new Int32Array(keys.length);
  for (let i = 0; i < keys.length; i++) out[i] = keys[i]! < 0 ? -1 : id.get(keys[i]!)!;
  return out;
}
