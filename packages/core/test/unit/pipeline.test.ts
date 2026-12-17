import { describe, expect, it } from "vitest";
import { FakeEmbedder, type EmbedOptions } from "../../src/embed/index.ts";
import { alignBrand, analyze, categorize, rescore, type ProgressEvent } from "../../src/pipeline.ts";
import type { Post } from "../../src/types.ts";
import { createWorkerHandler, parseWorkerRequest, type EmbedderConfig, type WorkerResponse } from "../../src/worker-handler.ts";
import { basicArchiveFiles } from "../helpers.ts";
import { parseArchive, testSources } from "../sources.ts";

const analyzeX = (input: Parameters<typeof analyze>[0], options: Parameters<typeof analyze>[1]) =>
  analyze(input, { sources: testSources, ...options });

/** A small archive in the real file format with three clear topics. */
function topicArchive(): Map<string, string> {
  const topics = [
    ["rust compiler borrow checker", "rust cargo crate release", "rust traits lifetimes compiler"],
    ["كرة القدم مباراة الدوري", "مباراة الدوري هدف رائع", "القدم الدوري الاهلي مباراة"],
    ["coffee espresso beans morning", "espresso coffee latte morning", "morning coffee beans roast"],
  ];
  const tweets: unknown[] = [];
  let n = 0;
  for (let round = 0; round < 3; round++) {
    topics.forEach((texts, t) => {
      const id = String(1_000_000 + n++);
      const day = String(1 + n).padStart(2, "0");
      tweets.push({
        tweet: {
          id_str: id,
          id,
          full_text: `${texts[round]} ${round}x${t}`,
          created_at: `Mon Jan ${day} 10:00:00 +0000 2024`,
          favorite_count: "0",
          retweet_count: "0",
          lang: t === 1 ? "ar" : "en",
          entities: { hashtags: [], symbols: [], user_mentions: [], urls: [] },
        },
      });
    });
  }
  const files = basicArchiveFiles();
  files.set("data/tweets.js", "window.YTD.tweets.part0 = " + JSON.stringify(tweets, null, 2));
  files.delete("data/tweets-part1.js");
  return files;
}

describe("analyze", () => {
  it("runs parse → embed → cluster → label → score with progress", async () => {
    const events: ProgressEvent[] = [];
    const result = await analyzeX(topicArchive(), {
      embedder: new FakeEmbedder({ batchSize: 4 }),
      // Raw vectors: with 3 Arabic and 6 Latin toy posts, centering isn't meaningful here.
      center: false,
      k: 3,
      tau: 0.3,
      delta: 0.05,
      onProgress: (e) => events.push(e),
    });
    expect(events[0]).toEqual({ stage: "parse", done: 0, total: 1 });
    expect(events.at(-1)).toEqual({ stage: "done", done: 1, total: 1 });
    expect(events.filter((e) => e.stage === "embed").map((e) => e.done)).toEqual([0, 4, 8, 9]);
    const stages = [...new Set(events.map((e) => e.stage))];
    expect(stages).toEqual(["parse", "embed", "cluster", "label", "score", "done"]);

    expect(result.embeddedIds).toHaveLength(9);
    expect(result.embeddings).toHaveLength(9 * 384);
    expect(result.linkage.n).toBe(9);
    const c = result.categorization;
    expect(c.count).toBe(3);
    expect(c.sizes).toEqual([3, 3, 3]);
    // Each topic lands in one category.
    const posts = result.archive.posts;
    const catOf = (word: string) =>
      new Set(posts.flatMap((p, i) => (p.text.includes(word) ? [c.postCategories[i]] : [])));
    expect(catOf("rust").size).toBe(1);
    expect(catOf("coffee").size).toBe(1);
    expect(catOf("الدوري").size).toBe(1);
    expect(c.labels.flat()).toEqual(expect.arrayContaining(["rust", "coffee", "الدوري"]));
    expect(Array.from(c.primary)).toEqual(Array.from(c.postCategories));
    expect(c.scores.every((s) => s.length >= 1)).toBe(true);
  });

  it("centers by language before clustering, keeps raw embeddings for brand alignment", async () => {
    const result = await analyzeX(topicArchive(), { embedder: new FakeEmbedder(), k: 3 });
    expect(result.centering!.groupSizes).toEqual({ arabic: 3, latin: 6 });
    expect(result.centering!.fallbackGroups).toEqual(["arabic"]);
    expect(result.vectors).toBeInstanceOf(Float64Array);
    for (let i = 0; i < 9; i++) {
      let s = 0;
      for (let d = 0; d < 384; d++) s += result.vectors[i * 384 + d]! ** 2;
      expect(Math.sqrt(s)).toBeCloseTo(1, 12);
    }
    expect(result.vectors[0]).not.toBe(result.embeddings[0]);
    const off = await analyzeX(topicArchive(), { embedder: new FakeEmbedder(), k: 3, center: false });
    expect(off.centering).toBeNull();
    expect(Array.from(off.vectors)).toEqual(Array.from(off.embeddings));
  });

  it("gives posts without text category -1 and skips embedding them", async () => {
    const archive = parseArchive(basicArchiveFiles());
    const result = await analyze(archive, { embedder: new FakeEmbedder(), k: 2 });
    const media = archive.posts.findIndex((p: Post) => p.lang_class === "none");
    expect(result.embeddedIds).not.toContain(archive.posts[media]!.id);
    expect(result.categorization.postCategories[media]).toBe(-1);
    expect(result.categorization.primary[media]).toBe(-1);
    expect(result.embeddedIds).toHaveLength(9);
  });

  it("re-cuts and rescores without re-embedding", async () => {
    const result = await analyzeX(topicArchive(), { embedder: new FakeEmbedder(), k: 3 });
    expect(categorize(result, { k: 1 }).count).toBe(1);
    expect(categorize(result, { k: 9 }).count).toBe(9);
    const re = rescore(result, result.categorization.categories, { rejected: [0], tau: 0.3 });
    expect(re.rejected).toEqual([0]);
    expect(re.centroids.ids).toEqual([1, 2]);
    expect(Array.from(re.primary).every((c) => c !== 0)).toBe(true);
  });

  it("scores brand alignment with a query embedding", async () => {
    const embedder = new FakeEmbedder();
    const result = await analyzeX(topicArchive(), { embedder, k: 3 });
    const brand = await alignBrand(result, embedder, "rust compiler crate");
    const best = brand.scores.indexOf(Math.max(...brand.scores));
    expect(result.archive.posts[result.embeddedIndex[best]!]!.text).toContain("rust");
    expect(Math.max(...brand.percentiles)).toBe(100);
  });

  it("can be cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(analyzeX(topicArchive(), { embedder: new FakeEmbedder(), signal: controller.signal })).rejects.toThrow();
  });
});

describe("worker handler", () => {
  it("handles analyze, categorize, rescore, brand and errors", async () => {
    const out: WorkerResponse[] = [];
    const post = (r: WorkerResponse) => out.push(r);
    const handle = createWorkerHandler({ sources: testSources, createEmbedder: () => new FakeEmbedder() });

    await handle({ id: 1, type: "categorize", options: { k: 2 } }, post);
    expect(out.pop()).toEqual({ id: 1, type: "error", message: "no analysis yet: send 'analyze' first" });

    await handle({ id: 2, type: "analyze", input: topicArchive(), options: { k: 3, embedder: { dtype: "q8" } } }, post);
    const result = out.find((r) => r.id === 2 && r.type === "result");
    expect(result).toBeDefined();
    expect(out.some((r) => r.id === 2 && r.type === "progress")).toBe(true);
    // Results must survive structured cloning (postMessage).
    expect(() => structuredClone(result)).not.toThrow();

    await handle({ id: 3, type: "categorize", options: { k: 2 } }, post);
    expect(out.at(-1)).toMatchObject({ id: 3, type: "result", result: { k: 2, count: 2 } });

    await handle({ id: 4, type: "rescore", options: { rejected: [1] } }, post);
    expect(out.at(-1)).toMatchObject({ id: 4, type: "result", result: { k: 2, rejected: [1] } });

    await handle({ id: 5, type: "brand", description: "coffee" }, post);
    expect(out.at(-1)).toMatchObject({ id: 5, type: "result" });

    await handle({ id: 6, type: "analyze", input: { "nothing.txt": "" } }, post);
    expect(out.at(-1)).toMatchObject({ id: 6, type: "error" });
  });
});

/** FakeEmbedder that counts the texts it embedded. */
class CountingEmbedder extends FakeEmbedder {
  embedded = 0;
  override async embed(texts: readonly string[], options?: EmbedOptions): Promise<Float32Array> {
    this.embedded += texts.length;
    return super.embed(texts, options);
  }
}

describe("analyze limits", () => {
  it("refuses an archive too large to cluster before embedding anything", async () => {
    const embedder = new CountingEmbedder();
    await expect(analyzeX(topicArchive(), { embedder, maxClusterBytes: 1000 })).rejects.toMatchObject({
      code: "cluster_too_large",
    });
    expect(embedder.embedded).toBe(0);
  });

  it("passes archive limits to the parser", async () => {
    await expect(analyzeX(topicArchive(), { embedder: new FakeEmbedder(), limits: { maxUnpackedBytes: 100 } })).rejects.toMatchObject({
      code: "archive_too_large",
    });
  });
});

describe("worker messages", () => {
  const run = async (msg: unknown, configs: EmbedderConfig[] = []) => {
    const out: WorkerResponse[] = [];
    const handle = createWorkerHandler({ sources: testSources,
      createEmbedder: (config) => {
        configs.push(config);
        return new FakeEmbedder();
      },
    });
    await handle(msg, (r) => out.push(r));
    return out;
  };

  it("answers an unknown or malformed message with an error, never a crash", async () => {
    expect(await run({ id: 7, type: "delete-everything" })).toEqual([
      { id: 7, type: "error", code: "worker_message_invalid", message: expect.stringMatching(/unknown type/) },
    ]);
    expect(await run("analyze")).toMatchObject([{ id: -1, type: "error", code: "worker_message_invalid" }]);
    expect(await run({ id: "1", type: "brand", description: "x" })).toMatchObject([{ id: -1, type: "error" }]);
    expect(await run({ id: 2, type: "categorize", options: { k: "12" } })).toMatchObject([
      { id: 2, type: "error", code: "worker_message_invalid" },
    ]);
    expect(await run({ id: 3, type: "rescore", options: { tau: Number.NaN } })).toMatchObject([{ id: 3, type: "error" }]);
    expect(await run({ id: 4, type: "brand", description: "ق".repeat(5000) })).toMatchObject([{ id: 4, type: "error" }]);
    expect(await run({ id: 5, type: "analyze", input: 42 })).toMatchObject([{ id: 5, type: "error" }]);
  });

  it("passes only allow-listed embedder options, never remoteHost or another model", async () => {
    const configs: EmbedderConfig[] = [];
    const environment = { remoteHost: "https://evil.example", wasmPaths: "/ort/", customCache: {}, useBrowserCache: true };
    const embedder = { model: "evil/model", revision: "main", dtype: "fp32", batchSize: 8, environment, extra: 1 };
    const out = await run({ id: 1, type: "analyze", input: topicArchive(), options: { k: 3, embedder } }, configs);
    expect(out.at(-1)).toMatchObject({ id: 1, type: "result" });
    expect(configs).toEqual([{ dtype: "fp32", batchSize: 8, environment: { wasmPaths: "/ort/", useBrowserCache: true } }]);
  });

  it.each(["https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/", "//cdn.example/ort/", "javascript:alert(1)", "/ort/ x"])(
    "refuses wasmPaths %s",
    (wasmPaths) => {
      expect(() =>
        parseWorkerRequest({ id: 1, type: "analyze", input: {}, options: { embedder: { environment: { wasmPaths } } } }),
      ).toThrow(/embedder\.environment\.wasmPaths/);
    },
  );
});
