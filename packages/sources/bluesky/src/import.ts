import { CoreError, type ArchiveInput, type ArchiveLimits, type Post, type SourceArchive } from "@erase/core";
import { looksLikeCar, DEFAULT_CAR_LIMITS } from "./car.ts";
import { readRepo } from "./repo.ts";
import { LIKE, POST, PROFILE, REPOST, WANTED_COLLECTIONS, mapLike, mapPost, mapProfile, mapRepost } from "./map.ts";

const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024;

/** True when any file name is a `.car` (what Bluesky's "Export my data" and `getRepo` produce). Names only. */
export function looksLikeBlueskyExport(paths: readonly string[]): boolean {
  return paths.some((p) => /\.car$/i.test(p));
}

/** The CAR bytes inside an input: raw bytes, or the one `.car` file of a path → contents map. */
export function carBytes(input: ArchiveInput): Uint8Array {
  if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (!looksLikeCar(bytes)) throw new CoreError("archive_unrecognized", "this is not a Bluesky repository export (.car file)");
    return bytes;
  }
  const entries = input instanceof Map ? [...input.entries()] : Object.entries(input);
  const cars = entries.filter(([name]) => /\.car$/i.test(name));
  if (cars.length === 0) throw new CoreError("archive_unrecognized", "no .car file was found");
  if (cars.length > 1) throw new CoreError("archive_invalid", "more than one .car file was given; choose one");
  const data = cars[0]![1];
  if (typeof data === "string") throw new CoreError("archive_invalid", "the .car file was read as text; it must be binary");
  return data;
}

function byTimeThenId(a: Post, b: Post): number {
  return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Parse a Bluesky repository export (CAR) into normalized posts. Structural problems (not a CAR, cut off, missing
 * blocks, invalid DAG-CBOR) throw `archive_invalid`; the size limit throws `archive_too_large`; a repository with no
 * posts, replies, reposts or likes throws `archive_no_tweets`. A single record with an unusable shape is skipped with
 * a warning.
 */
export function parseBlueskyExport(input: ArchiveInput, limits: ArchiveLimits = {}): SourceArchive {
  const bytes = carBytes(input);
  const max = limits.maxUnpackedBytes ?? DEFAULT_MAX_BYTES;
  if (bytes.length > max) throw new CoreError("archive_too_large", "the export is larger than allowed");
  const repo = readRepo(bytes, WANTED_COLLECTIONS, DEFAULT_CAR_LIMITS);
  const warnings = [...repo.warnings];
  const posts: Post[] = [];
  const likes = [];
  const skipped = new Map<string, number>();
  const skip = (why: string): void => void skipped.set(why, (skipped.get(why) ?? 0) + 1);
  let profileRecord;
  for (const rec of repo.records) {
    if (rec.collection === POST) {
      const r = mapPost(rec);
      if ("post" in r) posts.push(r.post);
      else skip(r.skip);
    } else if (rec.collection === REPOST) {
      const r = mapRepost(rec);
      if ("post" in r) posts.push(r.post);
      else skip(r.skip);
    } else if (rec.collection === LIKE) {
      const l = mapLike(rec);
      if (l !== null) likes.push(l);
      else skip("a like of something unreadable");
    } else if (rec.collection === PROFILE && rec.rkey === "self") {
      profileRecord = rec;
    }
  }
  for (const [why, n] of skipped) warnings.push(`Skipped ${n} item${n === 1 ? "" : "s"}: ${why}.`);
  if (posts.length === 0 && likes.length === 0) throw new CoreError("archive_no_tweets", "the repository has no posts or likes");
  posts.sort(byTimeThenId);
  const profile = mapProfile(profileRecord);
  return {
    sourceId: "bluesky",
    // The export names the account by DID only; the handle lives in the DID document, so the DID stands in for it.
    account: { id: repo.did, handle: repo.did, name: profile.name, createdAt: profile.createdAt },
    posts,
    likes,
    deleted: [],
    warnings,
  };
}
