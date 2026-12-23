import { EMBEDDING_KEY_PATTERN, type EmbeddingCache } from "@erase/core";
import { accountFile } from "../platform/paths.ts";
import type { AppFiles } from "../platform/types.ts";

// Post vectors cached in `accounts/<key>/cache/embeddings.bin`, append-only. Each record is
//   32 bytes  key (ASCII hex, see core `embeddingKey`)
//    4 bytes  dim (uint32, little-endian)
//  dim × 4    the vector (float32, little-endian)
// A record cut short by a crash ends the file: the records before it are kept, and the next write rewrites
// the file without the broken tail.

const KEY_BYTES = 32;
const HEAD_BYTES = KEY_BYTES + 4;
const MAX_DIM = 4096;
const ascii = new TextDecoder("ascii");
const asciiEncoder = new TextEncoder();

export function embeddingCachePath(accountKey: string): string {
  return accountFile(accountKey, "cache/embeddings.bin");
}

/** The records of a file, and whether it ended in a broken one. */
export function parseEmbeddings(bytes: Uint8Array): { data: Map<string, Float32Array>; broken: boolean } {
  const data = new Map<string, Float32Array>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at < bytes.length) {
    if (at + HEAD_BYTES > bytes.length) return { data, broken: true };
    const key = ascii.decode(bytes.subarray(at, at + KEY_BYTES));
    const dim = view.getUint32(at + KEY_BYTES, true);
    const end = at + HEAD_BYTES + dim * 4;
    if (!EMBEDDING_KEY_PATTERN.test(key) || dim === 0 || dim > MAX_DIM || end > bytes.length) return { data, broken: true };
    const v = new Float32Array(dim);
    for (let i = 0; i < dim; i++) v[i] = view.getFloat32(at + HEAD_BYTES + i * 4, true);
    data.set(key, v);
    at = end;
  }
  return { data, broken: false };
}

export function encodeEmbeddings(entries: Iterable<[string, Float32Array]>): Uint8Array {
  const list = [...entries];
  const size = list.reduce((n, [, v]) => n + HEAD_BYTES + v.length * 4, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [key, v] of list) {
    bytes.set(asciiEncoder.encode(key), at);
    view.setUint32(at + KEY_BYTES, v.length, true);
    for (let i = 0; i < v.length; i++) view.setFloat32(at + HEAD_BYTES + i * 4, v[i]!, true);
    at += HEAD_BYTES + v.length * 4;
  }
  return bytes;
}

export class FileEmbeddingCache implements EmbeddingCache {
  private data: Map<string, Float32Array> | null = null;
  private loading: Promise<Map<string, Float32Array>> | null = null;
  /** The file ends in a broken record: the next write rewrites it whole. */
  private broken = false;
  private writing: Promise<void> = Promise.resolve();

  private readonly files: AppFiles;
  private readonly path: string;

  constructor(files: AppFiles, path: string) {
    this.files = files;
    this.path = path;
  }

  private load(): Promise<Map<string, Float32Array>> {
    if (this.data !== null) return Promise.resolve(this.data);
    this.loading ??= (async () => {
      const bytes = await this.files.readBytes(this.path);
      const parsed = bytes === null ? { data: new Map<string, Float32Array>(), broken: false } : parseEmbeddings(bytes);
      this.broken = parsed.broken;
      this.data = parsed.data;
      return parsed.data;
    })().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async getMany(keys: readonly string[]): Promise<Map<string, Float32Array>> {
    const data = await this.load();
    const found = new Map<string, Float32Array>();
    for (const key of keys) {
      const v = data.get(key);
      if (v !== undefined) found.set(key, v);
    }
    return found;
  }

  setMany(entries: ReadonlyMap<string, Float32Array>): Promise<void> {
    // One write at a time, so appends never interleave.
    const next = this.writing.then(async () => {
      const data = await this.load();
      const fresh = [...entries].filter(([key, v]) => EMBEDDING_KEY_PATTERN.test(key) && v.length > 0 && v.length <= MAX_DIM && !data.has(key));
      if (fresh.length === 0) return;
      for (const [key, v] of fresh) data.set(key, v.slice());
      if (this.broken) {
        await this.files.writeBytes(this.path, encodeEmbeddings(data), { atomic: true });
        this.broken = false;
      } else {
        await this.files.appendBytes(this.path, encodeEmbeddings(fresh));
      }
    });
    this.writing = next.catch(() => {});
    return next;
  }

  get size(): number {
    return this.data?.size ?? 0;
  }
}

/** The embedding cache of whichever account is open now. */
export function accountEmbeddingCache(files: AppFiles, currentAccount: () => string | null): EmbeddingCache {
  const caches = new Map<string, FileEmbeddingCache>();
  const current = (): FileEmbeddingCache | null => {
    const key = currentAccount();
    if (key === null) return null;
    let cache = caches.get(key);
    if (cache === undefined) {
      cache = new FileEmbeddingCache(files, embeddingCachePath(key));
      caches.set(key, cache);
    }
    return cache;
  };
  return {
    getMany: async (keys) => (await current()?.getMany(keys)) ?? new Map<string, Float32Array>(),
    setMany: async (entries) => {
      await current()?.setMany(entries);
    },
  };
}
