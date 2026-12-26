// Development worker: the core's analysis protocol with the hash-based embedder (no model needed).
import { FakeEmbedder, createHostClient, createWorkerHandler } from "@erase/core";
import { sourceRegistry } from "../sources/engine.ts";

interface WorkerScope {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

const scope = globalThis as unknown as WorkerScope;
// Network and the label cache come from the main thread (features/ai/host.ts), as in the real worker.
const host = createHostClient((message) => scope.postMessage(message));
const handle = createWorkerHandler({
  sources: sourceRegistry,
  createEmbedder: () => new FakeEmbedder(),
  fetcher: host.fetcher,
  labelCache: host.labelCache,
});
scope.onmessage = (event) => {
  if (host.receive(event.data)) return;
  void handle(event.data, (response) => scope.postMessage(response));
};
