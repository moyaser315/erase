import { describe, expect, it } from "vitest";
import { clusterSample, cutAll, cutTree, joinByCentroid, buildLinkage, DEFAULT_CLUSTER_CAP } from "../../src/cluster.ts";
import { FakeEmbedder } from "../../src/embed/index.ts";
import { analyze, categorize } from "../../src/pipeline.ts";
import { basicArchiveFiles } from "../helpers.ts";
import { testSources } from "../sources.ts";

describe("clusterSample", () => {
  it("is everything (null) up to the cap", () => {
    expect(clusterSample(10, 10)).toBeNull();
    expect(clusterSample(3, 10)).toBeNull();
    expect(DEFAULT_CLUSTER_CAP).toBe(15000);
  });

  it("takes evenly spaced rows floor(s * n / cap), ascending, without a random generator", () => {
    expect(Array.from(clusterSample(10, 4)!)).toEqual([0, 2, 5, 7]);
    expect(Array.from(clusterSample(11, 10)!)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => Math.floor((s * 11) / 10)));
    const big = clusterSample(54_985, 15_000)!;
    expect(big.length).toBe(15_000);
    for (let i = 1; i < big.length; i++) expect(big[i]!).toBeGreaterThan(big[i - 1]!);
    expect(big[0]).toBe(0);
    expect(big[big.length - 1]!).toBeLessThan(54_985);
    expect(Array.from(clusterSample(54_985, 15_000)!)).toEqual(Array.from(big));
  });
});

describe("joinByCentroid", () => {
  // 1-D points on dim 1: sample rows 0, 1 (left blob) and 4, 5 (right blob).
  const vectors = Float64Array.from([0, 1, 2, 3, 10, 11]);
  const sample = Int32Array.from([0, 1, 4, 5]);

  it("keeps sample rows and sends the others to the nearest centroid", () => {
    // Centroids: 0.5 and 10.5. Row 2 (2) and row 3 (3) are closer to 0.5.
    const labels = joinByCentroid(vectors, 1, sample, Int32Array.from([0, 0, 1, 1]));
    expect(Array.from(labels)).toEqual([0, 0, 0, 0, 1, 1]);
  });

  it("gives ties to the lowest cluster id, then renumbers by size", () => {
    // Row 1 (value 2) sits exactly between the centroids 0 and 4.
    const v = Float64Array.from([0, 2, 4]);
    expect(Array.from(joinByCentroid(v, 1, Int32Array.from([0, 2]), Int32Array.from([0, 1])))).toEqual([0, 0, 1]);
    // Ids swapped: the tie goes to id 0 again (now the right-hand cluster); sizes then decide the final ids.
    expect(Array.from(joinByCentroid(v, 1, Int32Array.from([0, 2]), Int32Array.from([1, 0])))).toEqual([1, 0, 0]);
  });

  it("does not move a sample row to another cluster, even when its centroid is closer", () => {
    // Sample row 1 (value 5) is labelled with the left cluster but sits next to the right centroid.
    const v = Float64Array.from([0, 5, 9, 10, 11]);
    const labels = joinByCentroid(v, 1, Int32Array.from([0, 1, 3, 4]), Int32Array.from([0, 0, 1, 1]));
    expect(labels[1]).toBe(labels[0]);
    expect(labels[2]).toBe(labels[3]);
  });
});

/** An archive in the real file format: Arabic, Arabizi and English posts on three themes, plus mixed posts. */
function mixedArchive(posts = 90): Map<string, string> {
  const themes = [
    ["كرة القدم مباراة الدوري", "هدف رائع في المباراة", "الاهلي والزمالك مباراة"],
    ["ana ba7eb el kora el nharda", "el match kan helw awy", "yalla ya zamalek el match"],
    ["coffee espresso beans morning", "latte roast beans coffee", "morning espresso coffee shop"],
    ["مباراة اليوم match tonight كرة", "coffee قهوة الصباح morning", "ana ba7eb el قهوة morning coffee"],
  ];
  const tweets: unknown[] = [];
  for (let n = 0; n < posts; n++) {
    const texts = themes[n % themes.length]!;
    const id = String(2_000_000 + n);
    tweets.push({
      tweet: {
        id_str: id,
        id,
        full_text: `${texts[Math.floor(n / themes.length) % texts.length]} ${n}`,
        created_at: `Mon Jan ${String(1 + (n % 28)).padStart(2, "0")} 10:00:00 +0000 2024`,
        favorite_count: "0",
        retweet_count: "0",
        lang: n % 4 === 0 ? "ar" : "en",
        entities: { hashtags: [], symbols: [], user_mentions: [], urls: [] },
      },
    });
  }
  const files = basicArchiveFiles();
  files.set("data/tweets.js", "window.YTD.tweets.part0 = " + JSON.stringify(tweets, null, 2));
  files.delete("data/tweets-part1.js");
  return files;
}

const run = (cap?: number, k = 4) =>
  analyze(mixedArchive(), { sources: testSources, embedder: new FakeEmbedder(), k, ...(cap === undefined ? {} : { clusterCap: cap }) });

describe("analyze above the cluster cap", () => {
  it("is unchanged when the archive fits (same tree and categories as the default cap)", async () => {
    const defaultRun = await run();
    const roomy = await run(10_000);
    expect(defaultRun.sample).toBeNull();
    expect(Array.from(roomy.linkage.z)).toEqual(Array.from(defaultRun.linkage.z));
    expect(Array.from(roomy.categorization.categories)).toEqual(Array.from(defaultRun.categorization.categories));
    expect(defaultRun.linkage.n).toBe(defaultRun.embeddedIndex.length);
  });

  it("builds the tree on the sample and assigns every embedded post", async () => {
    const result = await run(30);
    const n = result.embeddedIndex.length;
    expect(n).toBeGreaterThan(30);
    expect(Array.from(result.sample!)).toEqual(Array.from(clusterSample(n, 30)!));
    expect(result.linkage.n).toBe(30);
    expect(result.categorization.categories.length).toBe(n);
    expect(Array.from(result.categorization.categories).every((c) => c >= 0 && c < result.categorization.count)).toBe(true);
    expect(result.categorization.sizes.reduce((a, b) => a + b, 0)).toBe(n);
    expect(result.categorization.sizes).toEqual([...result.categorization.sizes].sort((a, b) => b - a));
    // Every post with text has a category; none is left at -1.
    result.archive.posts.forEach((p, i) => {
      const c = result.categorization.postCategories[i]!;
      expect(c === -1).toBe(p.lang_class === "none");
    });
    expect(result.archive.posts.some((p) => p.lang_class === "arabic")).toBe(true);
    expect(result.archive.posts.some((p) => p.lang_class === "arabizi")).toBe(true);
  });

  it("is deterministic and re-cuts at other k without rebuilding the tree", async () => {
    const a = await run(30);
    const b = await run(30);
    expect(Array.from(b.categorization.categories)).toEqual(Array.from(a.categorization.categories));
    for (const k of [2, 5, 8]) {
      const cat = categorize(a, { k });
      const direct = cutAll(a.linkage, k, a.vectors, a.dim, a.sample);
      expect(Array.from(cat.categories)).toEqual(Array.from(direct));
      expect(cat.categories.length).toBe(a.embeddedIndex.length);
      expect(cat.count).toBeLessThanOrEqual(k);
    }
  });

  it("keeps the sample rows in the cluster the Ward cut gave them", async () => {
    const a = await run(30);
    const sampleVectors = new Float64Array(30 * a.dim);
    a.sample!.forEach((row, i) => sampleVectors.set(a.vectors.subarray(row * a.dim, (row + 1) * a.dim), i * a.dim));
    const cut = cutTree(buildLinkage(sampleVectors, a.dim), 4);
    const all = joinByCentroid(a.vectors, a.dim, a.sample!, cut);
    // Two sample posts in the same Ward cluster stay together after renumbering.
    a.sample!.forEach((rowA, i) => {
      a.sample!.forEach((rowB, j) => {
        if (j > i && cut[i] === cut[j]) expect(all[rowA]).toBe(all[rowB]);
      });
    });
  });
});
