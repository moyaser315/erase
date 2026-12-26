import { describe, expect, it } from "vitest";
import { memoryPlatform } from "../platform/memory.ts";
import { MODEL_DIR, MODEL_FILES, MODEL_TOTAL_BYTES, downloadModel, modelStatus, type ModelFile } from "./download.ts";

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const BODIES: Record<string, string> = { "a.json": '{"a":1}', "onnx/m.onnx": "x".repeat(5000) };

async function files(): Promise<ModelFile[]> {
  return Promise.all(
    Object.entries(BODIES).map(async ([path, body]) => ({
      path,
      size: body.length,
      hash: { kind: "sha256" as const, hex: await sha256(body) },
    })),
  );
}

function server(calls: string[], corrupt = false): typeof fetch {
  return (async (url: string) => {
    calls.push(url);
    const redirected = new URL(url).pathname.startsWith("/api/");
    const name = redirected ? new URL(url).pathname.slice(5) : url.split("/resolve/")[1]!.split("/").slice(1).join("/");
    if (name === "a.json" && !redirected) {
      // Like Hugging Face: small files redirect to a path on the same host first.
      return new Response("", { status: 307, headers: { location: "/api/a.json" } });
    }
    return new Response(corrupt ? "y".repeat(BODIES[name]!.length) : BODIES[name]!);
  }) as unknown as typeof fetch;
}

describe("model download", () => {
  it("pins the real model files", () => {
    expect(MODEL_FILES.map((f) => f.path)).toContain("onnx/model_quantized.onnx");
    expect(MODEL_TOTAL_BYTES).toBeGreaterThan(130_000_000);
  });

  it("downloads, follows a redirect, verifies, reports progress and marks the model ready", async () => {
    const calls: string[] = [];
    const platform = memoryPlatform({ fetch: server(calls) });
    const progress: number[] = [];
    expect(await modelStatus(platform)).toBe("missing");
    await downloadModel(platform, { files: await files(), baseUrl: "http://localhost:9", onProgress: (p) => progress.push(p.loadedBytes) });
    expect(calls[0]).toContain("/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/a.json");
    expect(await platform.files.readText(`${MODEL_DIR}/a.json`)).toBe(BODIES["a.json"]);
    expect((await platform.files.readBytes(`${MODEL_DIR}/onnx/m.onnx`))!.length).toBe(5000);
    expect(progress.at(-1)).toBe(5000 + BODIES["a.json"]!.length);
    expect(await modelStatus(platform)).toBe("ready");
  });

  it("does not download again when the files are already complete", async () => {
    const calls: string[] = [];
    const platform = memoryPlatform({ fetch: server(calls) });
    const list = await files();
    await downloadModel(platform, { files: list, baseUrl: "http://localhost:9" });
    const first = calls.length;
    await downloadModel(platform, { files: list, baseUrl: "http://localhost:9" });
    expect(calls.length).toBe(first);
  });

  it("refuses a corrupted file and leaves nothing behind", async () => {
    const platform = memoryPlatform({ fetch: server([], true) });
    await expect(downloadModel(platform, { files: await files(), baseUrl: "http://localhost:9" })).rejects.toMatchObject({
      code: "network_failed",
    });
    expect(await modelStatus(platform)).toBe("missing");
    expect(await platform.files.exists(`${MODEL_DIR}/a.json`)).toBe(false);
  });

  it("stops when cancelled", async () => {
    const platform = memoryPlatform({ fetch: server([]) });
    const controller = new AbortController();
    controller.abort();
    await expect(
      downloadModel(platform, { files: await files(), baseUrl: "http://localhost:9", signal: controller.signal }),
    ).rejects.toMatchObject({ code: "network_cancelled" });
  });
});
