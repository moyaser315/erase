import { embeddingKey } from "@erase/core";
import { describe, expect, it } from "vitest";
import { memoryPlatform } from "../platform/memory.ts";
import { accountEmbeddingCache, embeddingCachePath, encodeEmbeddings, FileEmbeddingCache, parseEmbeddings } from "./embedding-cache.ts";

// Keys of Arabic, Arabizi, English and mixed posts, as the core makes them.
const TEXTS = ["الحمد لله خلصت", "ana mesh fahem", "shipped it", "عملت refactor النهارده"];
const keys = () => Promise.all(TEXTS.map((t) => embeddingKey("m|q8", "passage", t)));
const vec = (seed: number) => Float32Array.from({ length: 8 }, (_, i) => seed + i / 10);

describe("FileEmbeddingCache", () => {
  it("saves vectors and reads them back after the app restarts", async () => {
    const { files } = memoryPlatform();
    const [a, b, c, d] = await keys();
    const path = embeddingCachePath("x-acc1");
    const first = new FileEmbeddingCache(files, path);
    await first.setMany(new Map([[a!, vec(1)], [b!, vec(2)]]));
    await first.setMany(new Map([[c!, vec(3)], [d!, vec(4)]]));

    const reopened = new FileEmbeddingCache(files, path);
    const found = await reopened.getMany([a!, b!, c!, d!, "f".repeat(32)]);
    expect(found.size).toBe(4);
    expect(Array.from(found.get(d!)!)).toEqual(Array.from(vec(4)));
  });

  it("keeps the records before one cut short by a crash, and repairs the file on the next write", async () => {
    const { files } = memoryPlatform();
    const [a, b, c] = await keys();
    const path = embeddingCachePath("x-acc1");
    const whole = encodeEmbeddings([[a!, vec(1)], [b!, vec(2)]]);
    await files.writeBytes(path, whole.subarray(0, whole.length - 5));

    const cache = new FileEmbeddingCache(files, path);
    expect([...(await cache.getMany([a!, b!])).keys()]).toEqual([a]);
    await cache.setMany(new Map([[c!, vec(3)]]));

    const parsed = parseEmbeddings((await files.readBytes(path))!);
    expect(parsed.broken).toBe(false);
    expect([...parsed.data.keys()].sort()).toEqual([a!, c!].sort());
  });

  it("does not write a key twice", async () => {
    const { files } = memoryPlatform();
    const [a] = await keys();
    const path = embeddingCachePath("x-acc1");
    const cache = new FileEmbeddingCache(files, path);
    await cache.setMany(new Map([[a!, vec(1)]]));
    await cache.setMany(new Map([[a!, vec(1)]]));
    expect((await files.readBytes(path))!.length).toBe(32 + 4 + 8 * 4);
  });

  it("keeps each account's vectors in its own folder", async () => {
    const { files } = memoryPlatform();
    const [a] = await keys();
    let account: string | null = "x-acc1";
    const cache = accountEmbeddingCache(files, () => account);
    await cache.setMany(new Map([[a!, vec(1)]]));
    account = "x-acc2";
    expect((await cache.getMany([a!])).size).toBe(0);
    account = null;
    expect((await cache.getMany([a!])).size).toBe(0);
    expect(await files.exists(embeddingCachePath("x-acc1"))).toBe(true);
    expect(await files.exists(embeddingCachePath("x-acc2"))).toBe(false);
  });
});
