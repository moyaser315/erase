import { describe, expect, it } from "vitest";
import type { FetchRequest, Fetcher } from "../../../src/net.ts";
import { OLLAMA_LOCAL_URL, listOllamaModels, startOllamaPull } from "../../../src/llm/ollama.ts";

function fake(status: number, body: string, seen: FetchRequest[]): Fetcher {
  return async (request) => {
    seen.push(request);
    return { status, headers: {}, text: async () => body };
  };
}

describe("local Ollama", () => {
  it("lists installed models from the local address only", async () => {
    const seen: FetchRequest[] = [];
    const out = await listOllamaModels(fake(200, JSON.stringify({ models: [{ name: "qwen3:8b" }, { name: 3 }, {}] }), seen));
    expect(out).toEqual({ status: 200, names: ["qwen3:8b"] });
    expect(seen).toEqual([expect.objectContaining({ url: `${OLLAMA_LOCAL_URL}/api/tags`, method: "GET" })]);
  });

  it("reports a non-200 answer without reading it", async () => {
    expect(await listOllamaModels(fake(404, "not json", []))).toEqual({ status: 404, names: [] });
  });

  it("starts a streamed pull for exactly the model asked for", async () => {
    const seen: FetchRequest[] = [];
    await startOllamaPull(fake(200, "", seen), "qwen3:14b");
    expect(seen[0]).toMatchObject({ url: `${OLLAMA_LOCAL_URL}/api/pull`, method: "POST", body: JSON.stringify({ model: "qwen3:14b", stream: true }) });
  });
});
