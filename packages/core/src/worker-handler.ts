import type { SourceRegistry } from "./sources/registry.ts";
import type { ArchiveInput, ArchiveLimits, SourceId } from "./sources/types.ts";
import type { DistancePrecision } from "./cluster.ts";
import type { Embedder } from "./embed/index.ts";
import { cachedEmbedder, type EmbeddingCache } from "./embed/cache.ts";
import { fallbackEmbedder, NativeEmbedder, type NativeEmbed } from "./embed/native.ts";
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
import { guardFetcher, type Fetcher } from "./net.ts";
import {
  buildConnection,
  buildTaxonomy,
  checkConnection,
  classifyPosts,
  compileTopicRules,
  connectionOrigin,
  createLlmClient,
  discoverGroups,
  estimateClassification,
  estimateNaming,
  findPreset,
  MemoryLabelCache,
  nameGroups,
  resolveLlmSettings,
  type DiscoveryGroup,
  type LabelCache,
  type LlmClient,
  type LlmConnection,
  type LlmProgress,
  type LlmSettings,
  type NamedGroup,
  type Taxonomy,
} from "./llm/index.ts";
import {
  bad,
  isBool,
  isFiniteNumber,
  isInt,
  isObj,
  isPositiveInt,
  LayeredLabelCache,
  overrideSettings,
  parseLlmRequest,
  pick,
  scrub,
  sumEstimates,
  type BuildTopicsResult,
  type DiscoverResult,
  type EstimateResult,
  type LlmJobConfig,
  type LlmWorkerRequest,
  type LlmWorkerResult,
} from "./worker-llm.ts";

/**
 * Embedder settings a message may carry. Only these are read from a message: the model, its
 * revision and the host it downloads from stay pinned, and `wasmPaths` must be a path on the app's origin.
 */
export type EmbedderConfig = Pick<TransformersEmbedderOptions, "dtype" | "device" | "batchSize"> & {
  /**
   * `native`: read through the host's native runtime (the desktop helper), and in-page only if that fails.
   * Default `wasm`: in-page only.
   */
  engine?: "wasm" | "native";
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
  /** Which source reads the input; detected from the file names when absent. */
  sourceId?: SourceId;
  embedder?: EmbedderConfig;
};

export type WorkerRequest =
  | { id: number; type: "analyze"; input: ArchiveInput; options?: AnalyzeRequestOptions }
  /** Re-cut the current tree (granularity slider), relabel and rescore. */
  | { id: number; type: "categorize"; options: CategorizeOptions }
  /** Rescore the current categories, e.g. after rejecting some. */
  | { id: number; type: "rescore"; options: Pick<CategorizeOptions, "rejected" | "tau" | "delta"> }
  | { id: number; type: "brand"; description: string }
  | { id: number; type: "cancel"; target: number }
  | LlmWorkerRequest;

export type WorkerProgress = ProgressEvent | { stage: "model"; progress: LoadProgress } | LlmProgress;

export type WorkerResponse =
  | { id: number; type: "progress"; event: WorkerProgress }
  | { id: number; type: "result"; result: Analysis | Categorization | BrandAlignment | LlmWorkerResult | null }
  | { id: number; type: "error"; message: string; code?: CoreErrorCode };

export interface WorkerHandlerDeps {
  /** The sources this worker can read archives of (the app builds it; core knows none by itself). */
  sources: SourceRegistry;
  /** Build the embedder for a config; the handler passes model-load progress through. */
  createEmbedder(config: EmbedderConfig, onLoadProgress: (p: LoadProgress) => void): Embedder;
  /**
   * The host's network (in the worker: a proxy over messages to the main thread). Every LLM request goes
   * through `guardFetcher` limited to the connection's own origin. Without it, LLM messages fail with
   * `llm_not_configured`.
   */
  fetcher?: Fetcher;
  /** The host's label store; labels are also kept in memory for the life of the worker. */
  labelCache?: LabelCache;
  /** The host's embedding store: posts embedded before (or by a run that stopped) are not embedded again. */
  embeddingCache?: EmbeddingCache;
  /** The host's native model runtime, used when the embedder config asks for `engine: "native"`. */
  nativeEmbed?: NativeEmbed;
  /** For tests: waits instead of sleeping, and a clock in milliseconds. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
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
  // AI-topics state of the current analysis. Never holds an API key.
  let groups: DiscoveryGroup[] | null = null;
  let named: NamedGroup[] | null = null;
  let taxonomy: Taxonomy | null = null;
  let llmBusy = false;
  const memoryCache = new MemoryLabelCache();
  const rules = compileTopicRules();
  const labelCache = new LayeredLabelCache(memoryCache, deps.labelCache);

  /**
   * The embedder for a config, behind the cache. Native and in-page vectors are saved apart (they differ in the
   * last digits), and the in-page model is only built if the native runtime fails.
   */
  function buildEmbedder(config: EmbedderConfig, onLoad: (p: LoadProgress) => void): Embedder {
    const { engine, ...rest } = config;
    const cached = (inner: Embedder, name: string): Embedder =>
      deps.embeddingCache === undefined
        ? inner
        : cachedEmbedder(inner, deps.embeddingCache, { namespace: `${inner.modelId}|${rest.dtype ?? "default"}|${name}` });
    const inPage = (): Embedder => cached(deps.createEmbedder(rest, onLoad), "wasm");
    if (engine !== "native" || deps.nativeEmbed === undefined) return inPage();
    if ((rest.dtype ?? "q8") !== "q8") return inPage(); // the helper loads the q8 model only
    return fallbackEmbedder(cached(new NativeEmbedder(deps.nativeEmbed), "native"), inPage, (error) =>
      console.warn(`reading posts in-page: the native runtime failed (${error instanceof CoreError ? error.code : "error"})`),
    );
  }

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
            embedder = buildEmbedder(config, (progress) => post({ id: msg.id, type: "progress", event: { stage: "model", progress } }));
            embedderKey = key;
          }
          analysis = await analyze(msg.input, {
            ...options,
            sources: deps.sources,
            embedder,
            signal: controller.signal,
            onProgress: (event) => post({ id: msg.id, type: "progress", event }),
          });
          groups = named = taxonomy = null;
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
        default: {
          const exclusive = msg.type === "nameGroups" || msg.type === "buildTaxonomy" || msg.type === "buildTopics" || msg.type === "classify";
          if (exclusive && llmBusy) throw new CoreError("worker_busy", "another AI job is still running");
          if (exclusive) llmBusy = true;
          try {
            post({ id: msg.id, type: "result", result: await runLlm(msg, controller.signal) });
          } finally {
            if (exclusive) llmBusy = false;
          }
        }
      }
    } catch (err) {
      const code = err instanceof CoreError ? { code: err.code } : {};
      const message = scrub(err instanceof Error ? err.message : String(err), "llm" in msg ? msg.llm.apiKey : undefined);
      post({ id: msg.id, type: "error", message, ...code });
    } finally {
      running.delete(msg.id);
    }

    function progress(event: LlmProgress): void {
      post({ id: (msg as { id: number }).id, type: "progress", event });
    }

    function needAnalysis(): Analysis {
      if (!analysis) throw new Error("no analysis yet: send 'analyze' first");
      return analysis;
    }

    /** The connection, client and settings of a job. The key lives in `client` until the job ends. */
    function connect(llm: LlmJobConfig, signal: AbortSignal, health = false): { connection: LlmConnection; settings: LlmSettings; client: LlmClient } {
      if (deps.fetcher === undefined) throw new CoreError("llm_not_configured", "this worker has no network access");
      const settings = resolveLlmSettings(overrideSettings(llm.settings));
      const preset = findPreset(llm.preset, settings);
      if (preset.name !== llm.preset) throw new CoreError("llm_not_configured", "unknown provider preset");
      const connection = buildConnection(preset.name, llm.baseUrl ?? "", llm.model ?? "", settings);
      if (preset.needs_key && !llm.apiKey && !health) throw new CoreError("llm_key_missing", "this provider needs an API key");
      void signal;
      const fetcher = guardFetcher(deps.fetcher, [connectionOrigin(connection)]);
      const client = createLlmClient(connection, settings, {
        fetcher,
        apiKey: llm.apiKey,
        ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
        ...(deps.now === undefined ? {} : { now: deps.now }),
      });
      return { connection, settings, client };
    }

    function discover(settings: Pick<LlmSettings, "discoveryGroups" | "samplesPerGroup" | "sampleChars">, signal: AbortSignal): DiscoverResult {
      const a = needAnalysis();
      groups = discoverGroups(a, rules, settings, { signal });
      named = taxonomy = null;
      const topical = new Set(groups.flatMap((g) => g.post_ids)).size;
      return { groups, topical, noTopic: a.embeddedIds.length - topical };
    }

    async function runLlm(m: LlmWorkerRequest, signal: AbortSignal): Promise<LlmWorkerResult> {
      switch (m.type) {
        case "llmHealth": {
          const settings = resolveLlmSettings(overrideSettings(m.llm.settings));
          const preset = findPreset(m.llm.preset, settings);
          if (preset.needs_key && !m.llm.apiKey) return { status: "unavailable", error: "llm_key_missing", models: [] };
          return checkConnection(connect(m.llm, signal, true).client, signal);
        }
        case "discover": {
          const settings = resolveLlmSettings(overrideSettings(m.options));
          return discover(settings, signal);
        }
        case "llmEstimate": {
          const { connection, settings } = connect(m.llm, signal, true);
          const scope = m.scope ?? "all";
          let naming = null;
          let classify = null;
          if (scope !== "classify") {
            const g = groups ?? (discover(settings, signal), groups!);
            naming = estimateNaming(g, connection, settings, m.llm.prices);
          }
          if (scope !== "naming") {
            const t = m.taxonomy ?? taxonomy;
            if (!t) throw new CoreError("taxonomy_missing", "build the category list first");
            const a = needAnalysis();
            classify = await estimateClassification(
              { archive: a.archive, taxonomy: t, focus: m.llm.focus ?? "", rules, settings, cache: labelCache },
              connection,
              m.postIds ?? a.archive.posts.map((p) => p.id),
              m.llm.prices,
            );
          }
          const result: EstimateResult = { naming, classify, total: sumEstimates([naming, classify].filter((e) => e !== null)) };
          return result;
        }
        case "nameGroups": {
          const { client, settings } = connect(m.llm, signal);
          const g = groups ?? (discover(settings, signal), groups!);
          named = await nameGroups(g, client, { onProgress: progress, signal });
          taxonomy = null;
          return named;
        }
        case "buildTaxonomy": {
          if (!named) throw new CoreError("taxonomy_missing", "name the groups first");
          const { client, settings } = connect(m.llm, signal);
          taxonomy = await buildTaxonomy(named, client, settings, { onProgress: progress, signal });
          return taxonomy;
        }
        case "buildTopics": {
          const { client, settings } = connect(m.llm, signal);
          const g = groups ?? (discover(settings, signal), groups!);
          named = await nameGroups(g, client, { onProgress: progress, signal });
          taxonomy = await buildTaxonomy(named, client, settings, { onProgress: progress, signal });
          const result: BuildTopicsResult = { groups: named, taxonomy };
          return result;
        }
        case "classify": {
          const t = m.taxonomy ?? taxonomy;
          if (!t) throw new CoreError("taxonomy_missing", "build the category list first");
          const a = needAnalysis();
          const { client, settings } = connect(m.llm, signal);
          return classifyPosts(
            { archive: a.archive, taxonomy: t, focus: m.llm.focus ?? "", rules, settings, cache: labelCache },
            client,
            m.postIds ?? a.archive.posts.map((p) => p.id),
            { onProgress: progress, signal, ...(deps.now === undefined ? {} : { now: deps.now }) },
          );
        }
      }
    }
  };
}

const MAX_DESCRIPTION = 2000;
const DTYPES = new Set(["q8", "fp32", "fp16", "q4", "int8", "uint8"]);
const DEVICES = new Set(["wasm", "webgpu", "cpu"]);
// A path on the app's own origin: `/ort/`, `./ort/`; never a URL with a scheme or host.
const LOCAL_PATH_RE = /^(?:\/(?!\/)|\.{1,2}\/)[^\s:\\]*$/;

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
    engine: (x) => x === "wasm" || x === "native",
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
        sourceId: (v) => typeof v === "string" && /^[a-z0-9_-]{1,32}$/.test(v),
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
    default: {
      const llm = parseLlmRequest(id, String(raw.type), raw);
      if (llm !== null) return llm;
      bad(`unknown type ${JSON.stringify(String(raw.type)).slice(0, 40)}`);
    }
  }
}
