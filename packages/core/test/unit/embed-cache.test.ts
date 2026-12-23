import { describe, expect, it } from "vitest";
import { cachedEmbedder, embeddingKey, FakeEmbedder, MemoryEmbeddingCache, type EmbedOptions, type Embedder, type EmbeddingCache } from "../../src/index.ts";
import { createHostClient, serveWorkerHost, type WorkerPort } from "../../src/worker-host.ts";

const TEXTS = [
  "shipped the new parser today",
  "الحمد لله خلصت المشروع النهارده",
  "ana mesh fahem el code da khales",
  "عملت refactor للكود كله والـ tests passed",
];

/** A FakeEmbedder that records every text it embeds. */
class CountingEmbedder implements Embedder {
  readonly inner = new FakeEmbedder({ dim: 16 });
  readonly modelId = this.inner.modelId;
  readonly dim = this.inner.dim;
  seen: string[] = [];
  async embed(texts: readonly string[], options?: EmbedOptions): Promise<Float32Array> {
    this.seen.push(...texts);
    return this.inner.embed(texts, options);
  }
}

describe("cachedEmbedder", () => {
  it("embeds Arabic, Arabizi, English and mixed posts once and answers the second run from the cache", async () => {
    const inner = new CountingEmbedder();
    const cache = new MemoryEmbeddingCache();
    const first = await cachedEmbedder(inner, cache, { namespace: "m|q8" }).embed(TEXTS);
    expect(inner.seen).toEqual(TEXTS);
    expect(cache.size).toBe(4);

    inner.seen = [];
    const second = await cachedEmbedder(inner, cache, { namespace: "m|q8" }).embed(TEXTS);
    expect(inner.seen).toEqual([]);
    expect(second).toEqual(first);
    expect(first).toEqual(await new FakeEmbedder({ dim: 16 }).embed(TEXTS));
  });

  it("keeps rows in input order when some texts are cached and some repeat", async () => {
    const inner = new CountingEmbedder();
    const cache = new MemoryEmbeddingCache();
    const wrapped = cachedEmbedder(inner, cache, { namespace: "m" });
    await wrapped.embed([TEXTS[1]!]);
    inner.seen = [];
    const texts = [TEXTS[0]!, TEXTS[1]!, TEXTS[0]!, TEXTS[3]!];
    const out = await wrapped.embed(texts);
    expect(inner.seen).toEqual([TEXTS[0], TEXTS[3]]);
    expect(out).toEqual(await new FakeEmbedder({ dim: 16 }).embed(texts));
  });

  it("keeps the chunks that finished when a run is stopped", async () => {
    const inner = new CountingEmbedder();
    const cache = new MemoryEmbeddingCache();
    const controller = new AbortController();
    const stopping: Embedder = {
      modelId: inner.modelId,
      dim: inner.dim,
      async embed(texts, options) {
        const out = await inner.embed(texts, options);
        if (inner.seen.length >= 2) controller.abort();
        return out;
      },
    };
    await expect(cachedEmbedder(stopping, cache, { namespace: "m", chunk: 2 }).embed(TEXTS, { signal: controller.signal })).rejects.toThrow();
    expect(cache.size).toBe(2);
    inner.seen = [];
    await cachedEmbedder(inner, cache, { namespace: "m", chunk: 2 }).embed(TEXTS);
    expect(inner.seen).toEqual(TEXTS.slice(2));
  });

  it("does not share vectors across models, precisions or kinds", async () => {
    expect(await embeddingKey("a|q8", "passage", TEXTS[1]!)).not.toBe(await embeddingKey("a|fp32", "passage", TEXTS[1]!));
    expect(await embeddingKey("a|q8", "passage", TEXTS[2]!)).not.toBe(await embeddingKey("a|q8", "query", TEXTS[2]!));
    expect(await embeddingKey("a|q8", "passage", TEXTS[3]!)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("reports progress up to the total, counting cached texts as done", async () => {
    const cache = new MemoryEmbeddingCache();
    const wrapped = cachedEmbedder(new FakeEmbedder({ dim: 16, batchSize: 1 }), cache, { namespace: "m" });
    await wrapped.embed(TEXTS.slice(0, 2));
    const seen: number[] = [];
    await wrapped.embed(TEXTS, { onProgress: (done, total) => (expect(total).toBe(4), seen.push(done)) });
    expect(seen[0]).toBe(2);
    expect(seen.at(-1)).toBe(4);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });

  it("treats a failing cache as empty and still returns the vectors", async () => {
    const broken: EmbeddingCache = {
      getMany: () => Promise.reject(new Error("disk")),
      setMany: () => Promise.reject(new Error("disk")),
    };
    const out = await cachedEmbedder(new FakeEmbedder({ dim: 16 }), broken, { namespace: "m" }).embed(TEXTS);
    expect(out).toEqual(await new FakeEmbedder({ dim: 16 }).embed(TEXTS));
  });
});

describe("embedding cache over the worker host", () => {
  function linked(store: EmbeddingCache) {
    const toMain: Array<(e: { data: unknown }) => void> = [];
    let client: ReturnType<typeof createHostClient>;
    const port: WorkerPort = {
      postMessage: (message) => queueMicrotask(() => client.receive(structuredClone(message))),
      addEventListener: (_t, l) => void toMain.push(l),
      removeEventListener: () => {},
    };
    client = createHostClient((message) => queueMicrotask(() => toMain.forEach((l) => l({ data: structuredClone(message) }))));
    serveWorkerHost(port, { embeddingCache: store });
    return client.embeddingCache;
  }

  it("saves and reads vectors through messages", async () => {
    const store = new MemoryEmbeddingCache();
    const remote = linked(store);
    const key = await embeddingKey("m", "passage", TEXTS[1]!);
    await remote.setMany(new Map([[key, Float32Array.from([1, 2, 3])]]));
    expect(store.size).toBe(1);
    const found = await remote.getMany([key, "0".repeat(32)]);
    expect([...found.keys()]).toEqual([key]);
    expect(Array.from(found.get(key)!)).toEqual([1, 2, 3]);
  });

  it("ignores keys and vectors that are not valid", async () => {
    const store = new MemoryEmbeddingCache();
    const remote = linked(store);
    await remote.setMany(new Map([["../../etc", Float32Array.from([1])]]));
    expect(store.size).toBe(0);
    expect((await remote.getMany(["not-a-key"])).size).toBe(0);
  });
});
