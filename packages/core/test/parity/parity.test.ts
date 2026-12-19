// Parity with the Python prototype's golden files (fixtures/golden, made from
// fixtures/synthetic/small). Skips cleanly when the golden files aren't there.
// ERASE_GOLDEN_DIR / ERASE_ARCHIVE_DIR override the folders; ERASE_MODEL_TESTS=1 also runs
// the embedding model (downloads it on first use).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildSelection, exportFilteredArchive, parseArchive, type XArchive } from "../../../sources/x/src/index.ts";
import { centerVectors, centeringToJson, languageMeans } from "../../src/center.ts";
import { buildLinkage, clusterSample, cutAll, cutTree, linkageRows } from "../../src/cluster.ts";
import { computeEras } from "../../src/insights.ts";
import { labelCategories } from "../../src/label.ts";
import { adjustedRandIndex, cosine } from "../../src/metrics.ts";
import { computeCentroids, primaryOf, scoreVectors } from "../../src/score.ts";
import { categoryTopics, topicLines, topicVectors, TOPICS } from "../../src/topics.ts";
import type { ScoreList } from "../../src/types.ts";
import { utf8Encode } from "../../src/util.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const GOLDEN = process.env.ERASE_GOLDEN_DIR ?? join(ROOT, "fixtures/golden");
const ARCHIVE = process.env.ERASE_ARCHIVE_DIR ?? join(ROOT, "fixtures/synthetic/small");
const READY = existsSync(join(GOLDEN, "posts.json")) && existsSync(join(ARCHIVE, "data"));
const MODEL_TESTS = process.env.ERASE_MODEL_TESTS === "1";
const KS = [5, 12, 20];
const DIM = 384;

const golden = <T>(name: string): T => JSON.parse(readFileSync(join(GOLDEN, name), "utf8")) as T;
const has = (name: string) => existsSync(join(GOLDEN, name));

function loadArchive(): XArchive {
  const dataDir = join(ARCHIVE, "data");
  const files = new Map<string, string>();
  for (const f of readdirSync(dataDir)) if (f.endsWith(".js")) files.set(`data/${f}`, readFileSync(join(dataDir, f), "utf8"));
  return parseArchive(files);
}

/** Raw golden embeddings. */
function loadEmbeddings(): { ids: string[]; vectors: Float32Array } {
  const ids = golden<string[]>("embedding_ids.json");
  const buf = readFileSync(join(GOLDEN, "embeddings.f32"));
  const vectors = new Float32Array(ids.length * DIM);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let i = 0; i < vectors.length; i++) vectors[i] = view.getFloat32(i * 4, true);
  if (buf.byteLength !== ids.length * DIM * 4) throw new Error("embeddings.f32 size doesn't match embedding_ids.json");
  return { ids, vectors };
}

/** Language-centered vectors computed here from the raw golden embeddings (spec §3b). */
function loadCentered(archive: XArchive): { ids: string[]; raw: Float32Array; vectors: Float64Array; langs: string[] } {
  const { ids, vectors: raw } = loadEmbeddings();
  const byId = new Map(archive.posts.map((p) => [p.id, p]));
  const langs = ids.map((id) => byId.get(id)!.lang_class);
  return { ids, raw, langs, vectors: centerVectors(raw, DIM, langs, languageMeans(raw, DIM, langs)) };
}

describe.skipIf(!READY)("parity with the Python prototype", () => {
  const archive = READY ? loadArchive() : (null as unknown as XArchive);

  it("parses identical normalized posts", () => {
    const expected = golden<unknown[]>("posts.json");
    expect(archive.posts.length).toBe(expected.length);
    expect(JSON.parse(JSON.stringify(archive.posts))).toEqual(expected);
  });

  it("embeds the same posts in the same order", () => {
    const { ids } = loadEmbeddings();
    expect(archive.posts.filter((p) => p.lang_class !== "none").map((p) => p.id)).toEqual(ids);
  });

  it.skipIf(!has("centering.json"))("computes the same language means", () => {
    const expected = golden<ReturnType<typeof centeringToJson>>("centering.json");
    const { ids, vectors: raw } = loadEmbeddings();
    const byId = new Map(archive.posts.map((p) => [p.id, p]));
    const mine = centeringToJson(languageMeans(raw, DIM, ids.map((id) => byId.get(id)!.lang_class)));
    expect(mine.center_min_group).toBe(expected.center_min_group);
    expect(mine.group_sizes).toEqual(expected.group_sizes);
    expect(mine.fallback_groups).toEqual(expected.fallback_groups);
    expect(Object.keys(mine.means)).toEqual(Object.keys(expected.means));
    let maxDiff = 0;
    for (const [k, mean] of Object.entries(expected.means)) {
      mean.forEach((v, d) => (maxDiff = Math.max(maxDiff, Math.abs(v - mine.means[k]![d]!))));
    }
    console.info(`centering: max mean diff ${maxDiff}`);
    expect(maxDiff).toBeLessThan(1e-12);
  });

  describe("clustering from the Python embeddings (raw golden + our centering)", () => {
    const { ids, vectors } = READY ? loadCentered(archive) : { ids: [], vectors: new Float64Array(0) };
    const linkage32 = READY ? buildLinkage(vectors, DIM) : null!;
    const linkage64 = READY ? buildLinkage(vectors, DIM, { precision: "float64" }) : null!;

    it.skipIf(!has("linkage.json"))("builds the same tree (float64 distances), heights within 1e-6", () => {
      const expected = golden<number[][]>("linkage.json");
      const rows = linkageRows(linkage64);
      expect(rows.length).toBe(expected.length);
      let sameMerges = 0;
      let maxHeightDiff = 0;
      rows.forEach((r, i) => {
        const e = expected[i]!;
        if (r[0] === e[0] && r[1] === e[1] && r[3] === e[3]) sameMerges++;
        maxHeightDiff = Math.max(maxHeightDiff, Math.abs(r[2] - e[2]!));
      });
      console.info(`linkage: ${sameMerges}/${rows.length} identical merges, max height diff ${maxHeightDiff}`);
      expect(maxHeightDiff).toBeLessThan(1e-6);
      expect(sameMerges / rows.length).toBeGreaterThan(0.95);
    });

    for (const k of KS) {
      it.skipIf(!has(`categories-k${k}.json`))(`cuts at k=${k} with ARI >= 0.95 (float32 and float64)`, () => {
        const expected = golden<Record<string, number>>(`categories-k${k}.json`);
        const want = ids.map((id) => expected[id]!);
        const ari32 = adjustedRandIndex(cutTree(linkage32, k), want);
        const got64 = cutTree(linkage64, k);
        const ari64 = adjustedRandIndex(got64, want);
        console.info(`k=${k}: ARI float32 ${ari32.toFixed(4)}, float64 ${ari64.toFixed(4)}, identical ids: ${Array.from(got64).every((c, i) => c === want[i])}`);
        expect(ari32).toBeGreaterThanOrEqual(0.95);
        expect(ari64).toBeGreaterThanOrEqual(0.95);
        // Posts without text are -1 everywhere.
        for (const p of archive.posts) if (p.lang_class === "none") expect(expected[p.id]).toBe(-1);
      });
    }
  });

  describe("labels, scores, eras and exports at k=12 (from the golden categories)", () => {
    const { ids, vectors } = READY ? loadCentered(archive) : { ids: [], vectors: new Float64Array(0) };
    const cats12 = READY && has("categories-k12.json") ? golden<Record<string, number>>("categories-k12.json") : {};
    const categories = Int32Array.from(ids, (id) => cats12[id] ?? -1);

    it.skipIf(!has("labels-k12.json"))("top-5 label terms overlap >= 3 for >= 80% of categories", () => {
      const expected = golden<Record<string, string[]>>("labels-k12.json");
      const byId = new Map(archive.posts.map((p) => [p.id, p]));
      const labels = labelCategories(ids.map((id) => byId.get(id)!.clean_text), categories);
      let good = 0;
      let exact = 0;
      const cats = Object.keys(expected);
      for (const c of cats) {
        const want = expected[c]!.slice(0, 5);
        const got = labels[Number(c)] ?? [];
        if (got.slice(0, 5).filter((t) => want.includes(t)).length >= Math.min(3, want.length)) good++;
        if (JSON.stringify(got) === JSON.stringify(expected[c])) exact++;
      }
      console.info(`labels: ${good}/${cats.length} categories overlap >= 3, ${exact} identical lists`);
      expect(good / cats.length).toBeGreaterThanOrEqual(0.8);
    });

    it.skipIf(!has("scores-k12.json"))("scores match (same categories, sims within 1e-5)", () => {
      const expected = golden<Record<string, ScoreList>>("scores-k12.json");
      const scores = scoreVectors(vectors, computeCentroids(vectors, DIM, categories));
      let maxDiff = 0;
      let sameLists = 0;
      ids.forEach((id, i) => {
        const want = expected[id]!;
        const got = scores[i]!;
        expect(got[0]![0]).toBe(want[0]![0]);
        if (JSON.stringify(got.map((s) => s[0])) === JSON.stringify(want.map((s) => s[0]))) sameLists++;
        for (const [c, sim] of got) {
          const w = want.find((s) => s[0] === c);
          if (w) maxDiff = Math.max(maxDiff, Math.abs(w[1] - sim));
        }
      });
      console.info(`scores: ${sameLists}/${ids.length} identical category lists, max sim diff ${maxDiff}`);
      expect(maxDiff).toBeLessThanOrEqual(1e-5);
      expect(sameLists / ids.length).toBeGreaterThanOrEqual(0.99);
    });

    it.skipIf(!has("eras-k12.json") || !has("scores-k12.json"))("computes the same eras", () => {
      const expected = golden<unknown[]>("eras-k12.json");
      const scores = golden<Record<string, ScoreList>>("scores-k12.json");
      const primary = archive.posts.map((p) => scores[p.id]?.[0]?.[0] ?? -1);
      expect(computeEras(archive.posts, primary)).toEqual(expected);
    });

    it.skipIf(!has("selection-example.json"))("builds the same selection items", () => {
      const expected = golden<{ items: unknown[]; account_id: string; username: string }>("selection-example.json");
      const scores = scoreVectors(vectors, computeCentroids(vectors, DIM, categories));
      const primary = primaryOf(scores);
      const selected = ids.filter((_, i) => primary[i] === 1);
      const sel = buildSelection(archive, selected);
      expect(sel.items).toEqual(expected.items);
      expect(sel.account_id).toBe(expected.account_id);
      expect(sel.username).toBe(expected.username);
    });

    it.skipIf(!has("filtered-tweets-example.js") || !has("selection-example.json"))(
      "writes a byte-identical filtered archive",
      () => {
        const sel = golden<{ items: Array<{ id: string }> }>("selection-example.json");
        const out = utf8Encode(exportFilteredArchive(archive, sel.items.map((i) => i.id)));
        const expected = readFileSync(join(GOLDEN, "filtered-tweets-example.js"));
        expect(Buffer.from(out).equals(expected)).toBe(true);
      },
    );
  });

  describe.skipIf(!has("topic_embeddings.f32"))("built-in topic names (from the Python embeddings)", () => {
    const lines = topicLines();
    const loadTopics = (): Float64Array => {
      const buf = readFileSync(join(GOLDEN, "topic_embeddings.f32"));
      expect(buf.byteLength).toBe(lines.texts.length * DIM * 4);
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const raw = Float32Array.from({ length: lines.texts.length * DIM }, (_, i) => view.getFloat32(i * 4, true));
      return topicVectors(raw, DIM, lines.owner, TOPICS.length);
    };
    for (const k of KS) {
      it.skipIf(!has(`topics-k${k}.json`) || !has(`categories-k${k}.json`))(`names >= 95% of categories the same at k=${k}`, () => {
        const { ids, vectors: raw } = loadEmbeddings();
        const cats = golden<Record<string, number>>(`categories-k${k}.json`);
        const expected = golden<Record<string, string>>(`topics-k${k}.json`);
        const got = categoryTopics(raw, DIM, Int32Array.from(ids, (id) => cats[id] ?? -1), loadTopics());
        const keys = Object.keys(expected);
        const same = keys.filter((c) => TOPICS[got[Number(c)]!]?.id === expected[c]).length;
        console.info(`topics k=${k}: ${same}/${keys.length} categories named the same`);
        expect(keys.length).toBeGreaterThan(0);
        expect(same / keys.length).toBeGreaterThanOrEqual(0.95);
      });
    }
  });

  describe.skipIf(!MODEL_TESTS)("embeddings (ERASE_MODEL_TESTS=1)", () => {
    it(
      "fp32 transformers.js embeddings have cosine >= 0.999 with the Python ones",
      async () => {
        const { TransformersEmbedder } = await import("../../src/embed/transformers.ts");
        const { ids, vectors } = loadEmbeddings();
        const byId = new Map(archive.posts.map((p) => [p.id, p]));
        const embedder = new TransformersEmbedder({
          dtype: "fp32",
          environment: process.env.ERASE_MODEL_CACHE ? { cacheDir: process.env.ERASE_MODEL_CACHE } : {},
        });
        const mine = await embedder.embed(ids.map((id) => byId.get(id)!.clean_text));
        let min = 1;
        for (let i = 0; i < ids.length; i++) {
          min = Math.min(min, cosine(mine.subarray(i * DIM, (i + 1) * DIM), vectors.subarray(i * DIM, (i + 1) * DIM)));
        }
        console.info(`embeddings: min cosine ${min.toFixed(6)} over ${ids.length} posts`);
        expect(min).toBeGreaterThanOrEqual(0.999);
        await embedder.dispose();
      },
      600_000,
    );
  });
});

if (!READY) {
  describe("parity with the Python prototype", () => {
    it.skip(`skipped: no golden files at ${GOLDEN} (run prototype/scripts/make_golden.py)`, () => {});
  });
}

// Clustering above the cap (contracts "Clustering above the cap"): golden made by
// `make_golden.py --archive fixtures/synthetic/full --cluster-cap 500` (real e5 embeddings of the full archive).
const CAP_DIR = process.env.ERASE_CAP_GOLDEN_DIR ?? join(GOLDEN, "cluster-cap");
const CAP_ARCHIVE = process.env.ERASE_CAP_ARCHIVE_DIR ?? join(ROOT, "fixtures/synthetic/full");
const CAP_READY = existsSync(join(CAP_DIR, "meta.json")) && existsSync(join(CAP_ARCHIVE, "data"));

describe.skipIf(!CAP_READY)("parity: clustering above the cap", () => {
  const meta = CAP_READY ? (JSON.parse(readFileSync(join(CAP_DIR, "meta.json"), "utf8")) as { cap: number; embedded: number }) : { cap: 0, embedded: 0 };
  const ids = CAP_READY ? (JSON.parse(readFileSync(join(CAP_DIR, "embedding_ids.json"), "utf8")) as string[]) : [];
  const raw = (() => {
    if (!CAP_READY) return new Float32Array(0);
    const buf = readFileSync(join(CAP_DIR, "embeddings.f32"));
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    return Float32Array.from({ length: ids.length * DIM }, (_, i) => view.getFloat32(i * 4, true));
  })();
  const archive = (() => {
    if (!CAP_READY) return null as unknown as XArchive;
    const files = new Map<string, string>();
    const dir = join(CAP_ARCHIVE, "data");
    for (const f of readdirSync(dir)) if (f.endsWith(".js")) files.set(`data/${f}`, readFileSync(join(dir, f), "utf8"));
    return parseArchive(files);
  })();

  it("embeds the same posts, above the cap", () => {
    expect(archive.posts.filter((p) => p.lang_class !== "none").map((p) => p.id)).toEqual(ids);
    expect(ids.length).toBe(meta.embedded);
    expect(ids.length).toBeGreaterThan(meta.cap);
  });

  for (const k of KS) {
    it(`assigns every post like Python at k=${k} (identical ids)`, () => {
      const byId = new Map(archive.posts.map((p) => [p.id, p]));
      const langs = ids.map((id) => byId.get(id)!.lang_class);
      const vectors = centerVectors(raw, DIM, langs, languageMeans(raw, DIM, langs));
      const sample = clusterSample(ids.length, meta.cap)!;
      const sampleVectors = new Float64Array(sample.length * DIM);
      sample.forEach((row, i) => sampleVectors.set(vectors.subarray(row * DIM, (row + 1) * DIM), i * DIM));
      const linkage = buildLinkage(sampleVectors, DIM, { precision: "float64" });
      const got = cutAll(linkage, k, vectors, DIM, sample);
      const expected = golden<Record<string, number>>(`cluster-cap/categories-k${k}.json`);
      const want = ids.map((id) => expected[id]!);
      const same = got.filter((c, i) => c === want[i]).length;
      console.info(`cap k=${k}: ${same}/${ids.length} identical ids, ARI ${adjustedRandIndex(got, want).toFixed(4)}`);
      expect(got.length).toBe(want.length);
      expect(adjustedRandIndex(got, want)).toBeGreaterThanOrEqual(0.95);
      expect(Array.from(got)).toEqual(want);
      for (const p of archive.posts) if (p.lang_class === "none") expect(expected[p.id]).toBe(-1);
      expect(cutTree(linkage, k).length).toBe(sample.length);
    });
  }
});
