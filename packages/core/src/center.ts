import { DEFAULTS } from "./resources.ts";

export const GLOBAL = "_global";
const ZERO_NORM = 1e-9;

/**
 * Sum like numpy's pairwise summation for float64 (used by `np.linalg.norm` along a row), so
 * norms round exactly like the Python prototype's.
 */
export function pairwiseSum(a: ArrayLike<number>, start = 0, n = a.length - start): number {
  if (n < 8) {
    let res = 0;
    for (let i = 0; i < n; i++) res += a[start + i]!;
    return res;
  }
  if (n <= 128) {
    const r = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let j = 0; j < 8; j++) r[j] = a[start + j]!;
    let i = 8;
    for (; i < n - (n % 8); i += 8) for (let j = 0; j < 8; j++) r[j]! += a[start + i + j]!;
    let res = r[0]! + r[1]! + (r[2]! + r[3]!) + (r[4]! + r[5]! + (r[6]! + r[7]!));
    for (; i < n; i++) res += a[start + i]!;
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return pairwiseSum(a, start, n2) + pairwiseSum(a, start + n2, n - n2);
}

/** L2 norm of row `i` (numpy `np.linalg.norm(x, axis=1)` rounding). */
export function rowNorm(x: ArrayLike<number>, i: number, dim: number, scratch = new Float64Array(dim)): number {
  for (let d = 0; d < dim; d++) {
    const v = x[i * dim + d]!;
    scratch[d] = v * v;
  }
  return Math.sqrt(pairwiseSum(scratch, 0, dim));
}

/** Per-language mean vectors (spec §3b). */
export interface Centering {
  minGroup: number;
  dim: number;
  /** Embedded posts per lang_class. */
  groupSizes: Record<string, number>;
  /** Groups smaller than `minGroup`; they hold the global mean. */
  fallbackGroups: string[];
  /** `{lang_class: mean}` for every group present, plus `"_global"`. */
  means: Record<string, Float64Array>;
}

/**
 * Mean raw vector (float64) per lang_class group; groups with fewer than `minGroup` posts
 * use the mean of all rows. Rows are summed in order and divided by the count (numpy `mean`).
 */
export function languageMeans(
  raw: Float32Array | Float64Array,
  dim: number,
  langClasses: readonly string[],
  minGroup: number = DEFAULTS.center_min_group,
): Centering {
  const n = langClasses.length;
  const sums = new Map<string, Float64Array>();
  const sizes = new Map<string, number>();
  const total = new Float64Array(dim);
  for (let i = 0; i < n; i++) {
    const lc = langClasses[i]!;
    let s = sums.get(lc);
    if (!s) sums.set(lc, (s = new Float64Array(dim)));
    sizes.set(lc, (sizes.get(lc) ?? 0) + 1);
    for (let d = 0; d < dim; d++) {
      const v = raw[i * dim + d]!;
      s[d]! += v;
      total[d]! += v;
    }
  }
  const global = n > 0 ? total.map((v) => v / n) : new Float64Array(dim);
  const means: Record<string, Float64Array> = { [GLOBAL]: global };
  const groupSizes: Record<string, number> = {};
  const fallbackGroups: string[] = [];
  for (const lc of [...sizes.keys()].sort()) {
    const size = sizes.get(lc)!;
    groupSizes[lc] = size;
    if (size >= minGroup) {
      means[lc] = sums.get(lc)!.map((v) => v / size);
    } else {
      means[lc] = global;
      fallbackGroups.push(lc);
    }
  }
  return { minGroup, dim, groupSizes, fallbackGroups, means };
}

/** The mean used for a lang_class (missing groups, e.g. a like's language, use `"_global"`). */
export function meanFor(centering: Centering, langClass: string): Float64Array {
  return centering.means[langClass] ?? centering.means[GLOBAL]!;
}

/**
 * `raw - mean(lang_class)`, L2-normalized, in float64. A row whose difference has norm < 1e-9
 * keeps the raw vector unchanged.
 */
export function centerVectors(
  raw: Float32Array | Float64Array,
  dim: number,
  langClasses: readonly string[],
  centering: Centering,
): Float64Array {
  const n = langClasses.length;
  const out = new Float64Array(n * dim);
  const shifted = new Float64Array(dim);
  const scratch = new Float64Array(dim);
  for (let i = 0; i < n; i++) {
    const mean = meanFor(centering, langClasses[i]!);
    for (let d = 0; d < dim; d++) shifted[d] = raw[i * dim + d]! - mean[d]!;
    const norm = rowNorm(shifted, 0, dim, scratch);
    for (let d = 0; d < dim; d++) out[i * dim + d] = norm >= ZERO_NORM ? shifted[d]! / norm : raw[i * dim + d]!;
  }
  return out;
}

/** JSON form, same shape as the golden `centering.json`. */
export function centeringToJson(c: Centering): {
  center_min_group: number;
  group_sizes: Record<string, number>;
  fallback_groups: string[];
  means: Record<string, number[]>;
} {
  const means: Record<string, number[]> = {};
  for (const k of Object.keys(c.means).sort()) means[k] = Array.from(c.means[k]!);
  return { center_min_group: c.minGroup, group_sizes: c.groupSizes, fallback_groups: c.fallbackGroups, means };
}
