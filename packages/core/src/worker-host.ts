// The worker's door to the outside: it has no Tauri IPC and must not call `fetch` itself, so network requests
// and the label cache travel as messages to the main thread, which owns the platform `Fetcher` (Tauri's HTTP
// plugin) and the label store. Worker side: `createHostClient`. Main side: `serveWorkerHost` / `serveWorkerHttp`.
//
// Messages (all carry `reqId`; none collide with `WorkerRequest` / `WorkerResponse`):
//   worker → main  http { url, method, headers?, body?, timeoutMs? }   httpAbort   cacheGet { keys }   cacheSet { entries }
//                  embGet { keys }   embSet { entries }   nativeEmbed { texts, kind }
//   main → worker  httpResult { status, headers, body }   httpError { code, message }   cacheResult { entries }   cacheAck
//                  embResult { entries }   embAck   nativeEmbedResult { vectors }   nativeEmbedError { code }
// `nativeEmbed` is cancelled like a request (`httpAbort` with its reqId).
// The response body is read to the end on the main thread and sent as text (no streaming across the boundary).
// Cache calls are best effort: a host that doesn't answer in time counts as a cache miss.

import { CoreError, type CoreErrorCode } from "./errors.ts";
import {
  CLOUD_LLM_ORIGINS,
  guardFetcher,
  LOCAL_LLM_ORIGINS,
  originOf,
  type FetchRequest,
  type FetchResponse,
  type Fetcher,
  type HttpMethod,
  type Origin,
} from "./net.ts";
import { EMBEDDING_KEY_PATTERN, type EmbeddingCache } from "./embed/cache.ts";
import type { EmbedKind } from "./embed/index.ts";
import type { NativeEmbed } from "./embed/native.ts";
import type { LabelCache } from "./llm/cache.ts";
import type { PostLabel } from "./llm/types.ts";

export type HostRequest =
  | { type: "http"; reqId: number; url: string; method: HttpMethod; headers?: Record<string, string>; body?: string; timeoutMs?: number }
  | { type: "httpAbort"; reqId: number }
  | { type: "cacheGet"; reqId: number; keys: string[] }
  | { type: "cacheSet"; reqId: number; entries: Array<[string, PostLabel]> }
  | { type: "embGet"; reqId: number; keys: string[] }
  | { type: "embSet"; reqId: number; entries: Array<[string, Float32Array]> }
  | { type: "nativeEmbed"; reqId: number; texts: string[]; kind: EmbedKind };

export type HostReply =
  | { type: "httpResult"; reqId: number; status: number; headers: Record<string, string>; body: string }
  | { type: "httpError"; reqId: number; code: CoreErrorCode; message: string }
  | { type: "cacheResult"; reqId: number; entries: Array<[string, PostLabel]> }
  | { type: "cacheAck"; reqId: number }
  | { type: "embResult"; reqId: number; entries: Array<[string, Float32Array]> }
  | { type: "embAck"; reqId: number }
  | { type: "nativeEmbedResult"; reqId: number; vectors: Float32Array }
  | { type: "nativeEmbedError"; reqId: number; code: string };

const HOST_REPLY_TYPES = new Set(["httpResult", "httpError", "cacheResult", "cacheAck", "embResult", "embAck", "nativeEmbedResult", "nativeEmbedError"]);
const HOST_REQUEST_TYPES = new Set(["http", "httpAbort", "cacheGet", "cacheSet", "embGet", "embSet", "nativeEmbed"]);
const CACHE_TIMEOUT_MS = 15_000;
/** The first embedding lookup reads the whole file (tens of MB for a large archive). */
const EMB_TIMEOUT_MS = 60_000;
const CACHE_CHUNK = 2000;
const EMB_GET_CHUNK = 5000;
const EMB_SET_CHUNK = 1000;
const MAX_DIM = 4096;
const MAX_NATIVE_TEXTS = 512;
const MAX_NATIVE_CHARS = 4_000_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

export interface HostClient {
  /** Fetcher whose requests are served by the main thread. Wrap it in `guardFetcher`. */
  fetcher: Fetcher;
  /** Label cache served by the main thread; every failure is a miss. */
  labelCache: LabelCache;
  /** Embedding cache served by the main thread; every failure is a miss. */
  embeddingCache: EmbeddingCache;
  /** The helper's native model runtime, through the main thread. Rejects when the host has none or it fails. */
  nativeEmbed: NativeEmbed;
  /** Feed every incoming worker message; true when it was a host reply (and so is not a request). */
  receive(message: unknown): boolean;
}

/** Worker side of the proxy. `post` sends a message to the main thread. */
export function createHostClient(post: (message: HostRequest) => void): HostClient {
  let nextId = 1;
  const pending = new Map<number, (reply: HostReply) => void>();

  const call = (build: (reqId: number) => HostRequest, signal?: AbortSignal): Promise<HostReply> =>
    new Promise((resolve, reject) => {
      if (signal?.aborted === true) return reject(new Error("Request cancelled"));
      const reqId = nextId++;
      const abort = (): void => {
        if (!pending.delete(reqId)) return;
        post({ type: "httpAbort", reqId });
        reject(new Error("Request cancelled"));
      };
      pending.set(reqId, (reply) => {
        signal?.removeEventListener("abort", abort);
        resolve(reply);
      });
      signal?.addEventListener("abort", abort, { once: true });
      post(build(reqId));
    });

  const fetcher: Fetcher = async (request: FetchRequest): Promise<FetchResponse> => {
    const reply = await call(
      (reqId) => ({
        type: "http",
        reqId,
        url: request.url,
        method: request.method,
        ...(request.headers === undefined ? {} : { headers: request.headers }),
        ...(request.body === undefined ? {} : { body: request.body }),
        ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
      }),
      request.signal,
    );
    if (reply.type === "httpError") throw new CoreError(reply.code, reply.message);
    if (reply.type !== "httpResult") throw new CoreError("network_failed", "unexpected host reply");
    return { status: reply.status, headers: reply.headers, text: async () => reply.body };
  };

  const withTimeout = async (build: (reqId: number) => HostRequest, ms = CACHE_TIMEOUT_MS): Promise<HostReply | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await call(build, controller.signal);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const labelCache: LabelCache = {
    get: () => undefined,
    async getMany(keys) {
      const found = new Map<string, PostLabel>();
      for (let i = 0; i < keys.length; i += CACHE_CHUNK) {
        const slice = keys.slice(i, i + CACHE_CHUNK);
        const reply = await withTimeout((reqId) => ({ type: "cacheGet", reqId, keys: slice }));
        if (reply?.type === "cacheResult") for (const [k, v] of reply.entries) found.set(k, v);
      }
      return found;
    },
    async setMany(entries) {
      const all = [...entries];
      for (let i = 0; i < all.length; i += CACHE_CHUNK) {
        await withTimeout((reqId) => ({ type: "cacheSet", reqId, entries: all.slice(i, i + CACHE_CHUNK) }));
      }
    },
  };

  const embeddingCache: EmbeddingCache = {
    async getMany(keys) {
      const found = new Map<string, Float32Array>();
      for (let i = 0; i < keys.length; i += EMB_GET_CHUNK) {
        const slice = keys.slice(i, i + EMB_GET_CHUNK);
        const reply = await withTimeout((reqId) => ({ type: "embGet", reqId, keys: slice }), EMB_TIMEOUT_MS);
        if (reply?.type === "embResult") for (const [k, v] of reply.entries) found.set(k, v);
      }
      return found;
    },
    async setMany(entries) {
      const all = [...entries];
      for (let i = 0; i < all.length; i += EMB_SET_CHUNK) {
        await withTimeout((reqId) => ({ type: "embSet", reqId, entries: all.slice(i, i + EMB_SET_CHUNK) }), EMB_TIMEOUT_MS);
      }
    },
  };

  const nativeEmbed: NativeEmbed = async (texts, kind, signal) => {
    const reply = await call((reqId) => ({ type: "nativeEmbed", reqId, texts, kind }), signal);
    if (reply.type === "nativeEmbedResult") return reply.vectors;
    throw new CoreError("embed_native_failed", reply.type === "nativeEmbedError" ? reply.code : "unexpected host reply");
  };

  return {
    fetcher,
    labelCache,
    embeddingCache,
    nativeEmbed,
    receive(message) {
      if (!isObj(message) || typeof message["type"] !== "string" || !HOST_REPLY_TYPES.has(message["type"])) return false;
      const reqId = message["reqId"];
      if (typeof reqId === "number") {
        const resolve = pending.get(reqId);
        if (resolve !== undefined) {
          pending.delete(reqId);
          resolve(message as unknown as HostReply);
        }
      }
      return true;
    },
  };
}

/** What `serveWorkerHost` needs from a Web Worker (or any port with the same three methods). */
export interface WorkerPort {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
}

export interface ServeOptions {
  /** The platform fetcher (Tauri's HTTP plugin). Required to serve `http` messages. */
  fetcher?: Fetcher;
  /** The label store. Required to serve cache messages. */
  labelCache?: LabelCache;
  /** The embedding store. Required to serve `embGet` / `embSet`. */
  embeddingCache?: EmbeddingCache;
  /** The native model runtime (the desktop helper). Without it `nativeEmbed` fails and the worker reads in-page. */
  nativeEmbed?: NativeEmbed;
  /**
   * Origins `http` messages may reach (or a function returning them, called per request, so a freshly chosen
   * custom base URL can be added). Default: the local and cloud LLM hosts of `net.ts`.
   */
  allowedOrigins?: Iterable<Origin> | (() => Iterable<Origin>);
}

const METHODS = new Set<string>(["GET", "POST", "DELETE"]);
const MAX_BODY_CHARS = 8_000_000;
const NETWORK_CODES = new Set<CoreErrorCode>([
  "network_cancelled",
  "network_failed",
  "network_host_not_allowed",
  "network_redirect",
  "network_timeout",
]);

function validHttp(m: Obj): boolean {
  if (typeof m["url"] !== "string" || m["url"].length > 4096) return false;
  if (typeof m["method"] !== "string" || !METHODS.has(m["method"])) return false;
  if (m["body"] !== undefined && (typeof m["body"] !== "string" || m["body"].length > MAX_BODY_CHARS)) return false;
  if (m["timeoutMs"] !== undefined && (typeof m["timeoutMs"] !== "number" || !(m["timeoutMs"] > 0))) return false;
  const headers = m["headers"];
  if (headers !== undefined) {
    if (!isObj(headers)) return false;
    for (const [k, v] of Object.entries(headers)) {
      if (typeof v !== "string" || /[\r\n\0]/.test(k + v)) return false;
    }
  }
  return true;
}

/**
 * Main-thread side: answers the worker's `http` and cache messages. Returns a function that stops serving
 * (and aborts requests still in flight). Messages that are not host requests are ignored, so the UI bridge
 * can listen on the same worker for `WorkerResponse`s.
 */
export function serveWorkerHost(worker: WorkerPort, options: ServeOptions): () => void {
  const inflight = new Map<number, AbortController>();
  const allowed = (): Iterable<Origin> => {
    const a = options.allowedOrigins;
    return a === undefined ? [...LOCAL_LLM_ORIGINS, ...CLOUD_LLM_ORIGINS] : typeof a === "function" ? a() : a;
  };
  const reply = (r: HostReply): void => worker.postMessage(r);
  const fail = (reqId: number, code: CoreErrorCode, message: string): void =>
    reply({ type: "httpError", reqId, code, message });

  async function http(reqId: number, m: HostRequest & { type: "http" }): Promise<void> {
    if (options.fetcher === undefined) return fail(reqId, "network_failed", "this host serves no network");
    const controller = new AbortController();
    inflight.set(reqId, controller);
    try {
      originOf(m.url);
      const guarded = guardFetcher(options.fetcher, allowed());
      const response = await guarded({
        url: m.url,
        method: m.method,
        ...(m.headers === undefined ? {} : { headers: m.headers }),
        ...(m.body === undefined ? {} : { body: m.body }),
        ...(m.timeoutMs === undefined ? {} : { timeoutMs: m.timeoutMs }),
        signal: controller.signal,
      });
      const body = await response.text();
      reply({ type: "httpResult", reqId, status: response.status, headers: response.headers, body });
    } catch (error) {
      // Only network_* codes and their own texts cross back: a platform error may quote a URL or a header.
      if (error instanceof CoreError && NETWORK_CODES.has(error.code)) fail(reqId, error.code, error.message);
      else fail(reqId, "network_failed", "request failed");
    } finally {
      inflight.delete(reqId);
    }
  }

  async function cache(reqId: number, m: Obj): Promise<void> {
    const store = options.labelCache;
    const isGet = m["type"] === "cacheGet";
    try {
      if (isGet) {
        const keys = m["keys"];
        if (store === undefined || !Array.isArray(keys) || keys.length > 10_000 || !keys.every((k) => typeof k === "string")) {
          return reply({ type: "cacheResult", reqId, entries: [] });
        }
        const found = new Map<string, PostLabel>();
        if (store.getMany !== undefined) {
          for (const [k, v] of await store.getMany(keys as string[])) found.set(k, v);
        } else {
          for (const k of keys as string[]) {
            const label = await store.get(k);
            if (label !== undefined) found.set(k, label);
          }
        }
        reply({ type: "cacheResult", reqId, entries: [...found] });
      } else {
        const entries = m["entries"];
        if (store !== undefined && Array.isArray(entries) && entries.length <= 10_000) {
          await store.setMany(new Map(entries as Array<[string, PostLabel]>));
        }
        reply({ type: "cacheAck", reqId });
      }
    } catch {
      reply(isGet ? { type: "cacheResult", reqId, entries: [] } : { type: "cacheAck", reqId });
    }
  }

  async function embeddings(reqId: number, m: Obj): Promise<void> {
    const store = options.embeddingCache;
    const isGet = m["type"] === "embGet";
    try {
      if (isGet) {
        const keys = m["keys"];
        const valid = Array.isArray(keys) && keys.length <= 10_000 && keys.every((k) => typeof k === "string" && EMBEDDING_KEY_PATTERN.test(k));
        if (store === undefined || !valid) return reply({ type: "embResult", reqId, entries: [] });
        reply({ type: "embResult", reqId, entries: [...(await store.getMany(keys as string[]))] });
      } else {
        const entries = m["entries"];
        const valid =
          Array.isArray(entries) &&
          entries.length <= 10_000 &&
          entries.every(
            (e) =>
              Array.isArray(e) &&
              e.length === 2 &&
              typeof e[0] === "string" &&
              EMBEDDING_KEY_PATTERN.test(e[0]) &&
              e[1] instanceof Float32Array &&
              e[1].length > 0 &&
              e[1].length <= MAX_DIM,
          );
        if (store !== undefined && valid) await store.setMany(new Map(entries as Array<[string, Float32Array]>));
        reply({ type: "embAck", reqId });
      }
    } catch {
      reply(isGet ? { type: "embResult", reqId, entries: [] } : { type: "embAck", reqId });
    }
  }

  async function native(reqId: number, m: Obj): Promise<void> {
    const run = options.nativeEmbed;
    const texts = m["texts"];
    const kind = m["kind"];
    const valid =
      Array.isArray(texts) &&
      texts.length > 0 &&
      texts.length <= MAX_NATIVE_TEXTS &&
      texts.every((t) => typeof t === "string") &&
      (texts as string[]).reduce((n, t) => n + t.length, 0) <= MAX_NATIVE_CHARS &&
      (kind === "passage" || kind === "query");
    if (run === undefined) return reply({ type: "nativeEmbedError", reqId, code: "embed_native_unavailable" });
    if (!valid) return reply({ type: "nativeEmbedError", reqId, code: "embed_native_invalid" });
    const controller = new AbortController();
    inflight.set(reqId, controller);
    try {
      const vectors = await run(texts as string[], kind, controller.signal);
      reply({ type: "nativeEmbedResult", reqId, vectors });
    } catch (error) {
      // Only a code crosses back: a helper message may quote a path.
      const code = error instanceof CoreError ? error.code : "embed_native_failed";
      reply({ type: "nativeEmbedError", reqId, code });
    } finally {
      inflight.delete(reqId);
    }
  }

  const listener = (event: { data: unknown }): void => {
    const m = event.data;
    if (!isObj(m) || typeof m["type"] !== "string" || !HOST_REQUEST_TYPES.has(m["type"])) return;
    const reqId = m["reqId"];
    if (typeof reqId !== "number") return;
    switch (m["type"]) {
      case "http":
        if (validHttp(m)) void http(reqId, m as unknown as HostRequest & { type: "http" });
        else fail(reqId, "network_failed", "invalid request");
        break;
      case "httpAbort":
        inflight.get(reqId)?.abort();
        break;
      case "embGet":
      case "embSet":
        void embeddings(reqId, m);
        break;
      case "nativeEmbed":
        void native(reqId, m);
        break;
      default:
        void cache(reqId, m);
    }
  };
  worker.addEventListener("message", listener);
  return () => {
    worker.removeEventListener("message", listener);
    for (const c of inflight.values()) c.abort();
  };
}

/** `serveWorkerHost` for the network only: `serveWorkerHttp(worker, fetcher)`. */
export function serveWorkerHttp(
  worker: WorkerPort,
  fetcher: Fetcher,
  options: Omit<ServeOptions, "fetcher" | "labelCache" | "embeddingCache" | "nativeEmbed"> = {},
): () => void {
  return serveWorkerHost(worker, { ...options, fetcher });
}
