// Development worker for the AI screens: the analysis worker with the hash embedder AND the host proxy (network and
// label cache through the main thread), like the real core worker. Used by `dev/ai.html` and the screenshots.
import { FakeEmbedder, createHostClient, createWorkerHandler } from "@erase/core";
import { sourceRegistry } from "../../../sources/engine.ts";

interface WorkerScope {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

const scope = globalThis as unknown as WorkerScope;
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
