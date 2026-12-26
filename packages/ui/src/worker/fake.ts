import { FakeEmbedder, createWorkerHandler } from "@erase/core";
import { sourceRegistry } from "../sources/engine.ts";
import type { WorkerLike } from "./bridge.ts";

/**
 * A `WorkerLike` that runs the core's message handler on the current thread with the hash-based
 * `FakeEmbedder`: no model, no wasm. For unit tests and development; the topics are structurally
 * right but not meaningful.
 */
export function createInProcessWorker(): WorkerLike {
  const handle = createWorkerHandler({ sources: sourceRegistry, createEmbedder: () => new FakeEmbedder() });
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      // Cloning like a real worker would, so code can't rely on shared references.
      const copy = structuredClone(message);
      setTimeout(() => {
        void handle(copy, (response) => {
          const reply = structuredClone(response);
          setTimeout(() => worker.onmessage?.({ data: reply }), 0);
        });
      }, 0);
    },
    terminate() {},
  };
  return worker;
}
