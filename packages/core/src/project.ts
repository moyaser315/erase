import { CoreError } from "./errors.ts";
import type { Post } from "./types.ts";
import { compareIds, isoSeconds, isXHandle, isXId } from "./util.ts";

export type Decision = "keep" | "delete";

/** Review state saved to a project file. Keys of records are category ids or post ids. */
export interface ProjectState {
  version: 1;
  /** Identifies the archive the state belongs to (see `archiveFingerprint`). */
  archive: { fingerprint: string; post_count: number; account_id: string | null; username: string | null };
  k: number;
  tau: number;
  delta: number;
  /** Groups of category ids merged into one (the first id is kept). */
  merged: number[][];
  rejected: number[];
  /** Custom category names by category id. */
  names: Record<string, string>;
  category_decisions: Record<string, Decision>;
  /** Per-post overrides (swipe mode and manual picks). */
  post_decisions: Record<string, Decision>;
  brand: { description: string } | null;
  created_at: string;
  updated_at: string;
}

/**
 * Stable fingerprint of an archive's post IDs (FNV-1a 64-bit over the sorted IDs), so a project
 * file can be matched to its archive without storing any post content.
 */
export function archiveFingerprint(posts: readonly Pick<Post, "id">[]): string {
  const ids = posts.map((p) => p.id).sort(compareIds);
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const id of ids) {
    for (let i = 0; i < id.length; i++) h = ((h ^ BigInt(id.charCodeAt(i))) * prime) & mask;
    h = ((h ^ 0x0an) * prime) & mask;
  }
  return h.toString(16).padStart(16, "0");
}

export function newProject(
  init: Pick<ProjectState, "archive" | "k" | "tau" | "delta"> & Partial<ProjectState>,
  now: Date = new Date(),
): ProjectState {
  const ts = isoSeconds(now);
  return {
    version: 1,
    merged: [],
    rejected: [],
    names: {},
    category_decisions: {},
    post_decisions: {},
    brand: null,
    created_at: ts,
    updated_at: ts,
    ...init,
  };
}

export function saveProject(state: ProjectState, now: Date = new Date()): string {
  return JSON.stringify({ ...state, updated_at: isoSeconds(now) }, null, 2);
}

function fail(msg: string): never {
  throw new CoreError("project_invalid", `invalid project file: ${msg}`);
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** A field only when the object itself has it, never one inherited from its prototype. */
function own(o: Obj, key: string): unknown {
  return Object.hasOwn(o, key) ? o[key] : undefined;
}

const CATEGORY_KEY_RE = /^-?\d{1,9}$/;
const isString = (x: unknown): x is string => typeof x === "string";
const isDecision = (x: unknown): x is Decision => x === "keep" || x === "delete";
const isInt = (x: unknown): x is number => Number.isSafeInteger(x);
const isFiniteNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A plain record whose own keys all pass `key` and own values all pass `value`, copied key by key. */
function record<T>(v: unknown, key: (k: string) => boolean, value: (x: unknown) => x is T, name: string): Record<string, T> {
  if (!isObj(v)) fail(name);
  const out: Record<string, T> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!key(k) || !value(x)) fail(name);
    out[k] = x;
  }
  return out;
}

const isCategoryKey = (k: string) => CATEGORY_KEY_RE.test(k);

/** Parse and validate a project file. Throws `CoreError("project_invalid")` on anything unexpected. */
export function loadProject(json: string): ProjectState {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    fail("not JSON");
  }
  if (!isObj(v)) fail("not an object");
  const version = own(v, "version");
  if (version !== 1) fail(`unsupported version ${String(version)}`);
  const a = own(v, "archive");
  if (!isObj(a)) fail("archive");
  const fingerprint = own(a, "fingerprint");
  const postCount = own(a, "post_count");
  const accountId = own(a, "account_id");
  const username = own(a, "username");
  if (!isString(fingerprint) || !isInt(postCount) || postCount < 0) fail("archive");
  if (accountId != null && !isXId(accountId)) fail("archive account_id");
  if (username != null && !isXHandle(username)) fail("archive username");
  const k = own(v, "k");
  const tau = own(v, "tau");
  const delta = own(v, "delta");
  if (!isInt(k) || k < 1 || !isFiniteNumber(tau) || !isFiniteNumber(delta)) fail("k/tau/delta");
  const merged = own(v, "merged");
  if (!Array.isArray(merged) || !merged.every((g) => Array.isArray(g) && g.every(isInt))) fail("merged");
  const rejected = own(v, "rejected");
  if (!Array.isArray(rejected) || !rejected.every(isInt)) fail("rejected");
  const brand = own(v, "brand");
  if (brand != null && !(isObj(brand) && isString(own(brand, "description")))) fail("brand");
  const createdAt = own(v, "created_at");
  const updatedAt = own(v, "updated_at");
  if (!isString(createdAt) || !isString(updatedAt)) fail("timestamps");
  return {
    version: 1,
    archive: {
      fingerprint,
      post_count: postCount,
      account_id: accountId ?? null,
      username: username ?? null,
    },
    k,
    tau,
    delta,
    merged: merged as number[][],
    rejected: rejected as number[],
    names: record(own(v, "names"), isCategoryKey, isString, "names"),
    category_decisions: record(own(v, "category_decisions"), isCategoryKey, isDecision, "category_decisions"),
    post_decisions: record(own(v, "post_decisions"), isXId, isDecision, "post_decisions"),
    brand: isObj(brand) ? { description: own(brand, "description") as string } : null,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

/** Whether a loaded project belongs to the given archive's posts. */
export function projectMatches(state: ProjectState, posts: readonly Pick<Post, "id">[]): boolean {
  return state.archive.post_count === posts.length && state.archive.fingerprint === archiveFingerprint(posts);
}

/**
 * Apply merges to a category assignment: every id in a group becomes the group's first id.
 * Returns a new array; -1 stays -1.
 */
export function applyMerges(categories: ArrayLike<number>, merged: readonly number[][]): Int32Array {
  const target = new Map<number, number>();
  for (const group of merged) for (const c of group.slice(1)) target.set(c, group[0]!);
  return Int32Array.from({ length: categories.length }, (_, i) => {
    const c = categories[i]!;
    return target.get(c) ?? c;
  });
}

/**
 * Final delete set: posts whose primary category is marked delete, plus per-post overrides.
 * @param primary primary category per post (same order as `posts`)
 */
export function selectedForDeletion(
  posts: readonly Pick<Post, "id">[],
  primary: ArrayLike<number>,
  state: Pick<ProjectState, "category_decisions" | "post_decisions">,
): string[] {
  const out: string[] = [];
  posts.forEach((p, i) => {
    const override = state.post_decisions[p.id];
    const byCategory = state.category_decisions[String(primary[i])];
    if ((override ?? byCategory) === "delete") out.push(p.id);
  });
  return out;
}
