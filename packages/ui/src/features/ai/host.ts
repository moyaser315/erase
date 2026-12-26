import {
  CLOUD_LLM_ORIGINS,
  LOCAL_LLM_ORIGINS,
  serveWorkerHost,
  type EmbeddingCache,
  type LabelCache,
  type NativeEmbed,
  type Origin,
  type WorkerPort,
  type PostLabel,
} from "@erase/core";
import { accountFile } from "../../platform/paths.ts";
import type { Platform } from "../../platform/types.ts";
import type { Services } from "../../state/services.tsx";
import type { WorkerLike } from "../../worker/bridge.ts";
import { accountEmbeddingCache } from "../../worker/embedding-cache.ts";
import { nativeEmbedVia } from "../../worker/native-embed.ts";
import { FileLabelCache } from "./label-cache.ts";

/** Set on a worker once something serves its network and label cache, so it happens only once. */
export const HOST_MARK = Symbol.for("erase.llmHost");

type Listener = (event: { data: unknown }) => void;

/** A `WorkerPort` over a `WorkerLike` whose `onmessage` the bridge already owns: the bridge keeps working. */
function portFor(worker: WorkerLike): WorkerPort {
  const listeners = new Set<Listener>();
  const previous = worker.onmessage;
  worker.onmessage = (event) => {
    for (const listener of [...listeners]) listener(event);
    previous?.(event);
  };
  return {
    postMessage: (message: unknown) => worker.postMessage(message),
    addEventListener: (_type: "message", listener: Listener) => void listeners.add(listener),
    removeEventListener: (_type: "message", listener: Listener) => void listeners.delete(listener),
  } as unknown as WorkerPort;
}

export interface LlmHostOptions {
  /** The platform's guarded fetcher is made per request with the origins allowed at that moment. */
  platform: Pick<Platform, "fetcher">;
  labelCache: LabelCache;
  /** Post vectors of the open account, so reopening it doesn't embed every post again. */
  embeddingCache?: EmbeddingCache;
  /** The desktop helper's native model runtime, so posts are read many times faster than in-page. */
  nativeEmbed?: NativeEmbed;
  /** Extra origins right now (the user's custom base URL). */
  extraOrigins?: () => Iterable<Origin>;
}

/** Serves the worker's http, label-cache and embedding-cache requests from the main thread. Returns stop(). */
export function attachLlmHost(worker: WorkerLike, options: LlmHostOptions): () => void {
  const marked = worker as unknown as Record<symbol, unknown>;
  if (marked[HOST_MARK] === true) return () => {};
  marked[HOST_MARK] = true;
  const origins = (): Origin[] => [...LOCAL_LLM_ORIGINS, ...CLOUD_LLM_ORIGINS, ...(options.extraOrigins?.() ?? [])];
  const stop = serveWorkerHost(portFor(worker), {
    fetcher: (request) => options.platform.fetcher(origins())(request),
    labelCache: options.labelCache,
    ...(options.embeddingCache === undefined ? {} : { embeddingCache: options.embeddingCache }),
    ...(options.nativeEmbed === undefined ? {} : { nativeEmbed: options.nativeEmbed }),
    allowedOrigins: origins,
  });
  return () => {
    stop();
    marked[HOST_MARK] = false;
  };
}

/** The label cache of whichever account is open now (a file under that account's folder). */
export function accountLabelCache(services: Services): LabelCache {
  const caches = new Map<string, FileLabelCache>();
  const current = (): FileLabelCache | null => {
    const account = services.app.getState().account;
    if (account === null) return null;
    let cache = caches.get(account.key);
    if (cache === undefined) {
      cache = new FileLabelCache(services.platform.files, labelCachePath(account.key));
      caches.set(account.key, cache);
    }
    return cache;
  };
  return {
    get: (key) => current()?.get(key),
    getMany: async (keys) => (await current()?.getMany(keys)) ?? new Map<string, PostLabel>(),
    setMany: async (entries) => {
      await current()?.setMany(entries);
    },
  };
}

export function labelCachePath(key: string): string {
  return accountFile(key, "cache/llm-labels.jsonl");
}

function customOrigin(services: Services): Origin[] {
  const url = services.app.getState().project?.llm_base_url ?? "";
  try {
    return url === "" ? [] : [new URL(url).origin];
  } catch {
    return [];
  }
}

/**
 * Makes sure the core worker can reach the AI provider and the label and embedding caches: registers the host
 * once per bridge, and the bridge attaches it to the current worker and to any worker it starts later.
 */
export function ensureLlmHost(services: Services): void {
  const bridge = services.coreWorker().bridge;
  const marked = bridge as unknown as Record<symbol, unknown>;
  if (marked[HOST_MARK] === true) return;
  marked[HOST_MARK] = true;
  const labelCache = accountLabelCache(services);
  const embeddingCache = accountEmbeddingCache(services.platform.files, () => services.app.getState().account?.key ?? null);
  const nativeEmbed = nativeEmbedVia(services.platform);
  bridge.onCreate((worker) =>
    attachLlmHost(worker, {
      platform: services.platform,
      labelCache,
      embeddingCache,
      ...(nativeEmbed === undefined ? {} : { nativeEmbed }),
      extraOrigins: () => customOrigin(services),
    }),
  );
}
