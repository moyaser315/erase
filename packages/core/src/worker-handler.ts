import type { ArchiveInput, ArchiveLimits } from "./archive.ts";
import type { DistancePrecision } from "./cluster.ts";
import type { Embedder } from "./embed/index.ts";
import type { LoadProgress, ModelEnvironment, TransformersEmbedderOptions } from "./embed/transformers.ts";
import { CoreError, type CoreErrorCode } from "./errors.ts";
import {
  alignBrand,
  analyze,
  categorize,
  rescore,
  type Analysis,
  type Categorization,
  type CategorizeOptions,
  type ProgressEvent,
} from "./pipeline.ts";
import type { BrandAlignment } from "./score.ts";

/**
 * Embedder settings a message may carry. Only these are read from a message: the model, its
 * revision and the host it downloads from stay pinned, and `wasmPaths` must be a path on the app's origin.
 */
export type EmbedderConfig = Pick<TransformersEmbedderOptions, "dtype" | "device" | "batchSize"> & {
  environment?: Pick<
    ModelEnvironment,
    "wasmPaths" | "cacheDir" | "useFSCache" | "useBrowserCache" | "localModelPath" | "allowLocalModels" | "allowRemoteModels"
  >;
};

export type AnalyzeRequestOptions = CategorizeOptions & {
  precision?: DistancePrecision;
  center?: boolean;
  maxClusterBytes?: number;
  limits?: ArchiveLimits;
  embedder?: EmbedderConfig;
};

export type WorkerRequest =
  | { id: number; type: "analyze"; input: ArchiveInput; options?: AnalyzeRequestOptions }
  /** Re-cut the current tree (granularity slider), relabel and rescore. */
  | { id: number; type: "categorize"; options: CategorizeOptions }
  /** Rescore the current categories, e.g. after rejecting some. */
  | { id: number; type: "rescore"; options: Pick<CategorizeOptions, "rejected" | "tau" | "delta"> }
  | { id: number; type: "brand"; description: string }
  | { id: number; type: "cancel"; target: number };

export type WorkerProgress = ProgressEvent | { stage: "model"; progress: LoadProgress };

export type WorkerResponse =
  | { id: number; type: "progress"; event: WorkerProgress }
  | { id: number; type: "result"; result: Analysis | Categorization | BrandAlignment | null }
  | { id: number; type: "error"; message: string; code?: CoreErrorCode };

export interface WorkerHandlerDeps {
  /** Build the embedder for a config; the handler passes model-load progress through. */
  createEmbedder(config: EmbedderConfig, onLoadProgress: (p: LoadProgress) => void): Embedder;
}

/**
 * Message handler for the analysis worker, independent of the worker global so it can be
 * tested in Node. Keeps the last analysis so the slider and rejections don't re-embed.
 */
export function createWorkerHandler(deps: WorkerHandlerDeps) {
  let analysis: Analysis | null = null;
  let embedder: Embedder | null = null;
  let embedderKey = "";
  const running = new Map<number, AbortController>();

  return async function handle(raw: unknown, post: (res: WorkerResponse) => void): Promise<void> {
    let msg: WorkerRequest;
    try {
      msg = parseWorkerRequest(raw);
    } catch (err) {
      const id = isObj(raw) && Number.isSafeInteger(raw.id) ? (raw.id as number) : -1;
      post({ id, type: "error", message: (err as Error).message, code: "worker_message_invalid" });
      return;
    }
    if (msg.type === "cancel") {
      running.get(msg.target)?.abort();
      return;
    }
    const controller = new AbortController();
    running.set(msg.id, controller);
    try {
      switch (msg.type) {
        case "analyze": {
          const { embedder: config = {}, ...options } = msg.options ?? {};
          const key = JSON.stringify(config);
          if (!embedder || key !== embedderKey) {
            await embedder?.dispose?.();
            embedder = deps.createEmbedder(config, (progress) =>
              post({ id: msg.id, type: "progress", event: { stage: "model", progress } }),
            );
            embedderKey = key;
          }
          analysis = await analyze(msg.input, {
            ...options,
            embedder,
            signal: controller.signal,
            onProgress: (event) => post({ id: msg.id, type: "progress", event }),
          });
          post({ id: msg.id, type: "result", result: analysis });
          break;
        }
        case "categorize": {
          if (!analysis) throw new Error("no analysis yet: send 'analyze' first");
          analysis = { ...analysis, categorization: categorize(analysis, msg.options) };
          post({ id: msg.id, type: "result", result: analysis.categorization });
          break;
        }
        case "rescore": {
          if (!analysis) throw new Error("no analysis yet: send 'analyze' first");
          const current = analysis.categorization;
          const categorization = { ...current, ...rescore(analysis, current.categories, msg.options) };
          analysis = { ...analysis, categorization };
          post({ id: msg.id, type: "result", result: categorization });
          break;
        }
        case "brand": {
          if (!analysis || !embedder) throw new Error("no analysis yet: send 'analyze' first");
          post({ id: msg.id, type: "result", result: await alignBrand(analysis, embedder, msg.description) });
          break;
        }
      }
    } catch (err) {
      const code = err instanceof CoreError ? { code: err.code } : {};
      post({ id: msg.id, type: "error", message: err instanceof Error ? err.message : String(err), ...code });
    } finally {
      running.delete(msg.id);
    }
  };
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function bad(what: string): never {
  throw new CoreError("worker_message_invalid", `invalid worker message: ${what}`);
}

const MAX_DESCRIPTION = 2000;
const DTYPES = new Set(["q8", "fp32", "fp16", "q4", "int8", "uint8"]);
const DEVICES = new Set(["wasm", "webgpu", "cpu"]);
// A path on the app's own origin: `/ort/`, `./ort/`; never a URL with a scheme or host.
const LOCAL_PATH_RE = /^(?:\/(?!\/)|\.{1,2}\/)[^\s:\\]*$/;

const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isPositiveInt = (v: unknown): v is number => isInt(v) && v > 0;
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === "boolean";

/** Copy the allow-listed keys of `src` that are present, each checked; anything else is dropped. */
function pick<T extends object>(src: unknown, what: string, checks: Record<string, (v: unknown) => boolean>): T {
  if (src === undefined) return {} as T;
  if (!isObj(src)) bad(what);
  const out: Obj = {};
  for (const [key, check] of Object.entries(checks)) {
    if (!Object.hasOwn(src, key) || src[key] === undefined) continue;
    if (!check(src[key])) bad(`${what}.${key}`);
    out[key] = src[key];
  }
  return out as T;
}

const categorizeChecks = {
  k: isPositiveInt,
  rejected: (v: unknown) => Array.isArray(v) && v.every(isInt),
  tau: isFiniteNumber,
  delta: isFiniteNumber,
  topTerms: isPositiveInt,
};

const environmentChecks = {
  wasmPaths: (v: unknown) => typeof v === "string" && LOCAL_PATH_RE.test(v),
  cacheDir: (v: unknown) => typeof v === "string",
  localModelPath: (v: unknown) => typeof v === "string",
  useFSCache: isBool,
  useBrowserCache: isBool,
  allowLocalModels: isBool,
  allowRemoteModels: isBool,
};

function embedderConfig(v: unknown): EmbedderConfig {
  const config = pick<EmbedderConfig>(v, "embedder", {
    dtype: (x) => typeof x === "string" && DTYPES.has(x),
    device: (x) => typeof x === "string" && DEVICES.has(x),
    batchSize: (x) => isPositiveInt(x) && x <= 1024,
    environment: isObj,
  });
  if (config.environment) config.environment = pick(config.environment, "embedder.environment", environmentChecks);
  return config;
}

function isArchiveInput(v: unknown): v is ArchiveInput {
  return v instanceof Uint8Array || v instanceof ArrayBuffer || v instanceof Map || isObj(v);
}

/** Check a message from the page; throws `CoreError("worker_message_invalid")`. */
export function parseWorkerRequest(raw: unknown): WorkerRequest {
  if (!isObj(raw)) bad("not an object");
  const id = raw.id;
  if (!isInt(id)) bad("id");
  switch (raw.type) {
    case "analyze": {
      if (!isArchiveInput(raw.input)) bad("input");
      const options = pick<AnalyzeRequestOptions>(raw.options, "options", {
        ...categorizeChecks,
        precision: (v) => v === "float32" || v === "float64",
        center: isBool,
        maxClusterBytes: isPositiveInt,
        limits: isObj,
        embedder: isObj,
      });
      if (options.limits) {
        options.limits = pick(options.limits, "options.limits", {
          maxUnpackedBytes: isPositiveInt,
          maxMembers: isPositiveInt,
        });
      }
      if (options.embedder) options.embedder = embedderConfig(options.embedder);
      return { id, type: "analyze", input: raw.input, options };
    }
    case "categorize":
      return { id, type: "categorize", options: pick(raw.options, "options", categorizeChecks) };
    case "rescore": {
      const { rejected, tau, delta } = categorizeChecks;
      return { id, type: "rescore", options: pick(raw.options, "options", { rejected, tau, delta }) };
    }
    case "brand":
      if (typeof raw.description !== "string" || raw.description.length > MAX_DESCRIPTION) bad("description");
      return { id, type: "brand", description: raw.description };
    case "cancel":
      if (!isInt(raw.target)) bad("target");
      return { id, type: "cancel", target: raw.target };
    default:
      bad(`unknown type ${JSON.stringify(String(raw.type)).slice(0, 40)}`);
  }
}
