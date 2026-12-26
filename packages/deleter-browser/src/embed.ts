// Reads posts with the native ONNX Runtime (onnxruntime-node), many times faster than the webview's single-thread
// wasm. Same model files as the app (`<data>/models`), same input prefix, pooling and normalization (the core's
// TransformersEmbedder), never a download. In the single executable the runtime's native files ship with the app
// (its `onnxruntime` resource folder, found from this executable's own path, never from a message) and are loaded
// through the hooks below (scripts/build.mjs points onnxruntime-node and transformers.js at them).
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { TransformersEmbedder } from "@erase/core/embed/transformers";
import type { EmbedKind } from "@erase/core";

export class EmbedError extends Error {
  readonly code: "embed_runtime_missing" | "embed_model_missing" | "embed_failed";
  constructor(code: EmbedError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/** The model is let go after this long without a request, so an idle helper holds no model memory. */
export const IDLE_UNLOAD_MS = 120_000;

type Hooks = { __eraseOrtBinding?: () => unknown; __eraseOnnxNode?: () => unknown };

interface Loaded {
  key: string;
  embedder: TransformersEmbedder;
}

declare const __ERASE_BUNDLED__: boolean | undefined;
/** True in the bundle (scripts/build.mjs defines it): onnxruntime-node there can only load from the app's resource folder. */
const BUNDLED = typeof __ERASE_BUNDLED__ !== "undefined" && __ERASE_BUNDLED__ === true;

/** The app's data folder name (Tauri identifier): the model must be read from `<data>/models`. */
const APP_DATA_NAME = "app.erase.desktop";

/** Where the app ships the runtime, relative to this helper (Tauri puts sidecars next to the app binary). */
export function runtimeDirCandidates(execPath: string, platform: NodeJS.Platform): string[] {
  const dir = dirname(execPath);
  if (platform === "darwin") return [resolve(dir, "../Resources/onnxruntime")];
  if (platform === "win32") return [join(dir, "onnxruntime")];
  return [resolve(dir, "../lib/erase/onnxruntime"), join(dir, "onnxruntime")];
}

export interface NativeEmbeddingOptions {
  /** The runtime must come from the app's resource folder (default: true in the bundle, false when run from source). */
  bundled?: boolean;
  /** Tests only: the runtime folder instead of the one next to this executable. */
  runtimeDir?: string;
  /** Tests only: builds the embedder instead of the real one. */
  create?: (modelDir: string) => TransformersEmbedder;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class NativeEmbedding {
  private loaded: Loaded | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: unknown = null;
  private runtimeDir: string | null = null;
  private readonly o: NativeEmbeddingOptions;

  constructor(options: NativeEmbeddingOptions) {
    this.o = options;
  }

  /** Embeds `texts` (row-major, `texts.length × dim`). One request at a time; the model loads on first use. */
  embed(texts: readonly string[], kind: EmbedKind, modelDir: string): Promise<Float32Array> {
    const run = this.queue.then(() => this.embedNow(texts, kind, modelDir));
    this.queue = run.catch(() => {});
    return run;
  }

  /** Lets the model go now (on quit, or when idle). */
  async unload(): Promise<void> {
    this.clearIdle();
    const loaded = this.loaded;
    this.loaded = null;
    await loaded?.embedder.dispose().catch(() => {});
  }

  private async embedNow(texts: readonly string[], kind: EmbedKind, modelDir: string): Promise<Float32Array> {
    this.clearIdle();
    try {
      const embedder = await this.embedderFor(modelDir);
      return await embedder.embed(texts, { kind });
    } catch (e) {
      if (e instanceof EmbedError) throw e;
      // The raw text can name files: it goes to stderr (the app's log) only, never back over the protocol.
      const message = String((e as Error).message ?? e).split("\n")[0] ?? "";
      process.stderr.write(`embed: ${message}\n`);
      if (/not found locally|no such file|ENOENT/i.test(message)) throw new EmbedError("embed_model_missing", "the model files are not in the data folder");
      throw new EmbedError("embed_failed", "the native runtime could not read the posts");
    } finally {
      this.armIdle();
    }
  }

  private async embedderFor(modelDir: string): Promise<TransformersEmbedder> {
    const key = modelDir;
    if (this.loaded?.key === key) return this.loaded.embedder;
    const bundled = this.o.bundled ?? BUNDLED;
    if (bundled && (basename(modelDir) !== "models" || basename(dirname(modelDir)) !== APP_DATA_NAME)) {
      throw new EmbedError("embed_model_missing", "the model is read from the app's data folder only");
    }
    await this.unload();
    if (bundled) this.installRuntime();
    const embedder = this.o.create?.(modelDir) ?? realEmbedder(modelDir);
    await embedder.load();
    this.loaded = { key, embedder };
    return embedder;
  }

  /** Points the bundled onnxruntime-node at its native files, in the app's resource folder. Once per process. */
  private installRuntime(): void {
    if (this.runtimeDir !== null) return;
    const ortDir =
      this.o.runtimeDir ??
      runtimeDirCandidates(process.execPath, process.platform).find((d) => existsSync(join(d, "onnxruntime_binding.node")));
    if (ortDir === undefined) throw new EmbedError("embed_runtime_missing", "the native runtime is not in this build");
    const hooks = globalThis as Hooks;
    hooks.__eraseOrtBinding = () => {
      const mod = { exports: {} as unknown };
      try {
        process.dlopen(mod as unknown as NodeJS.Module, join(ortDir, "onnxruntime_binding.node"));
      } catch (e) {
        process.stderr.write(`embed: ${String((e as Error).message).split("\n")[0]}\n`);
        throw new EmbedError("embed_runtime_missing", "the native runtime could not load");
      }
      return mod.exports;
    };
    // The build makes onnxruntime-node a lazy part of the bundle; transformers.js asks for it through this hook.
    let ort: unknown;
    hooks.__eraseOnnxNode = () => (ort ??= loadBundledOrt());
    this.runtimeDir = ortDir;
  }

  private armIdle(): void {
    this.clearIdle();
    const set = this.o.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms).unref());
    this.idle = set(() => void this.unload(), IDLE_UNLOAD_MS);
  }

  private clearIdle(): void {
    if (this.idle === null) return;
    (this.o.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.idle);
    this.idle = null;
  }
}

declare const require: ((id: string) => unknown) | undefined;

/** onnxruntime-node from the bundle (the build replaces this module's `require` with the bundled one). */
function loadBundledOrt(): unknown {
  if (typeof require !== "function") throw new EmbedError("embed_runtime_missing", "the native runtime is not bundled");
  return require("onnxruntime-node");
}

function realEmbedder(modelDir: string): TransformersEmbedder {
  return new TransformersEmbedder({
    dtype: "q8",
    device: "cpu",
    environment: {
      localModelPath: modelDir.endsWith("/") ? modelDir : `${modelDir}/`,
      allowLocalModels: true,
      allowRemoteModels: false,
      useFSCache: false,
    },
  });
}

/** Little-endian float32 rows as base64, for one JSON line. */
export function encodeVectors(v: Float32Array): string {
  const bytes = new Uint8Array(v.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < v.length; i++) view.setFloat32(i * 4, v[i]!, true);
  return Buffer.from(bytes).toString("base64");
}
