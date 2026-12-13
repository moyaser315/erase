// Web Worker entry: `new Worker(new URL("@erase/core/worker", import.meta.url), { type: "module" })`.
// Messages follow `WorkerRequest` / `WorkerResponse` in worker-handler.ts.
import { TransformersEmbedder } from "./embed/transformers.ts";
import { createWorkerHandler } from "./worker-handler.ts";

interface WorkerScope {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

const scope = globalThis as unknown as WorkerScope;

const handle = createWorkerHandler({
  createEmbedder: (config, onLoadProgress) => new TransformersEmbedder({ ...config, onLoadProgress }),
});

scope.onmessage = (event) => {
  void handle(event.data, (response) => scope.postMessage(response));
};
