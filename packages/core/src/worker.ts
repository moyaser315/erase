// Web Worker entry. A worker script calls `startAnalysisWorker(sources)` with the sources it can read:
//   import { startAnalysisWorker } from "@erase/core/worker";
//   import { SourceRegistry } from "@erase/core";
//   import { xSource } from "@erase/source-x";
//   startAnalysisWorker(new SourceRegistry([xSource]));
// Messages follow `WorkerRequest` / `WorkerResponse` in worker-handler.ts. Network and the caches come from
// the main thread: call `serveWorkerHost(worker, { fetcher, labelCache, embeddingCache })` (worker-host.ts) after creating it.
import { TransformersEmbedder } from "./embed/transformers.ts";
import type { SourceRegistry } from "./sources/registry.ts";
import { createHostClient } from "./worker-host.ts";
import { createWorkerHandler } from "./worker-handler.ts";

interface WorkerScope {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

export function startAnalysisWorker(sources: SourceRegistry): void {
  const scope = globalThis as unknown as WorkerScope;
  const host = createHostClient((message) => scope.postMessage(message));
  const handle = createWorkerHandler({
    sources,
    createEmbedder: (config, onLoadProgress) => new TransformersEmbedder({ ...config, onLoadProgress }),
    fetcher: host.fetcher,
    labelCache: host.labelCache,
    embeddingCache: host.embeddingCache,
    nativeEmbed: host.nativeEmbed,
  });
  scope.onmessage = (event) => {
    if (host.receive(event.data)) return;
    void handle(event.data, (response) => scope.postMessage(response));
  };
}
