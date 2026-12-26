// The embedding cache: vectors keyed by a hash of the model, the e5 kind and the text, so reopening an account
// (or a run that stopped halfway) only embeds texts it has not seen. The app implements `EmbeddingCache` over its
// own storage (a file per account); this module only needs these two calls.
import type { EmbedKind, EmbedOptions, Embedder } from "./index.ts";

export interface EmbeddingCache {
  /** The cached vectors among `keys`, by key. Keys not found are left out. */
  getMany(keys: readonly string[]): Promise<Map<string, Float32Array>>;
  /** Saves vectors; a failure must not lose the ones already saved. */
  setMany(entries: ReadonlyMap<string, Float32Array>): Promise<void>;
}

export class MemoryEmbeddingCache implements EmbeddingCache {
  private readonly data = new Map<string, Float32Array>();

  async getMany(keys: readonly string[]): Promise<Map<string, Float32Array>> {
    const found = new Map<string, Float32Array>();
    for (const key of keys) {
      const v = this.data.get(key);
      if (v !== undefined) found.set(key, v.slice());
    }
    return found;
  }

  async setMany(entries: ReadonlyMap<string, Float32Array>): Promise<void> {
    for (const [key, v] of entries) this.data.set(key, v.slice());
  }

  get size(): number {
    return this.data.size;
  }
}

const KEY_HEX = 32;
const encoder = new TextEncoder();

/** 128-bit key (32 hex characters) of SHA-256 over `namespace`, the kind and the text. */
export async function embeddingKey(namespace: string, kind: EmbedKind, text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`${namespace}\u0000${kind}\u0000${text}`));
  let hex = "";
  for (const b of new Uint8Array(digest, 0, KEY_HEX / 2)) hex += b.toString(16).padStart(2, "0");
  return hex;
}

export const EMBEDDING_KEY_PATTERN = /^[0-9a-f]{32}$/;

export interface CachedEmbedderOptions {
  /** Everything besides the text that changes the vectors: the model and its precision. */
  namespace: string;
  /** Texts embedded (and saved) per step, so a stopped run keeps what it finished. */
  chunk?: number;
}

/**
 * An embedder that answers from `cache` first and embeds only the rest, `chunk` texts at a time, saving each
 * chunk as it finishes. Cache failures count as misses; the vectors are the inner embedder's either way.
 */
export function cachedEmbedder(inner: Embedder, cache: EmbeddingCache, options: CachedEmbedderOptions): Embedder {
  const chunk = Math.max(1, options.chunk ?? 256);
  const { dim } = inner;
  return {
    modelId: inner.modelId,
    dim,
    async embed(texts: readonly string[], opts: EmbedOptions = {}): Promise<Float32Array> {
      const kind = opts.kind ?? "passage";
      const { signal, onProgress } = opts;
      const keys = await Promise.all(texts.map((t) => embeddingKey(options.namespace, kind, t)));
      const unique = [...new Set(keys)];
      let found: Map<string, Float32Array>;
      try {
        found = await cache.getMany(unique);
      } catch {
        found = new Map();
      }
      for (const [key, v] of found) if (v.length !== dim) found.delete(key);
      signal?.throwIfAborted();

      // One text per missing key; posts that repeat a text are embedded once.
      const missing: Array<{ key: string; text: string }> = [];
      const seen = new Set<string>();
      keys.forEach((key, i) => {
        if (found.has(key) || seen.has(key)) return;
        seen.add(key);
        missing.push({ key, text: texts[i]! });
      });
      const total = texts.length;
      const perKey = new Map<string, number>();
      for (const key of keys) perKey.set(key, (perKey.get(key) ?? 0) + 1);
      let done = total - missing.reduce((n, m) => n + perKey.get(m.key)!, 0);
      onProgress?.(done, total);

      for (let start = 0; start < missing.length; start += chunk) {
        signal?.throwIfAborted();
        const part = missing.slice(start, start + chunk);
        const before = done;
        const shares = part.map((m) => perKey.get(m.key)!);
        const vectors = await inner.embed(
          part.map((m) => m.text),
          {
            kind,
            ...(signal === undefined ? {} : { signal }),
            onProgress: (n) => onProgress?.(before + shares.slice(0, n).reduce((a, b) => a + b, 0), total),
          },
        );
        const fresh = new Map<string, Float32Array>();
        part.forEach((m, j) => fresh.set(m.key, vectors.slice(j * dim, (j + 1) * dim)));
        for (const [key, v] of fresh) found.set(key, v);
        try {
          await cache.setMany(fresh);
        } catch {
          // best effort: the run goes on, the next one embeds these again
        }
        done = before + shares.reduce((a, b) => a + b, 0);
        onProgress?.(done, total);
      }

      const out = new Float32Array(total * dim);
      keys.forEach((key, i) => out.set(found.get(key)!, i * dim));
      return out;
    },
    ...(inner.dispose === undefined ? {} : { dispose: () => inner.dispose!() }),
  };
}
