import { CoreError, LOCAL_LLM_ORIGINS } from "@erase/core";
import type { Platform } from "../../platform/types.ts";
import { OLLAMA_URL } from "./config.ts";

export interface PullProgress {
  /** Ollama's own words: "pulling manifest", "verifying sha256 digest", "success". */
  status: string;
  completedBytes: number;
  totalBytes: number;
  /** 0 to 1, or null until the sizes are known. */
  fraction: number | null;
}

/** Sums the layers a stream of Ollama pull lines reports. */
export class PullTracker {
  private readonly layers = new Map<string, { total: number; completed: number }>();
  private status = "";
  done = false;

  /** Feed one parsed line; returns the progress, or throws when Ollama reports an error. */
  push(line: unknown): PullProgress {
    if (line === null || typeof line !== "object") return this.snapshot();
    const o = line as Record<string, unknown>;
    if (typeof o["error"] === "string") throw new CoreError("llm_request_failed", "Ollama could not download the model");
    if (typeof o["status"] === "string") this.status = o["status"];
    if (this.status === "success") this.done = true;
    if (typeof o["digest"] === "string" && typeof o["total"] === "number" && o["total"] > 0) {
      const completed = typeof o["completed"] === "number" ? o["completed"] : 0;
      this.layers.set(o["digest"], { total: o["total"], completed: Math.min(completed, o["total"]) });
    }
    return this.snapshot();
  }

  snapshot(): PullProgress {
    let total = 0;
    let completed = 0;
    for (const layer of this.layers.values()) {
      total += layer.total;
      completed += layer.completed;
    }
    const fraction = this.done ? 1 : total > 0 ? completed / total : null;
    return { status: this.status, completedBytes: completed, totalBytes: total, fraction };
  }
}

async function* lines(response: { body?: ReadableStream<Uint8Array> | null | undefined; text(): Promise<string> }): AsyncGenerator<string> {
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
      let at = rest.indexOf("\n");
      while (at >= 0) {
        yield rest.slice(0, at);
        rest = rest.slice(at + 1);
        at = rest.indexOf("\n");
      }
    }
    rest += decoder.decode();
    if (rest.trim() !== "") yield rest;
    return;
  }
  // A transport that cannot stream: all lines arrive at the end (no live bar).
  for (const line of (await response.text()).split("\n")) yield line;
}

/**
 * Asks Ollama to download a model (`POST /api/pull`), reporting progress as it streams. Ollama resumes a
 * half-finished download, so calling this again after a stop or a lost connection continues where it left off.
 */
export async function pullModel(
  platform: Platform,
  model: string,
  options: { onProgress?: (progress: PullProgress) => void; signal?: AbortSignal } = {},
): Promise<void> {
  const fetcher = platform.fetcher(LOCAL_LLM_ORIGINS);
  const response = await fetcher({
    url: `${OLLAMA_URL}/api/pull`,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, stream: true }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (response.status !== 200) throw new CoreError("llm_request_failed", `Ollama answered ${response.status}`);
  const tracker = new PullTracker();
  for await (const raw of lines(response)) {
    if (raw.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const progress = tracker.push(parsed);
    options.onProgress?.(progress);
    if (options.signal?.aborted) throw new CoreError("network_cancelled", "the download was stopped");
  }
  if (!tracker.done) throw new CoreError("network_failed", "the download stopped before it finished");
}
