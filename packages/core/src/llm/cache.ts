// The label cache: model labels keyed by request hash, so a rerun only sends new posts. The app implements
// `LabelCache` over its own storage (IndexedDB, a file, the project); this module only needs these calls.

import type { PostLabel } from "./types.ts";

export interface LabelCache {
  /** The cached label for a request key, or undefined. */
  get(key: string): Promise<PostLabel | undefined> | PostLabel | undefined;
  /** Remember labels by key. Called as batches finish, so a crash keeps finished work. */
  setMany(entries: ReadonlyMap<string, PostLabel>): Promise<void> | void;
  /** Optional faster lookup of many keys at once. */
  getMany?(keys: readonly string[]): Promise<Map<string, PostLabel>> | Map<string, PostLabel>;
}

/** Copy of a label, so edits to one post's label never reach another's or the cache's. */
export function copyLabel(label: PostLabel): PostLabel {
  return { ...label, categories: [...label.categories] };
}

/** In-memory cache for tests and one-off runs. Stores and returns copies. */
export class MemoryLabelCache implements LabelCache {
  private readonly data = new Map<string, PostLabel>();

  get size(): number {
    return this.data.size;
  }

  get(key: string): PostLabel | undefined {
    const label = this.data.get(key);
    return label === undefined ? undefined : copyLabel(label);
  }

  setMany(entries: ReadonlyMap<string, PostLabel>): void {
    for (const [key, label] of entries) this.data.set(key, copyLabel(label));
  }
}

/** The cached labels among `keys`, by key. */
export async function lookup(cache: LabelCache, keys: readonly string[]): Promise<Map<string, PostLabel>> {
  if (cache.getMany !== undefined) return new Map(await cache.getMany(keys));
  const found = new Map<string, PostLabel>();
  for (const key of keys) {
    const label = await cache.get(key);
    if (label !== undefined) found.set(key, label);
  }
  return found;
}
