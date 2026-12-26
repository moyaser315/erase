// Reading posts through the native model runtime of the desktop app's helper process. The worker cannot reach the
// helper itself: `NativeEmbed` is whatever carries texts there and vectors back (in the worker, messages to the main
// thread, see worker-host.ts). If the native path fails, `fallbackEmbedder` switches to the in-page model for good.
import { DEFAULTS } from "../resources.ts";
import type { EmbedKind, EmbedOptions, Embedder } from "./index.ts";

/** Row-major `texts.length × 384` vectors for `texts`, from the native runtime. */
export type NativeEmbed = (texts: string[], kind: EmbedKind, signal?: AbortSignal) => Promise<Float32Array>;

/** Texts per request: small enough to report progress often and keep each message well under the helper's limits. */
export const NATIVE_BATCH = 64;
/** Characters per request; a batch of long posts is split further. */
const NATIVE_BATCH_CHARS = 1_000_000;

/** An `Embedder` over `NativeEmbed`: same model, prefix, pooling and normalization as the in-page one. */
export class NativeEmbedder implements Embedder {
  readonly modelId = DEFAULTS.model_js;
  readonly dim = DEFAULTS.embedding_dim;
  private readonly send: NativeEmbed;

  constructor(send: NativeEmbed) {
    this.send = send;
  }

  async embed(texts: readonly string[], options: EmbedOptions = {}): Promise<Float32Array> {
    const kind = options.kind ?? "passage";
    const out = new Float32Array(texts.length * this.dim);
    let start = 0;
    while (start < texts.length) {
      options.signal?.throwIfAborted();
      let end = start;
      let chars = 0;
      while (end < texts.length && end - start < NATIVE_BATCH && (end === start || chars + texts[end]!.length <= NATIVE_BATCH_CHARS)) {
        chars += texts[end]!.length;
        end++;
      }
      const part = texts.slice(start, end);
      const vectors = await this.send(part, kind, options.signal);
      if (vectors.length !== part.length * this.dim) throw new Error(`the native runtime returned ${vectors.length} values for ${part.length} texts`);
      out.set(vectors, start * this.dim);
      start = end;
      options.onProgress?.(start, texts.length);
    }
    return out;
  }
}

/**
 * Uses `primary` until it fails once (for any reason but a cancel), then `fallback()` for that call and every later
 * one. `onFallback` hears the reason, for a log line.
 */
export function fallbackEmbedder(primary: Embedder, fallback: () => Embedder, onFallback?: (error: unknown) => void): Embedder {
  let current: Embedder = primary;
  let switched = false;
  return {
    modelId: primary.modelId,
    dim: primary.dim,
    async embed(texts, options = {}) {
      if (switched) return current.embed(texts, options);
      try {
        return await primary.embed(texts, options);
      } catch (error) {
        if (options.signal?.aborted === true) throw error;
        switched = true;
        current = fallback();
        onFallback?.(error);
        return current.embed(texts, options);
      }
    },
    async dispose() {
      await primary.dispose?.();
      if (switched) await current.dispose?.();
    },
  };
}
