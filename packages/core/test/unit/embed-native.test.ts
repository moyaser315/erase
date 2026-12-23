import { describe, expect, it } from "vitest";
import { FakeEmbedder, MemoryEmbeddingCache, type EmbedKind, type Embedder, type NativeEmbed } from "../../src/index.ts";
import { fallbackEmbedder, NATIVE_BATCH, NativeEmbedder } from "../../src/embed/native.ts";
import { createWorkerHandler, type WorkerResponse } from "../../src/worker-handler.ts";
import { createHostClient, serveWorkerHost, type WorkerPort } from "../../src/worker-host.ts";
import { basicArchiveFiles } from "../helpers.ts";
import { testSources } from "../sources.ts";

const TEXTS = ["الحمد لله خلصت المشروع", "ana mesh fahem el code da", "shipped the new parser", "عملت refactor للكود"];
const fake = new FakeEmbedder({ dim: 384 });

/** A native runtime that answers like the fake embedder and records each request's size. */
function recordingNative(calls: number[], fail?: () => boolean): NativeEmbed {
  return async (texts: string[], kind: EmbedKind) => {
    calls.push(texts.length);
    if (fail?.()) throw new Error("helper crashed");
    return fake.embed(texts, { kind });
  };
}

describe("NativeEmbedder", () => {
  it("returns the native rows in order for Arabic, Arabizi, English and mixed posts", async () => {
    const out = await new NativeEmbedder(recordingNative([])).embed(TEXTS, { kind: "query" });
    expect(out).toEqual(await fake.embed(TEXTS, { kind: "query" }));
  });

  it("sends at most one batch per request and reports progress after each", async () => {
    const calls: number[] = [];
    const texts = Array.from({ length: NATIVE_BATCH * 2 + 5 }, (_, i) => `${TEXTS[i % 4]} ${i}`);
    const progress: number[] = [];
    await new NativeEmbedder(recordingNative(calls)).embed(texts, { onProgress: (done) => progress.push(done) });
    expect(calls).toEqual([NATIVE_BATCH, NATIVE_BATCH, 5]);
    expect(progress).toEqual([NATIVE_BATCH, NATIVE_BATCH * 2, texts.length]);
  });

  it("splits a batch of very long posts", async () => {
    const calls: number[] = [];
    const long = "ي".repeat(600_000);
    await new NativeEmbedder(recordingNative(calls)).embed([long, long, "short"]);
    expect(calls).toEqual([1, 2]);
  });

  it("rejects an answer of the wrong size", async () => {
    const short: NativeEmbed = async () => new Float32Array(3);
    await expect(new NativeEmbedder(short).embed(TEXTS)).rejects.toThrow(/returned 3 values/);
  });
});

describe("fallbackEmbedder", () => {
  it("switches to the in-page reader for good after the first failure", async () => {
    const calls: number[] = [];
    let built = 0;
    const e = fallbackEmbedder(new NativeEmbedder(recordingNative(calls, () => true)), () => (built++, fake));
    expect(await e.embed(TEXTS)).toEqual(await fake.embed(TEXTS));
    expect(await e.embed(TEXTS)).toEqual(await fake.embed(TEXTS));
    expect(calls).toEqual([4]);
    expect(built).toBe(1);
  });

  it("does not switch when the run was cancelled", async () => {
    const controller = new AbortController();
    const primary: Embedder = { modelId: "m", dim: 384, embed: async () => (controller.abort(), Promise.reject(new Error("cancelled"))) };
    let built = 0;
    const e = fallbackEmbedder(primary, () => (built++, fake));
    await expect(e.embed(TEXTS, { signal: controller.signal })).rejects.toThrow("cancelled");
    expect(built).toBe(0);
  });
});

/** A worker host client linked to a main-thread host over cloned messages. */
function linked(nativeEmbed?: NativeEmbed) {
  const toMain: Array<(e: { data: unknown }) => void> = [];
  let client: ReturnType<typeof createHostClient>;
  const port: WorkerPort = {
    postMessage: (message) => queueMicrotask(() => client.receive(structuredClone(message))),
    addEventListener: (_t, l) => void toMain.push(l),
    removeEventListener: () => {},
  };
  client = createHostClient((message) => queueMicrotask(() => toMain.forEach((l) => l({ data: structuredClone(message) }))));
  serveWorkerHost(port, nativeEmbed === undefined ? {} : { nativeEmbed });
  return client;
}

describe("native reading over the worker host", () => {
  it("carries texts to the main thread and vectors back", async () => {
    const calls: number[] = [];
    const out = await linked(recordingNative(calls)).nativeEmbed(TEXTS, "passage");
    expect(out).toEqual(await fake.embed(TEXTS));
    expect(calls).toEqual([4]);
  });

  it("fails with a code when the host has no native runtime or it fails", async () => {
    await expect(linked().nativeEmbed(TEXTS, "passage")).rejects.toMatchObject({ code: "embed_native_failed", message: "embed_native_unavailable" });
    await expect(linked(recordingNative([], () => true)).nativeEmbed(TEXTS, "passage")).rejects.toMatchObject({ code: "embed_native_failed" });
    await expect(linked(recordingNative([])).nativeEmbed([], "passage")).rejects.toMatchObject({ message: "embed_native_invalid" });
  });
});

describe("worker handler engine", () => {
  async function analyzeWith(nativeEmbed: NativeEmbed | undefined, engine: "native" | "wasm", cache = new MemoryEmbeddingCache()) {
    let inPage = 0;
    const out: WorkerResponse[] = [];
    const handle = createWorkerHandler({
      sources: testSources,
      createEmbedder: () => (inPage++, new FakeEmbedder()),
      embeddingCache: cache,
      ...(nativeEmbed === undefined ? {} : { nativeEmbed }),
    });
    await handle({ id: 1, type: "analyze", input: basicArchiveFiles(), options: { k: 2, embedder: { dtype: "q8", engine } } }, (r) => out.push(r));
    return { inPage, result: out.find((r) => r.type === "result"), errors: out.filter((r) => r.type === "error") };
  }

  it("reads natively when asked and never builds the in-page model", async () => {
    const calls: number[] = [];
    const { inPage, result, errors } = await analyzeWith(recordingNative(calls), "native");
    expect(errors).toEqual([]);
    expect(result).toBeDefined();
    expect(calls.length).toBeGreaterThan(0);
    expect(inPage).toBe(0);
  });

  it("falls back to the in-page model when the native runtime fails", async () => {
    const { inPage, result } = await analyzeWith(recordingNative([], () => true), "native");
    expect(result).toBeDefined();
    expect(inPage).toBe(1);
  });

  it("keeps native and in-page vectors apart in the cache", async () => {
    const cache = new MemoryEmbeddingCache();
    await analyzeWith(recordingNative([]), "native", cache);
    const afterNative = cache.size;
    const calls: number[] = [];
    await analyzeWith(recordingNative(calls), "wasm", cache);
    expect(cache.size).toBe(afterNative * 2);
    expect(calls).toEqual([]);
  });
});
