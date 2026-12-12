import { DEFAULTS } from "../resources.ts";
import { e5Input, type EmbedOptions, type Embedder } from "./index.ts";

/** Minimal shape of a transformers.js feature-extraction pipeline that we use. */
export interface FeatureExtractor {
  (
    texts: string[],
    options: { pooling: "mean"; normalize: boolean },
  ): Promise<{ data: ArrayLike<number>; dims: readonly number[] }>;
  dispose?: () => Promise<unknown>;
}

/** Load progress from transformers.js (download/initiate/progress/done/ready events). */
export type LoadProgress = { status: string; file?: string; progress?: number; loaded?: number; total?: number };

/**
 * Where model files come from and are cached. Applied to transformers.js `env` before loading.
 * Web: the browser Cache API (default). Desktop/Node: a folder (`cacheDir`) or a custom cache.
 */
export interface ModelEnvironment {
  /**
   * URL prefix of the folder the app serves the ONNX Runtime wasm files from (e.g. `/ort/`).
   * Required in a browser: the runtime is never loaded from a CDN. See the package README.
   */
  wasmPaths?: string;
  /** Folder for the file-system cache (Node / desktop). */
  cacheDir?: string;
  useFSCache?: boolean;
  useBrowserCache?: boolean;
  /** Cache with `match` / `put` like the Web Cache API (e.g. backed by the Tauri app's data folder). */
  customCache?: { match(request: string): Promise<unknown>; put(request: string, response: unknown): Promise<unknown> };
  /** Load models from a local folder (`<localModelPath>/<model id>/...`). */
  localModelPath?: string;
  allowLocalModels?: boolean;
  /** Set false to never download (offline, model must already be cached or local). */
  allowRemoteModels?: boolean;
  remoteHost?: string;
}

export interface TransformersEmbedderOptions {
  /** Hugging Face model id. Default `model_js` from defaults.json. */
  model?: string;
  /** Model commit. Default `model_js_revision` from defaults.json for the default model, else required. */
  revision?: string;
  /** `q8` (default, used in the apps) or `fp32` (for parity with the Python embeddings). */
  dtype?: "q8" | "fp32" | "fp16" | "q4" | "int8" | "uint8";
  /** ONNX Runtime device, e.g. `wasm`, `webgpu`, `cpu`. Default: the library's default. */
  device?: string;
  /** Texts per model call. Default 32. */
  batchSize?: number;
  environment?: ModelEnvironment;
  onLoadProgress?: (progress: LoadProgress) => void;
  /**
   * Full control over loading (tests, custom runtimes). When given, transformers.js is not
   * imported and `environment` is ignored.
   */
  loadPipeline?: (
    model: string,
    options: { dtype: string; device?: string; revision: string },
  ) => Promise<FeatureExtractor>;
}

/** The parts of transformers.js `env` that `configureEnvironment` sets. */
export interface TransformersEnv {
  backends: { onnx: { wasm?: { wasmPaths?: unknown } } };
  cacheDir: string | null;
  useFSCache: boolean;
  useBrowserCache: boolean;
  useCustomCache: boolean;
  customCache: unknown;
  localModelPath: string;
  allowLocalModels: boolean;
  allowRemoteModels: boolean;
  remoteHost: string;
}

/**
 * Apply a `ModelEnvironment` to transformers.js `env`. In a browser `wasmPaths` is required, so
 * ONNX Runtime code is never fetched from transformers.js' CDN default.
 */
export function configureEnvironment(env: TransformersEnv, e: ModelEnvironment, browser: boolean): void {
  if (browser && e.wasmPaths === undefined) {
    throw new Error("set environment.wasmPaths to the folder the app serves the ONNX Runtime wasm files from");
  }
  // Mutated in place: transformers.js shares this object with ONNX Runtime's own env.
  const wasm = env.backends.onnx.wasm;
  if (e.wasmPaths !== undefined && wasm) wasm.wasmPaths = e.wasmPaths;
  if (e.cacheDir !== undefined) env.cacheDir = e.cacheDir;
  if (e.useFSCache !== undefined) env.useFSCache = e.useFSCache;
  if (e.useBrowserCache !== undefined) env.useBrowserCache = e.useBrowserCache;
  if (e.customCache !== undefined) {
    env.useCustomCache = true;
    env.customCache = e.customCache;
  }
  if (e.localModelPath !== undefined) env.localModelPath = e.localModelPath;
  if (e.allowLocalModels !== undefined) env.allowLocalModels = e.allowLocalModels;
  if (e.allowRemoteModels !== undefined) env.allowRemoteModels = e.allowRemoteModels;
  if (e.remoteHost !== undefined) env.remoteHost = e.remoteHost;
}

const IS_NODE = typeof process !== "undefined" && typeof process.versions?.node === "string";

const DIM = DEFAULTS.embedding_dim;

/**
 * multilingual-e5-small through transformers.js: e5 prefixes, mean pooling over the attention
 * mask, L2 normalization, truncation at the tokenizer's max length (512). Texts are batched by
 * length to reduce padding; output rows stay in input order.
 */
export class TransformersEmbedder implements Embedder {
  readonly modelId: string;
  readonly revision: string;
  readonly dim = DIM;
  private readonly options: TransformersEmbedderOptions;
  private extractor: Promise<FeatureExtractor> | null = null;

  constructor(options: TransformersEmbedderOptions = {}) {
    this.options = options;
    this.modelId = options.model ?? DEFAULTS.model_js;
    const revision = options.revision ?? (this.modelId === DEFAULTS.model_js ? DEFAULTS.model_js_revision : undefined);
    if (revision === undefined) throw new Error(`pass the revision (commit) to load ${this.modelId} at`);
    this.revision = revision;
  }

  /** Load the model (downloads it on first use unless cached). Safe to call more than once. */
  load(): Promise<FeatureExtractor> {
    this.extractor ??= this.createExtractor().catch((err: unknown) => {
      this.extractor = null;
      throw err;
    });
    return this.extractor;
  }

  private async createExtractor(): Promise<FeatureExtractor> {
    const dtype = this.options.dtype ?? "q8";
    const device = this.options.device;
    const revision = this.revision;
    if (this.options.loadPipeline) return this.options.loadPipeline(this.modelId, { dtype, device, revision });
    const tf = await import("@huggingface/transformers");
    configureEnvironment(tf.env as unknown as TransformersEnv, this.options.environment ?? {}, !IS_NODE);
    const onLoad = this.options.onLoadProgress;
    const pipe = await tf.pipeline("feature-extraction", this.modelId, {
      dtype,
      revision,
      ...(device ? { device: device as never } : {}),
      ...(onLoad ? { progress_callback: (p: unknown) => onLoad(p as LoadProgress) } : {}),
    });
    return pipe as unknown as FeatureExtractor;
  }

  async embed(texts: readonly string[], options: EmbedOptions = {}): Promise<Float32Array> {
    const extractor = await this.load();
    const kind = options.kind ?? "passage";
    const batchSize = this.options.batchSize ?? 32;
    const out = new Float32Array(texts.length * DIM);
    // Group texts of similar length to keep padding (and time) down.
    const order = texts.map((_, i) => i).sort((a, b) => texts[a]!.length - texts[b]!.length || a - b);
    let done = 0;
    for (let start = 0; start < order.length; start += batchSize) {
      options.signal?.throwIfAborted();
      const idx = order.slice(start, start + batchSize);
      const result = await extractor(
        idx.map((i) => e5Input(texts[i]!, kind)),
        { pooling: "mean", normalize: true },
      );
      if (result.dims[result.dims.length - 1] !== DIM) {
        throw new Error(`expected ${DIM}-d embeddings, got dims ${JSON.stringify(result.dims)}`);
      }
      idx.forEach((target, row) => {
        for (let d = 0; d < DIM; d++) out[target * DIM + d] = result.data[row * DIM + d]!;
      });
      done += idx.length;
      options.onProgress?.(done, texts.length);
    }
    return out;
  }

  async dispose(): Promise<void> {
    const ex = this.extractor ? await this.extractor.catch(() => null) : null;
    this.extractor = null;
    await ex?.dispose?.();
  }
}
