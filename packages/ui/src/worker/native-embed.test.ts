import { describe, expect, it } from "vitest";
import { SidecarClient } from "../features/delete/browser/client.ts";
import { memoryPlatform } from "../platform/memory.ts";
import type { Platform, Sidecar, SidecarHandle } from "../platform/types.ts";
import { decodeVectors, nativeEmbedVia } from "./native-embed.ts";

const TEXTS = ["الحمد لله خلصت", "ana mesh fahem", "shipped it", "عملت refactor النهارده"];

function encode(v: number[]): string {
  const bytes = new Uint8Array(v.length * 4);
  const view = new DataView(bytes.buffer);
  v.forEach((x, i) => view.setFloat32(i * 4, x, true));
  return btoa(String.fromCharCode(...bytes));
}

/** A helper that answers `embed` with one row per text (its length, then 1), or as scripted. */
class FakeHelper implements Sidecar {
  sent: Array<Record<string, unknown>> = [];
  mode: "answer" | "error" | "exit" | "silent" = "answer";
  async start(): Promise<SidecarHandle> {
    const events = new Set<(e: unknown) => void>();
    const exits = new Set<(c: number | null) => void>();
    const emit = (e: unknown) => queueMicrotask(() => events.forEach((l) => l(e)));
    return {
      send: async (raw) => {
        const m = raw as Record<string, unknown>;
        this.sent.push(m);
        if (m["type"] === "hello") emit({ type: "ready", protocol: 1, version: "0", sea: true, nonce: "n", sources: ["x"], browsers: { chrome: false, chromium: false } });
        if (m["type"] !== "embed") return;
        const texts = m["texts"] as string[];
        if (this.mode === "answer") emit({ type: "embed-result", ref: m["ref"], dim: 2, count: texts.length, vectors: encode(texts.flatMap((t) => [t.length, 1])) });
        if (this.mode === "error") emit({ type: "error", ref: m["ref"], code: "embed_model_missing", message: "/Users/someone/models" });
        if (this.mode === "exit") queueMicrotask(() => exits.forEach((l) => l(1)));
      },
      onEvent: (l) => (events.add(l), () => events.delete(l)),
      onExit: (l) => (exits.add(l), () => exits.delete(l)),
      stop: async () => {},
    };
  }
}

function desktop(helper: FakeHelper): Platform {
  return Object.assign(memoryPlatform(), {
    sidecar: helper,
    nativeEmbedding: { paths: async () => ({ modelDir: "/data/erase/models", ortDir: "/app/Resources/onnxruntime" }) },
  });
}

describe("native reading through the helper", () => {
  it("is only offered where the helper and the runtime folders exist", () => {
    expect(nativeEmbedVia(memoryPlatform())).toBeUndefined();
    expect(nativeEmbedVia(desktop(new FakeHelper()))).toBeTypeOf("function");
  });

  it("sends the texts with the folders and returns the rows in order", async () => {
    const helper = new FakeHelper();
    const embed = nativeEmbedVia(desktop(helper))!;
    const out = await embed(TEXTS, "passage");
    expect(Array.from(out)).toEqual(TEXTS.flatMap((t) => [t.length, 1]));
    expect(helper.sent.at(-1)).toMatchObject({ type: "embed", kind: "passage", texts: TEXTS, modelDir: "/data/erase/models", ortDir: "/app/Resources/onnxruntime" });
  });

  it("fails with a code only, never the helper's message", async () => {
    const helper = new FakeHelper();
    helper.mode = "error";
    const err = await nativeEmbedVia(desktop(helper))!(TEXTS, "passage").catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "embed_native_failed", message: "embed_model_missing" });
  });

  it("stops waiting as soon as the helper exits", async () => {
    const helper = new FakeHelper();
    helper.mode = "exit";
    await expect(nativeEmbedVia(desktop(helper))!(TEXTS, "passage")).rejects.toMatchObject({ code: "embed_native_failed" });
  });

  it("stops waiting when the run is cancelled", async () => {
    const helper = new FakeHelper();
    helper.mode = "silent";
    const controller = new AbortController();
    const pending = nativeEmbedVia(desktop(helper))!(TEXTS, "passage", controller.signal);
    setTimeout(() => controller.abort(new Error("cancelled")), 5);
    await expect(pending).rejects.toThrow("cancelled");
  });

  it("does not let a reading error fail a deletion step waiting on the same helper", async () => {
    const helper = new FakeHelper();
    const client = await SidecarClient.connect(desktop(helper));
    const waiting = client.waitFor((e) => (e.type === "sign-in-open" ? true : null), 1000);
    helper.mode = "error";
    await client.send({ type: "embed", ref: "embed:99", kind: "passage", texts: ["x"], modelDir: "/m" });
    await new Promise((r) => setTimeout(r, 10));
    const outcome = await Promise.race([waiting.then(() => "resolved", () => "rejected"), new Promise((r) => setTimeout(() => r("still waiting"), 50))]);
    expect(outcome).toBe("still waiting");
  });

  it("decodes little-endian float32", () => {
    expect(Array.from(decodeVectors(encode([1.5, -2, 0.25])))).toEqual([1.5, -2, 0.25]);
  });
});
