// Reads the records of an AT Protocol repository from its CAR export: the signed commit points to the root of a
// Merkle Search Tree whose keys are `collection/rkey` and whose values link to the record blocks.
// https://atproto.com/specs/repository
import { CoreError } from "@erase/core";
import { readCar, type CarLimits, DEFAULT_CAR_LIMITS } from "./car.ts";
import { CidLink, decodeCbor, isMap, type Cbor, type CborMap } from "./cbor.ts";

export interface RepoRecord {
  collection: string;
  rkey: string;
  value: CborMap;
}

export interface Repo {
  did: string;
  /** Records of the wanted collections, in key order. */
  records: RepoRecord[];
  /** Plain-English notes about entries that were skipped. */
  warnings: string[];
}

const KEY_RE = /^([A-Za-z0-9.\-_:~]+)\/([A-Za-z0-9.\-_:~]{1,512})$/;
const MAX_MST_DEPTH = 130; // a 256-bit hash gives at most 128 layers
const MAX_ENTRIES = 20_000_000;
const utf8 = new TextDecoder("utf-8", { fatal: true });

function bad(what: string): never {
  throw new CoreError("archive_invalid", `the repository is damaged: ${what}`);
}

/**
 * Reads the repository in `bytes` and returns the records whose collection is in `wanted`.
 * Throws `archive_invalid` for anything malformed or missing (a block the tree points at must be in the file),
 * `archive_too_large` past the limits.
 */
export function readRepo(bytes: Uint8Array, wanted: ReadonlySet<string>, carLimits: CarLimits = DEFAULT_CAR_LIMITS): Repo {
  const car = readCar(bytes, carLimits);
  const commitBytes = car.blocks.get(car.roots[0]!);
  if (commitBytes === undefined) bad("the commit block is missing");
  const commit = decodeCbor(commitBytes);
  if (!isMap(commit)) bad("the commit is not a map");
  if (commit.version !== 3 && commit.version !== 2) bad("the commit has an unknown version");
  const did = commit.did;
  if (typeof did !== "string" || did.length > 2048 || !did.startsWith("did:")) bad("the commit has no account id");
  if (!(commit.data instanceof CidLink)) bad("the commit points to no tree");

  const records: RepoRecord[] = [];
  const warnings: string[] = [];
  const visited = new Set<string>();
  let entries = 0;
  let skipped = 0;
  let lastKey = "";

  const walk = (link: CidLink, depth: number): void => {
    if (depth > MAX_MST_DEPTH) bad("the tree is nested too deeply");
    if (visited.has(link.key)) bad("the tree points back to itself");
    visited.add(link.key);
    const block = car.blocks.get(link.key);
    if (block === undefined) bad("a tree node is missing from the file");
    const node = decodeCbor(block);
    if (!isMap(node) || !Array.isArray(node.e)) bad("a tree node is malformed");
    if (node.l !== null && !(node.l instanceof CidLink)) bad("a tree node has a bad left link");
    if (node.l !== null && node.l !== undefined) walk(node.l, depth + 1);
    let prev = new Uint8Array(0);
    for (const e of node.e as Cbor[]) {
      if (!isMap(e)) bad("a tree entry is malformed");
      if (++entries > MAX_ENTRIES) throw new CoreError("archive_too_large", "the repository has more entries than allowed");
      const p = e.p;
      const k = e.k;
      if (typeof p !== "number" || p < 0 || p > prev.length || !(k instanceof Uint8Array)) bad("a tree entry has a bad key");
      const full = new Uint8Array(p + k.length);
      full.set(prev.subarray(0, p));
      full.set(k, p);
      prev = full;
      let key: string;
      try {
        key = utf8.decode(full);
      } catch {
        return bad("a key is not text");
      }
      // Keys are stored in ascending order; anything else means a damaged or forged tree.
      if (lastKey !== "" && !(key > lastKey)) bad("the keys are not in order");
      lastKey = key;
      if (!(e.v instanceof CidLink)) bad("a tree entry has no record link");
      const m = KEY_RE.exec(key);
      if (m === null) {
        skipped++;
      } else if (wanted.has(m[1]!)) {
        const recBytes = car.blocks.get(e.v.key);
        if (recBytes === undefined) bad("a record is missing from the file");
        const value = decodeCbor(recBytes);
        if (!isMap(value)) bad("a record is not a map");
        records.push({ collection: m[1]!, rkey: m[2]!, value });
      }
      if (e.t !== null && e.t !== undefined) {
        if (!(e.t instanceof CidLink)) bad("a tree entry has a bad subtree link");
        walk(e.t, depth + 1);
      }
    }
  };
  walk(commit.data, 0);
  if (skipped > 0) warnings.push(`${skipped} entries with unusual names were skipped.`);
  return { did, records, warnings };
}
