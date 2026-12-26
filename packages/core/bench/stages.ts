// Per-stage benchmark on a synthetic archive: `node bench/stages.ts [small|full|large] [clusterN] [--real]`
// (`node --expose-gc` gives cleaner memory numbers). Synthetic data only.
// Stages: read, parse+normalize, embed, centering, distances, Ward, cut, categorize, then the
// browse / story / review / insights services on all posts. Clustering runs on `clusterN` posts
// (default 20000) because the whole archive may be above the memory limit (see `linkageBytes`).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchive } from "../../sources/x/src/index.ts";
import { centerVectors, languageMeans } from "../src/center.ts";
import { cutTree, euclideanDistances, linkageBytes, wardLinkage } from "../src/cluster.ts";
import { FakeEmbedder } from "../src/embed/fake.ts";
import { aiLens, categoryProfiles, clusterLens, filterPosts, topicIds } from "../src/browse.ts";
import { categorize, embeddableIndices, embedArchive, type EmbeddedArchive } from "../src/pipeline.ts";
import { computeEras, languageMix, rhythm, vocabularyDrift } from "../src/insights.ts";
import { highlights, hourWeekday } from "../src/story.ts";
import { categorySummaries, reviewQueue, decide, selectedForDeletion } from "../src/review.ts";
import type { PostLabel, Taxonomy } from "../src/project.ts";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const size = args[0] ?? "full";
const clusterN = Number(args[1] ?? 20000);
const real = process.argv.includes("--real");

const dir = join(import.meta.dirname, "../../../fixtures/synthetic", size, "data");
if (!existsSync(dir)) throw new Error(`no ${dir}; run tools/synthetic/generate.py --sizes ${size}`);

const mb = (b: number) => Math.round(b / 1048576);
const rows: Array<{ stage: string; ms: number; rssMb: number; peakRssMb: number }> = [];
let lastPeak = 0;
function peakMb(): number {
  return mb(process.resourceUsage().maxRSS * 1024); // maxRSS is in KB
}
async function stage<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  (globalThis as { gc?: () => void }).gc?.();
  const t0 = performance.now();
  const out = await fn();
  const ms = performance.now() - t0;
  rows.push({ stage: name, ms: Math.round(ms), rssMb: mb(process.memoryUsage().rss), peakRssMb: peakMb() });
  lastPeak = peakMb();
  return out;
}

const files = await stage("read files", () => new Map(readdirSync(dir).map((f) => [`data/${f}`, readFileSync(join(dir, f), "utf8")])));
const archive = await stage("parse + normalize", () => parseArchive(files));
const posts = archive.posts;
const idx = embeddableIndices(archive);
console.log(`${size}: ${posts.length} posts, ${idx.length} with text, ${archive.likes.length} likes`);

let embedder: { dim: number; modelId: string; embed: FakeEmbedder["embed"] };
if (real) {
  const { TransformersEmbedder } = await import("../src/embed/transformers.ts");
  const e = new TransformersEmbedder({
    dtype: "q8",
    // ERASE_MODEL_DIR: a folder holding <model id>/{config,tokenizer}.json and onnx/ (never downloads).
    environment: process.env.ERASE_MODEL_DIR
      ? { localModelPath: process.env.ERASE_MODEL_DIR, allowLocalModels: true, allowRemoteModels: false, useFSCache: false }
      : {},
  });
  await stage("model load", () => e.load());
  embedder = e;
} else embedder = new FakeEmbedder();
const dim = embedder.dim;

const n = Math.min(clusterN, idx.length);
const sampleIdx = idx.filter((_, i) => i % Math.ceil(idx.length / n) === 0).slice(0, n);
const texts = (real ? sampleIdx : idx).map((i) => posts[i]!.clean_text);
const embeddings = await stage(`embed ${texts.length} (${real ? "q8" : "fake"})`, () => embedder.embed(texts, { kind: "passage" }));
const langs = (real ? sampleIdx : idx).map((i) => posts[i]!.lang_class);
const centering = await stage("language centering (all embedded)", () => languageMeans(embeddings, dim, langs));
const vectors = await stage("center vectors", () => centerVectors(embeddings, dim, langs, centering));

// Clustering on a sample of n posts.
const sub = new Float64Array(n * dim);
for (let r = 0; r < n; r++) sub.set(vectors.subarray(Math.floor((r * (vectors.length / dim)) / n) * dim, Math.floor((r * (vectors.length / dim)) / n) * dim + dim), r * dim);
console.log(`cluster sample n=${n}, matrix ${mb(linkageBytes(n, dim))} MB (float32); full ${idx.length} would need ${mb(linkageBytes(idx.length, dim))} MB`);
const D = await stage(`distances n=${n}`, () => euclideanDistances(sub, dim));
const linkage = await stage(`Ward nn-chain n=${n}`, () => wardLinkage(D, n));
await stage("36 cuts k=5..40", () => {
  for (let k = 5; k <= 40; k++) cutTree(linkage, k);
});

// A categorize() on the sample archive (labels, scoring).
const subArchive = { ...archive, posts: sampleIdx.map((i) => posts[i]!) };
const base = {
  archive: subArchive,
  modelId: embedder.modelId,
  dim,
  embeddedIndex: subArchive.posts.map((_, i) => i),
  embeddedIds: subArchive.posts.map((p) => p.id),
  embeddings: Float32Array.from(sub),
  centering,
  vectors: sub,
  linkage,
} as unknown as EmbeddedArchive;
await stage(`categorize k=12 n=${n}`, () => categorize(base, { k: 12 }));

// The real pipeline on every embedded post: Ward on the sample (above the cap), the rest join by centroid.
if (!real) {
  const whole = await stage(`embedArchive all ${idx.length} (fake; embed + center + Ward on <= cap)`, () => embedArchive(archive, { embedder }));
  console.log(`  tree on ${whole.linkage.n} of ${idx.length} embedded posts (cap sample: ${whole.sample ? "yes" : "no, all posts"})`);
  await stage(`categorize k=12 all ${idx.length} (cut + join by centroid + labels + scores)`, () => categorize(whole, { k: 12 }));
}

// Services on every post.
const names = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, `c${i}`]));
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7) >>> 0;
const primary: Record<string, number> = {};
for (const p of posts) primary[p.id] = p.lang_class === "none" ? -1 : hash(p.id) % 12;
const taxonomy: Taxonomy = {
  categories: Array.from({ length: 12 }, (_, i) => ({ name: `c${i}`, description: "", builtin: false })),
} as unknown as Taxonomy;
const labels: Record<string, PostLabel> = {};
for (const p of posts) {
  const h = hash(p.id);
  labels[p.id] = {
    categories: [`c${h % 12}`],
    has_topic: true,
    relevance: (["keep", "borderline", "off_topic"] as const)[h % 3]!,
    confidence: (["high", "medium", "low"] as const)[h % 3]!,
    source: h % 50 === 0 ? "unclassified" : "llm",
    error: null,
  } as PostLabel;
}
const state = { taxonomy, labels, post_marks: {}, llm_category_marks: { c3: "delete" }, relevance_marks: {} } as never;
const lens = await stage("lens (cluster)", () => clusterLens(primary, names));
await stage("lens (ai)", () => aiLens(posts, state));
const ids = await stage("topicIds", () => topicIds(lens));
await stage("categoryProfiles", () => categoryProfiles(posts, lens, labels));
await stage("filterPosts (no filter)", () => filterPosts(posts, lens, labels, {}));
await stage('filterPosts query "الحمد"', () => filterPosts(posts, lens, labels, { query: "الحمد" }));
await stage('filterPosts query "mesh" + category', () => filterPosts(posts, lens, labels, { query: "mesh", category: 3, sort: "most liked" }));
const primArr = posts.map((p) => primary[p.id]!);
const eras = await stage("computeEras", () => computeEras(posts, primArr));
await stage("highlights (story)", () => highlights(posts, ids, eras, 2));
await stage("hourWeekday", () => hourWeekday(posts, 2));
await stage("languageMix + rhythm", () => [languageMix(posts), rhythm(posts)]);
await stage("vocabularyDrift", () => vocabularyDrift(posts as never, undefined as never));
const postIds = posts.map((p) => p.id);
await stage("categorySummaries", () => categorySummaries(state, 5));
await stage("reviewQueue", () => reviewQueue(postIds, state));
await stage("decide + selectedForDeletion", () => selectedForDeletion(postIds, decide(postIds, state)));

console.log("\nstage".padEnd(44) + "ms".padStart(9) + "rss MB".padStart(9) + "peak MB".padStart(9));
for (const r of rows) console.log(r.stage.padEnd(43) + String(r.ms).padStart(9) + String(r.rssMb).padStart(9) + String(r.peakRssMb).padStart(9));
console.log(`peak RSS overall: ${lastPeak} MB`);
