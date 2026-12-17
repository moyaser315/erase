// Loads the embedding model under Node and embeds ~200 short texts.
// `pnpm -F @erase/core model-check [q8|fp32]`. Downloads the model on first run;
// ERASE_MODEL_CACHE sets the cache folder.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchive } from "../../sources/x/src/index.ts";
import { TransformersEmbedder } from "../src/embed/transformers.ts";

const dtype = (process.argv[2] ?? "q8") as "q8" | "fp32";
const synthetic = join(import.meta.dirname, "../../../fixtures/synthetic/small/data");

let texts: string[];
if (existsSync(synthetic)) {
  const files = new Map(readdirSync(synthetic).map((f) => [`data/${f}`, readFileSync(join(synthetic, f), "utf8")]));
  texts = parseArchive(files)
    .posts.filter((p) => p.lang_class !== "none")
    .map((p) => p.clean_text)
    .slice(0, 200);
} else {
  const base = ["Shipping my first Rust crate today", "الحمد لله على كل حال", "ana mesh 3aref a3mel eh", "عندي meeting بكرة"];
  texts = Array.from({ length: 200 }, (_, i) => `${base[i % base.length]} ${i}`);
}

const embedder = new TransformersEmbedder({
  dtype,
  environment: process.env.ERASE_MODEL_CACHE ? { cacheDir: process.env.ERASE_MODEL_CACHE } : {},
});
const t0 = performance.now();
await embedder.load();
const t1 = performance.now();
const vectors = await embedder.embed(texts);
const t2 = performance.now();
const dim = embedder.dim;
let minNorm = Infinity;
let maxNorm = 0;
for (let i = 0; i < texts.length; i++) {
  let s = 0;
  for (let d = 0; d < dim; d++) s += vectors[i * dim + d]! ** 2;
  minNorm = Math.min(minNorm, Math.sqrt(s));
  maxNorm = Math.max(maxNorm, Math.sqrt(s));
}
const [query] = [await embedder.embed(["technology and programming"], { kind: "query" })];
console.log(
  JSON.stringify(
    {
      model: embedder.modelId,
      dtype,
      texts: texts.length,
      dim: vectors.length / texts.length,
      norms: [minNorm, maxNorm],
      loadMs: Math.round(t1 - t0),
      embedMs: Math.round(t2 - t1),
      msPerText: +((t2 - t1) / texts.length).toFixed(2),
      queryDim: query!.length,
    },
    null,
    2,
  ),
);
await embedder.dispose();
