// Clustering benchmark: `pnpm -F @erase/core bench [n] [dim]` (default 3000 × 384).
import { cutTree, euclideanDistances, wardLinkage } from "../src/cluster.ts";

const n = Number(process.argv[2] ?? 3000);
const dim = Number(process.argv[3] ?? 384);

// Deterministic random unit vectors (xorshift + Box–Muller).
let state = 0x9e3779b9;
const rand = () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return ((state >>> 0) + 0.5) / 4294967296;
};
const vectors = new Float32Array(n * dim);
for (let i = 0; i < n; i++) {
  let norm = 0;
  for (let d = 0; d < dim; d++) {
    const g = Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand());
    vectors[i * dim + d] = g;
    norm += g * g;
  }
  norm = Math.sqrt(norm);
  for (let d = 0; d < dim; d++) vectors[i * dim + d]! /= norm;
}

for (const precision of ["float32", "float64"] as const) {
  const t0 = performance.now();
  const D = euclideanDistances(vectors, dim, precision);
  const t1 = performance.now();
  const linkage = wardLinkage(D, n);
  const t2 = performance.now();
  for (let k = 5; k <= 40; k++) cutTree(linkage, k);
  const t3 = performance.now();
  const mb = (D.byteLength / 1e6).toFixed(1);
  console.log(
    `${n} × ${dim}, ${precision} (${mb} MB): distances ${(t1 - t0).toFixed(0)} ms, ` +
      `nn-chain Ward ${(t2 - t1).toFixed(0)} ms, 36 cuts ${(t3 - t2).toFixed(0)} ms, ` +
      `total ${(t3 - t0).toFixed(0)} ms`,
  );
}
