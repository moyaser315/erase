import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TransformersEmbedder } from "@erase/core/embed/transformers";
import { EmbedError, NativeEmbedding, encodeVectors, runtimeDirCandidates } from "../src/embed.ts";
import { limits } from "../src/limits.ts";
import { MAX_EMBED_TEXTS, ProtocolError, parseCommand, type Event } from "../src/protocol.ts";
import { Sidecar } from "../src/sidecar.ts";

// Arabic, Arabizi, English and mixed posts.
const TEXTS = ["الحمد لله خلصت المشروع النهارده", "ana mesh fahem el code da khales", "shipped the new parser today", "عملت refactor للكود كله والـ tests passed"];
const parse = (o: unknown) => parseCommand(JSON.stringify(o), limits, "nonce");
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as ProtocolError).code;
  }
  return "no error";
};
const embed = (extra: Record<string, unknown> = {}) => ({ type: "embed", ref: "embed:1", kind: "passage", texts: TEXTS, modelDir: "/data/erase/models", ...extra });
const decode = (b64: string): Float32Array => {
  const b = Buffer.from(b64, "base64");
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};

/** An embedder whose vectors are its texts' lengths, so rows can be checked without a model. */
function fakeEmbedder(loads: string[]) {
  return (modelDir: string) => {
    const fake = {
      load: async () => void loads.push(modelDir),
      embed: async (texts: readonly string[]) => Float32Array.from(texts.flatMap((t) => [t.length, 1, 2])),
      dispose: async () => {},
    };
    return fake as unknown as TransformersEmbedder;
  };
}

describe("embed command", () => {
  it("accepts posts in every language with a ref, a kind and an absolute model folder", () => {
    expect(parse(embed())).toEqual(embed());
    expect(parse(embed({ kind: "query", texts: [""] }))).toMatchObject({ kind: "query", texts: [""] });
  });

  it("rejects a missing ref, another kind, too many texts, relative or climbing folders and unknown fields", () => {
    expect(code(() => parse(embed({ ref: undefined })))).toBe("bad_command");
    expect(code(() => parse(embed({ kind: "image" })))).toBe("bad_command");
    expect(code(() => parse(embed({ texts: [] })))).toBe("bad_command");
    expect(code(() => parse(embed({ texts: Array(MAX_EMBED_TEXTS + 1).fill("x") })))).toBe("bad_command");
    expect(code(() => parse(embed({ texts: [42] })))).toBe("bad_command");
    expect(code(() => parse(embed({ modelDir: "models" })))).toBe("bad_command");
    expect(code(() => parse(embed({ modelDir: "/data/../etc" })))).toBe("bad_command");
    // The app never names the folder native code is loaded from.
    expect(code(() => parse(embed({ ortDir: "/tmp/evil" })))).toBe("bad_command");
    expect(code(() => parse(embed({ url: "https://example.com" })))).toBe("bad_command");
  });

  it("answers with the vectors under the same ref, rows in order", async () => {
    const events: Event[] = [];
    const loads: string[] = [];
    const sidecar = new Sidecar({ emit: (e) => events.push(e), embedding: new NativeEmbedding({ bundled: false, create: fakeEmbedder(loads) }) });
    await sidecar.handleLine(JSON.stringify(embed()));
    await sidecar.handleLine(JSON.stringify(embed({ ref: "embed:2", texts: [TEXTS[2]] })));
    const results = events.filter((e) => e.type === "embed-result");
    expect(results.map((r) => r.type === "embed-result" && [r.ref, r.count, r.dim])).toEqual([["embed:1", 4, 3], ["embed:2", 1, 3]]);
    const rows = results[0]!.type === "embed-result" ? decode(results[0]!.vectors) : new Float32Array();
    expect([rows[0], rows[3], rows[6], rows[9]]).toEqual(TEXTS.map((t) => t.length));
    expect(loads).toEqual(["/data/erase/models"]); // loaded once, reused
    await sidecar.shutdown();
  });

  it("reports a failure as an error with the request's ref and a code", async () => {
    const events: Event[] = [];
    const failing = new NativeEmbedding({
      bundled: false,
      create: () => ({ load: async () => { throw new Error("file was not found locally at /Users/someone/models"); }, dispose: async () => {} }) as unknown as TransformersEmbedder,
    });
    const sidecar = new Sidecar({ emit: (e) => events.push(e), embedding: failing });
    await sidecar.handleLine(JSON.stringify(embed()));
    expect(events).toEqual([expect.objectContaining({ type: "error", ref: "embed:1", code: "embed_model_missing" })]);
    expect(JSON.stringify(events)).not.toContain("someone"); // raw errors never travel back
  });

  it("never sends a raw runtime error back", async () => {
    const events: Event[] = [];
    const failing = new NativeEmbedding({
      bundled: false,
      create: () => ({ load: async () => { throw new Error("bad tensor in /Users/someone/x"); }, dispose: async () => {} }) as unknown as TransformersEmbedder,
    });
    await new Sidecar({ emit: (e) => events.push(e), embedding: failing }).handleLine(JSON.stringify(embed()));
    expect(events).toEqual([expect.objectContaining({ code: "embed_failed" })]);
    expect(JSON.stringify(events)).not.toContain("someone");
  });

  it("in the app, reads the model from the app's data folder only and the runtime from the app's own folder", async () => {
    const appModels = "/Users/u/Library/Application Support/app.erase.desktop/models";
    const bundled = new NativeEmbedding({ bundled: true, create: fakeEmbedder([]) });
    await expect(bundled.embed(TEXTS, "passage", "/tmp/models")).rejects.toMatchObject({ code: "embed_model_missing" });
    // No runtime next to the test's node executable.
    await expect(bundled.embed(TEXTS, "passage", appModels)).rejects.toMatchObject({ code: "embed_runtime_missing" });
    expect(new EmbedError("embed_failed", "x").code).toBe("embed_failed");
  });

  it("looks for the runtime where each system's app keeps its resources", () => {
    expect(runtimeDirCandidates("/Applications/erase.app/Contents/MacOS/deleter-browser", "darwin")).toEqual(["/Applications/erase.app/Contents/Resources/onnxruntime"]);
    expect(runtimeDirCandidates("/usr/bin/deleter-browser", "linux")).toEqual(["/usr/lib/erase/onnxruntime", "/usr/bin/onnxruntime"]);
  });

  it("lets the model go after it has been idle", async () => {
    let fire: (() => void) | null = null;
    const loads: string[] = [];
    const n = new NativeEmbedding({ bundled: false, create: fakeEmbedder(loads), setTimer: (fn) => (fire = fn), clearTimer: () => (fire = null) });
    await n.embed(TEXTS, "passage", "/m");
    expect(fire).not.toBeNull();
    fire!();
    await n.embed(TEXTS, "passage", "/m");
    expect(loads).toEqual(["/m", "/m"]);
  });

  it("encodes vectors as little-endian float32", () => {
    expect(decode(encodeVectors(Float32Array.from([1.5, -2, 0.25])))).toEqual(Float32Array.from([1.5, -2, 0.25]));
  });
});

// The real native runtime on the model already in the local transformers.js cache (no download): skipped without it.
const req = createRequire(import.meta.url);
const cached = join(dirname(dirname(req.resolve("@huggingface/transformers"))), ".cache/Xenova/multilingual-e5-small/761b726dd34fb83930e26aab4e9ac3899aa1fa78");
const haveModel = existsSync(join(cached, "onnx/model_quantized.onnx"));

describe.skipIf(!haveModel)("native runtime", () => {
  const dir = mkdtempSync(join(tmpdir(), "erase-native-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("gives the same vectors as the core's reader for Arabic, Arabizi, English and mixed posts", async () => {
    mkdirSync(join(dir, "models/Xenova"), { recursive: true });
    symlinkSync(cached, join(dir, "models/Xenova/multilingual-e5-small"));
    const native = new NativeEmbedding({ bundled: false });
    const got = await native.embed(TEXTS, "passage", join(dir, "models"));
    const want = await new TransformersEmbedder({ dtype: "q8", device: "cpu", environment: { localModelPath: `${join(dir, "models")}/`, allowRemoteModels: false, useFSCache: false } }).embed(TEXTS);
    expect(got.length).toBe(TEXTS.length * 384);
    expect(Array.from(got)).toEqual(Array.from(want));
    await native.unload();
  });
});
