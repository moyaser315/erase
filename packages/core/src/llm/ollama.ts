// Ollama's own endpoints on this computer: the installed models and a model download. Like every LLM call these
// live here, and only reach the local Ollama address through a fetcher limited to local origins.
import type { FetchResponse, Fetcher } from "../net.ts";

/** Where Ollama listens by default. */
export const OLLAMA_LOCAL_URL = "http://localhost:11434";

/** The names of the models installed in Ollama (`GET /api/tags`). One quick request, no retries. */
export async function listOllamaModels(fetcher: Fetcher, signal?: AbortSignal, baseUrl = OLLAMA_LOCAL_URL): Promise<{ status: number; names: string[] }> {
  const response = await fetcher({ url: `${baseUrl}/api/tags`, method: "GET", timeoutMs: 3000, ...(signal ? { signal } : {}) });
  if (response.status !== 200) return { status: response.status, names: [] };
  const body = JSON.parse(await response.text()) as { models?: Array<{ name?: unknown }> };
  return { status: 200, names: (body.models ?? []).flatMap((m) => (typeof m.name === "string" ? [m.name] : [])) };
}

/** Starts a model download (`POST /api/pull`, streamed progress lines). Ollama resumes a half-finished one. */
export function startOllamaPull(fetcher: Fetcher, model: string, signal?: AbortSignal, baseUrl = OLLAMA_LOCAL_URL): Promise<FetchResponse> {
  return fetcher({
    url: `${baseUrl}/api/pull`,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, stream: true }),
    ...(signal ? { signal } : {}),
  });
}
