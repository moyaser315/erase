import type { EmbedOptions, Embedder } from "./index.ts";

function fnv1a(s: string, seed: number): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Deterministic embedder for tests: hashes lowercased word tokens (and their character
 * trigrams, with less weight) into signed buckets, then L2-normalizes. Texts that share words
 * get similar vectors, so clustering on it behaves sensibly. No model, no network.
 */
export class FakeEmbedder implements Embedder {
  readonly modelId = "fake-hash-embedder";
  readonly dim: number;
  readonly batchSize: number;

  constructor(options: { dim?: number; batchSize?: number } = {}) {
    this.dim = options.dim ?? 384;
    this.batchSize = options.batchSize ?? 32;
  }

  embedOne(text: string, kind: EmbedOptions["kind"] = "passage"): Float32Array {
    const v = new Float64Array(this.dim);
    const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    for (const tok of tokens) {
      const add = (feature: string, weight: number) => {
        const h = fnv1a(feature, 0);
        v[h % this.dim]! += (h & 0x80000000 ? -1 : 1) * weight;
      };
      add(`w:${tok}`, 1);
      const padded = `^${tok}$`;
      for (let i = 0; i + 3 <= padded.length; i++) add(`c:${padded.slice(i, i + 3)}`, 0.25);
    }
    // Small constant component so empty texts still get a unit vector, nudged by kind.
    v[fnv1a(`kind:${kind}`, 1) % this.dim]! += 0.05;
    let norm = 0;
    for (const x of v) norm += x * x;
    norm = Math.sqrt(norm);
    return Float32Array.from(v, (x) => x / norm);
  }

  async embed(texts: readonly string[], options: EmbedOptions = {}): Promise<Float32Array> {
    const out = new Float32Array(texts.length * this.dim);
    for (let start = 0; start < texts.length; start += this.batchSize) {
      options.signal?.throwIfAborted();
      const end = Math.min(texts.length, start + this.batchSize);
      for (let i = start; i < end; i++) out.set(this.embedOne(texts[i]!, options.kind), i * this.dim);
      options.onProgress?.(end, texts.length);
      await Promise.resolve();
    }
    return out;
  }
}
