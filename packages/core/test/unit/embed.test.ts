import { describe, expect, it } from "vitest";
import { e5Input, FakeEmbedder } from "../../src/embed/index.ts";
import {
  configureEnvironment,
  TransformersEmbedder,
  type FeatureExtractor,
  type TransformersEnv,
} from "../../src/embed/transformers.ts";
import { DEFAULTS } from "../../src/resources.ts";
import { cosine } from "../../src/metrics.ts";

const row = (m: Float32Array, i: number, dim = 384) => m.subarray(i * dim, (i + 1) * dim);

describe("e5Input", () => {
  it("adds the e5 prefixes", () => {
    expect(e5Input("hello")).toBe("passage: hello");
    expect(e5Input("tech + faith", "query")).toBe("query: tech + faith");
  });
});

describe("FakeEmbedder", () => {
  it("is deterministic, normalized and topic-sensitive", async () => {
    const e = new FakeEmbedder();
    const texts = ["rust compiler crate", "rust crate release", "قهوة الصباح", "", "ana 3ayez a5ls el project", "el deploy خلص النهارده"];
    const a = await e.embed(texts);
    const b = await e.embed(texts);
    expect(Array.from(a)).toEqual(Array.from(b));
    for (let i = 0; i < texts.length; i++) expect(Math.hypot(...row(a, i))).toBeCloseTo(1, 5);
    expect(cosine(row(a, 0), row(a, 1))).toBeGreaterThan(cosine(row(a, 0), row(a, 2)));
  });

  it("reports progress per batch", async () => {
    const progress: number[] = [];
    await new FakeEmbedder({ batchSize: 2 }).embed(["a", "b", "c"], { onProgress: (d) => progress.push(d) });
    expect(progress).toEqual([2, 3]);
  });
});

describe("TransformersEmbedder (injected pipeline, no model)", () => {
  /** Fake extractor: the vector encodes the input text's length and first char, normalized. */
  function fakeExtractor(calls: string[][]): FeatureExtractor {
    return async (texts) => {
      calls.push(texts);
      const data = new Float32Array(texts.length * 384);
      texts.forEach((t, i) => {
        const last = t.codePointAt(t.length - 1)!;
        const n = Math.hypot(t.length, last);
        data[i * 384] = t.length / n;
        data[i * 384 + 1] = last / n;
      });
      return { data, dims: [texts.length, 384] };
    };
  }

  it("prefixes, batches by length and keeps input order", async () => {
    const calls: string[][] = [];
    const loads: Array<{ model: string; dtype: string; revision: string }> = [];
    const embedder = new TransformersEmbedder({
      batchSize: 2,
      dtype: "fp32",
      loadPipeline: async (model, opts) => {
        loads.push({ model, dtype: opts.dtype, revision: opts.revision });
        return fakeExtractor(calls);
      },
    });
    const texts = ["a much longer text here", "hi", "mid size"];
    const progress: number[] = [];
    const out = await embedder.embed(texts, { onProgress: (d) => progress.push(d) });
    expect(loads).toEqual([{ model: "Xenova/multilingual-e5-small", dtype: "fp32", revision: DEFAULTS.model_js_revision }]);
    expect(calls).toEqual([["passage: hi", "passage: mid size"], ["passage: a much longer text here"]]);
    expect(progress).toEqual([2, 3]);
    texts.forEach((t, i) => {
      const s = `passage: ${t}`;
      const n = Math.hypot(s.length, s.codePointAt(s.length - 1)!);
      expect(out[i * 384]).toBeCloseTo(s.length / n, 6);
    });
    await embedder.embed(["x"], { kind: "query" });
    expect(calls.at(-1)).toEqual(["query: x"]);
    expect(loads).toHaveLength(1); // loaded once
  });

  it("checks the embedding size", async () => {
    const embedder = new TransformersEmbedder({
      loadPipeline: async () => async (texts) => ({ data: new Float32Array(texts.length * 3), dims: [texts.length, 3] }),
    });
    await expect(embedder.embed(["a"])).rejects.toThrow(/384/);
  });

  it("retries loading after a failure", async () => {
    let attempts = 0;
    const embedder = new TransformersEmbedder({
      loadPipeline: async () => {
        attempts++;
        if (attempts === 1) throw new Error("offline");
        return fakeExtractor([]);
      },
    });
    await expect(embedder.embed(["a"])).rejects.toThrow("offline");
    await expect(embedder.embed(["a"])).resolves.toHaveLength(384);
  });
});

describe("model pinning and runtime files", () => {
  it("needs a revision for any model other than the pinned default", () => {
    expect(new TransformersEmbedder().revision).toBe(DEFAULTS.model_js_revision);
    expect(() => new TransformersEmbedder({ model: "someone/other-model" })).toThrow(/revision/);
    expect(new TransformersEmbedder({ model: "someone/other-model", revision: "a".repeat(40) }).revision).toBe("a".repeat(40));
  });

  const freshEnv = (): TransformersEnv => ({
    backends: { onnx: { wasm: { wasmPaths: "https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/" } } },
    cacheDir: null,
    useFSCache: true,
    useBrowserCache: true,
    useCustomCache: false,
    customCache: null,
    localModelPath: "/models/",
    allowLocalModels: false,
    allowRemoteModels: true,
    remoteHost: "https://huggingface.co/",
  });

  it("points ONNX Runtime at the app's own wasm files, in place", () => {
    const env = freshEnv();
    const wasm = env.backends.onnx.wasm;
    configureEnvironment(env, { wasmPaths: "/ort/", allowRemoteModels: false }, true);
    expect(env.backends.onnx.wasm).toBe(wasm);
    expect(wasm!.wasmPaths).toBe("/ort/");
    expect(env.allowRemoteModels).toBe(false);
    expect(env.remoteHost).toBe("https://huggingface.co/");
  });

  it("refuses to run in a browser without local wasm files, so the CDN default is never used", () => {
    expect(() => configureEnvironment(freshEnv(), {}, true)).toThrow(/wasmPaths/);
    const node = freshEnv();
    configureEnvironment(node, { cacheDir: "/tmp/models" }, false);
    expect(node.cacheDir).toBe("/tmp/models");
  });
});
