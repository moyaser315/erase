// Project file, version 2 (contracts: "Project file v2"). Python and TypeScript read and write
// the same bytes: fixed key order, sorted record keys, 2-space indent, UTF-8, a final newline.
// Version 1 files from either side (the prototype's and this module's earlier layout) are read
// as version 2.
import { CoreError } from "./errors.ts";
import type { Post } from "./types.ts";
import { codePointLength, compareCodePoints, compareIds, isoSeconds, isNumericId } from "./util.ts";
import { isLine, isWellFormed, labelDescription, labelName } from "./validation.ts";
import {
  CONFIDENCES,
  NO_TOPIC,
  RELEVANCES,
  type Category,
  type Confidence,
  type LabelSource,
  type NamedGroup,
  type PostLabel,
  type Relevance,
  type Taxonomy,
} from "./llm/types.ts";

// The AI label and taxonomy types are defined once, in `llm/types.ts`, and re-exported here.
export { CONFIDENCES, NO_TOPIC, RELEVANCES };
export type { Category, Confidence, LabelSource, NamedGroup, PostLabel, Relevance, Taxonomy };

/** The user's decision for a post or a category. */
export type Mark = "keep" | "delete";
/** Former name of `Mark`. */
export type Decision = Mark;

export const LABEL_SOURCES: readonly LabelSource[] = ["rule", "llm", "unclassified"];
/** Codes a label's `error` may hold: why the AI provider could not label a post. */
export const LABEL_ERROR_CODES: readonly string[] = [
  "llm_not_configured",
  "llm_base_url_invalid",
  "llm_key_missing",
  "llm_unavailable",
  "llm_auth_failed",
  "llm_model_not_found",
  "llm_rate_limited",
  "llm_timeout",
  "llm_request_failed",
  "llm_output_invalid",
  "llm_post_missing",
];

export const PROJECT_VERSION = 2;
/** Largest project file `loadProject` reads, in UTF-16 units of the text. */
export const MAX_PROJECT_CHARS = 256 * 1024 * 1024;

// Format limits shared with Python (`schemas/review.py`).
const MAX_ID = 999_999_999;
const MAX_POSTS = 1_000_000;
const MAX_CATEGORIES = 200;
const MAX_GROUPS = 200;
const MAX_KEYED = 10_000;
const MAX_LABEL_CATEGORIES = 2;
const MIN_NONZERO_THRESHOLD = 0.0001;
const INT_KEY_RE = /^(0|-?[1-9][0-9]{0,8})$/;
const ACCOUNT_RE = /^([0-9]{1,20})?$/;
const FINGERPRINT_RE = /^([0-9a-f]{16})?$/;
const TIMESTAMP_RE = /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)?$/;

/**
 * Review state saved to a project file. Records are null-prototype objects: category ids and
 * post ids are keys written as strings, category names are keys too (any name, even `__proto__`,
 * is safe). Field order is the file's key order.
 */
export interface ProjectState {
  version: 2;
  /** Archive the review belongs to, as the app saw it (empty in a browser). */
  archive_path: string;
  /** X account id of that archive, empty when unknown. */
  account_id: string;
  /** X handle of that archive, empty when unknown. */
  username: string;
  /** `archiveFingerprint` of the archive, empty when unknown. */
  fingerprint: string;
  post_count: number;
  /** Embedding client name the categories were computed with. */
  embedder: string;
  k: number;
  centered: boolean;
  /** Override of the scoring tau, null for the default. */
  tau: number | null;
  delta: number | null;
  /** Cluster category merges, source id to target id. */
  merges: Record<string, number>;
  /** User names per cluster category id. */
  renames: Record<string, string>;
  rejected: number[];
  /** Mark per cluster category id, -1 for no text. */
  category_marks: Record<string, Mark>;
  /** Mark per post id. Wins over every other mark and survives a change of k. */
  post_marks: Record<string, Mark>;
  /** Description of the account the user wants. */
  brand: string;
  /** AI provider preset name. The key is never saved. */
  llm_preset: string;
  llm_base_url: string;
  llm_model: string;
  /** What the account should be about, for relevance. */
  llm_focus: string;
  taxonomy: Taxonomy | null;
  /** AI label per post id. */
  labels: Record<string, PostLabel>;
  /** Mark per AI category name. */
  llm_category_marks: Record<string, Mark>;
  /** Mark per relevance level; AI category marks win over these. */
  relevance_marks: Partial<Record<Relevance, Mark>>;
  /** UTC `YYYY-MM-DDTHH:MM:SSZ`, or empty. */
  created_at: string;
  updated_at: string;
}

/** An empty record that has no prototype, so any key is just a key. */
export function nullRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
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

/** A new project: defaults for everything but `k`. Timestamps are set to `now`. */
export function newProject(init: Partial<ProjectState> & Pick<ProjectState, "k">, now: Date = new Date()): ProjectState {
  const ts = isoSeconds(now);
  return {
    version: 2,
    archive_path: "",
    account_id: "",
    username: "",
    fingerprint: "",
    post_count: 0,
    embedder: "",
    centered: true,
    tau: null,
    delta: null,
    merges: nullRecord(),
    renames: nullRecord(),
    rejected: [],
    category_marks: nullRecord(),
    post_marks: nullRecord(),
    brand: "",
    llm_preset: "",
    llm_base_url: "",
    llm_model: "",
    llm_focus: "",
    taxonomy: null,
    labels: nullRecord(),
    llm_category_marks: nullRecord(),
    relevance_marks: {},
    created_at: ts,
    updated_at: ts,
    ...init,
  };
}

/** Set `updated_at`. Saving never does it, so the same state always saves to the same bytes. */
export function touchProject(state: ProjectState, now: Date = new Date()): void {
  state.updated_at = isoSeconds(now);
}

// --- writing ---------------------------------------------------------------------------------

class Entries {
  readonly entries: Array<[string, Json]>;
  constructor(entries: Array<[string, Json]>) {
    this.entries = entries;
  }
}
type Json = null | boolean | number | string | Json[] | Entries;

function write(v: Json, depth: number): string {
  if (v instanceof Entries) {
    if (v.entries.length === 0) return "{}";
    const pad = "  ".repeat(depth + 1);
    const items = v.entries.map(([k, x]) => `${pad}${JSON.stringify(k)}: ${write(x, depth + 1)}`);
    return `{\n${items.join(",\n")}\n${"  ".repeat(depth)}}`;
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    const pad = "  ".repeat(depth + 1);
    return `[\n${v.map((x) => pad + write(x, depth + 1)).join(",\n")}\n${"  ".repeat(depth)}]`;
  }
  return JSON.stringify(v);
}

function keyed<T>(rec: Record<string, T>, order: (a: string, b: string) => number, value: (x: T) => Json): Entries {
  return new Entries(
    Object.keys(rec)
      .sort(order)
      .map((k) => [k, value(rec[k]!)]),
  );
}

const byNumber = (a: string, b: string) => Number(a) - Number(b);
const plain = <T extends Json>(x: T): Json => x;

function taxonomyJson(t: Taxonomy): Json {
  return new Entries([
    [
      "categories",
      t.categories.map(
        (c) =>
          new Entries([
            ["name", c.name],
            ["description", c.description],
            ["group_ids", c.group_ids],
            ["builtin", c.builtin],
          ]),
      ),
    ],
    [
      "groups",
      t.groups.map(
        (g) =>
          new Entries([
            ["id", g.id],
            ["size", g.size],
            ["name", g.name],
            ["description", g.description],
            ["coherent", g.coherent],
          ]),
      ),
    ],
    ["provider", t.provider],
    ["model", t.model],
  ]);
}

function labelJson(l: PostLabel): Json {
  return new Entries([
    ["categories", l.categories],
    ["has_topic", l.has_topic],
    ["relevance", l.relevance],
    ["confidence", l.confidence],
    ["source", l.source],
    ["error", l.error],
  ]);
}

/** The project file text: the same bytes the Python prototype writes for the same state. */
export function saveProject(state: ProjectState): string {
  const relevance = new Entries(
    Object.keys(state.relevance_marks)
      .sort(compareCodePoints)
      .map((k) => [k, state.relevance_marks[k as Relevance]!]),
  );
  const doc = new Entries([
    ["version", state.version],
    ["archive_path", state.archive_path],
    ["account_id", state.account_id],
    ["username", state.username],
    ["fingerprint", state.fingerprint],
    ["post_count", state.post_count],
    ["embedder", state.embedder],
    ["k", state.k],
    ["centered", state.centered],
    ["tau", state.tau],
    ["delta", state.delta],
    ["merges", keyed(state.merges, byNumber, plain)],
    ["renames", keyed(state.renames, byNumber, plain)],
    ["rejected", state.rejected],
    ["category_marks", keyed(state.category_marks, byNumber, plain)],
    ["post_marks", keyed(state.post_marks, compareIds, plain)],
    ["brand", state.brand],
    ["llm_preset", state.llm_preset],
    ["llm_base_url", state.llm_base_url],
    ["llm_model", state.llm_model],
    ["llm_focus", state.llm_focus],
    ["taxonomy", state.taxonomy === null ? null : taxonomyJson(state.taxonomy)],
    ["labels", keyed(state.labels, compareIds, labelJson)],
    ["llm_category_marks", keyed(state.llm_category_marks, compareCodePoints, plain)],
    ["relevance_marks", relevance],
    ["created_at", state.created_at],
    ["updated_at", state.updated_at],
  ]);
  return write(doc, 0) + "\n";
}

// --- reading ---------------------------------------------------------------------------------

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

/** The value, or `fallback` when the key was missing (a present `null` is not missing). */
const orDefault = <T>(x: unknown, fallback: T): unknown => (x === undefined ? fallback : x);
const isString = (x: unknown): x is string => typeof x === "string" && isWellFormed(x);
const isMark = (x: unknown): x is Mark => x === "keep" || x === "delete";
const isInt = (x: unknown): x is number => Number.isSafeInteger(x);
const isCategoryId = (x: unknown): x is number => isInt(x) && Math.abs(x) <= MAX_ID;
const isBool = (x: unknown): x is boolean => typeof x === "boolean";
const isOneOf =
  <T extends string>(set: readonly T[]) =>
  (x: unknown): x is T =>
    typeof x === "string" && (set as readonly string[]).includes(x);

/** The field when present, else `fallback`; `check` must accept whatever is there. */
function field<T>(o: Obj, key: string, check: (x: unknown) => x is T, fallback: T): T {
  const v = own(o, key);
  if (v === undefined) return fallback;
  if (!check(v)) fail(key);
  return v;
}

/** A plain record copied key by key into a null-prototype one. */
function record<T>(
  o: Obj,
  name: string,
  max: number,
  key: (k: string) => string | null,
  value: (x: unknown) => T | null,
): Record<string, T> {
  const v = own(o, name);
  const out = nullRecord<T>();
  if (v === undefined) return out;
  if (!isObj(v)) fail(name);
  const keys = Object.keys(v);
  if (keys.length > max) fail(name);
  for (const k of keys) {
    const kk = key(k);
    const x = value(v[k]);
    if (kk === null || x === null) fail(name);
    out[kk] = x;
  }
  return out;
}

const intKey = (k: string) => (INT_KEY_RE.test(k) ? k : null);
const idKey = (k: string) => (isNumericId(k) ? k : null);
const mark = (x: unknown) => (isMark(x) ? x : null);
const categoryId = (x: unknown) => (isCategoryId(x) ? x : null);
const name = (x: unknown) => labelName(x);

function threshold(o: Obj, key: string): number | null {
  const v = own(o, key);
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) fail(key);
  // At most 6 decimals and 0 or at least 0.0001, so Python and JavaScript print the same digits.
  if (Number(v.toFixed(6)) !== v || (v !== 0 && v < MIN_NONZERO_THRESHOLD)) fail(key);
  return v;
}

function line(o: Obj, key: string, max: number): string {
  const v = own(o, key);
  if (v === undefined) return "";
  if (!isLine(v, max)) fail(key);
  return v;
}

function pattern(o: Obj, key: string, re: RegExp): string {
  const v = own(o, key);
  if (v === undefined) return "";
  if (!isString(v) || !re.test(v)) fail(key);
  return v;
}

function list<T>(v: unknown, label: string, max: number, item: (x: unknown) => T | null): T[] {
  if (!Array.isArray(v) || v.length > max) fail(label);
  return v.map((x) => {
    const r = item(x);
    if (r === null) fail(label);
    return r;
  });
}

function parseTaxonomy(v: unknown): Taxonomy | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) fail("taxonomy");
  const categories = list(own(v, "categories"), "taxonomy categories", MAX_CATEGORIES, (c) => {
    if (!isObj(c)) return null;
    const n = labelName(own(c, "name"));
    const d = labelDescription(own(c, "description"));
    const ids = orDefault(own(c, "group_ids"), []);
    const builtin = orDefault(own(c, "builtin"), false);
    if (n === null || d === null || !isBool(builtin)) return null;
    return { name: n, description: d, group_ids: list(ids, "taxonomy group_ids", MAX_GROUPS, categoryId), builtin };
  });
  const groups = list(orDefault(own(v, "groups"), []), "taxonomy groups", MAX_GROUPS, (g) => {
    if (!isObj(g)) return null;
    const id = own(g, "id");
    const size = own(g, "size");
    const n = labelName(own(g, "name"));
    const d = labelDescription(own(g, "description"));
    const coherent = own(g, "coherent");
    if (!isInt(id) || id < 0 || id > MAX_ID || !isInt(size) || size < 0 || size > MAX_POSTS) return null;
    if (n === null || d === null || !isBool(coherent)) return null;
    return { id, size, name: n, description: d, coherent };
  });
  const provider = orDefault(own(v, "provider"), "");
  const model = orDefault(own(v, "model"), "");
  for (const s of [provider, model]) if (!isString(s) || codePointLength(s) > 200) fail("taxonomy");
  return { categories, groups, provider: provider as string, model: model as string };
}

function parseLabel(v: unknown): PostLabel | null {
  if (!isObj(v)) return null;
  const categories = own(v, "categories");
  const hasTopic = own(v, "has_topic");
  const source = own(v, "source");
  const relevance = own(v, "relevance") ?? null;
  const confidence = own(v, "confidence") ?? null;
  const error = own(v, "error") ?? null;
  if (!Array.isArray(categories) || categories.length > MAX_LABEL_CATEGORIES) return null;
  const names = categories.map(labelName);
  if (names.includes(null) || !isBool(hasTopic) || !isOneOf(LABEL_SOURCES)(source)) return null;
  if (relevance !== null && !isOneOf(RELEVANCES)(relevance)) return null;
  if (confidence !== null && !isOneOf(CONFIDENCES)(confidence)) return null;
  if (error !== null && !isOneOf(LABEL_ERROR_CODES)(error)) return null;
  return { categories: names as string[], has_topic: hasTopic, relevance, confidence, source, error };
}

/**
 * Version 1 files become version 2: the prototype's (same keys, fewer of them) and this
 * module's earlier layout (an `archive` block, merged groups, names and decisions).
 */
function upgrade(v: Obj): Obj {
  const archive = own(v, "archive");
  if (archive === undefined) return v;
  const merged = own(v, "merged") ?? [];
  const brand = own(v, "brand");
  if (!isObj(archive) || !Array.isArray(merged) || !merged.every(Array.isArray)) fail("not a version 1 project file");
  const merges = nullRecord<unknown>();
  for (const group of merged as unknown[][]) for (const c of group.slice(1)) merges[String(c)] = group[0];
  const out: Obj = {
    account_id: own(archive, "account_id") ?? "",
    username: own(archive, "username") ?? "",
    fingerprint: own(archive, "fingerprint") ?? "",
    post_count: own(archive, "post_count") ?? 0,
    merges,
    renames: own(v, "names") ?? {},
    category_marks: own(v, "category_decisions") ?? {},
    post_marks: own(v, "post_decisions") ?? {},
    brand: isObj(brand) ? (own(brand, "description") ?? "") : "",
  };
  for (const key of ["k", "tau", "delta", "rejected", "created_at", "updated_at"]) {
    const x = own(v, key);
    if (x !== undefined) out[key] = x;
  }
  return out;
}

/** Parse and validate a project file. Throws `CoreError("project_invalid")` on anything unexpected. */
export function loadProject(json: string): ProjectState {
  if (json.length > MAX_PROJECT_CHARS) fail("too large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    fail("not JSON");
  }
  if (!isObj(parsed)) fail("not an object");
  const version = own(parsed, "version");
  if (version !== 1 && version !== 2) fail(`unsupported version ${String(version)}`);
  const v = version === 1 ? upgrade(parsed) : parsed;
  const k = own(v, "k");
  if (!isInt(k) || k < 1 || k > 10_000) fail("k");
  const accountId = pattern(v, "account_id", ACCOUNT_RE);
  const username = pattern(v, "username", /^([A-Za-z0-9_]{1,15})?$/);
  const postCount = field(v, "post_count", isInt, 0);
  if (postCount < 0 || postCount > 100_000_000) fail("post_count");
  const relevanceRaw = orDefault(own(v, "relevance_marks"), {});
  if (!isObj(relevanceRaw)) fail("relevance_marks");
  const relevance_marks: Partial<Record<Relevance, Mark>> = {};
  for (const key of Object.keys(relevanceRaw)) {
    const x = relevanceRaw[key];
    if (!isOneOf(RELEVANCES)(key) || !isMark(x)) fail("relevance_marks");
    relevance_marks[key] = x;
  }
  const rejected = list(orDefault(own(v, "rejected"), []), "rejected", MAX_KEYED, categoryId);
  const labels = record(v, "labels", MAX_POSTS, idKey, parseLabel);
  const taxonomy = parseTaxonomy(own(v, "taxonomy"));
  const llm_category_marks = record(v, "llm_category_marks", MAX_CATEGORIES, labelName, mark);
  return {
    version: 2,
    archive_path: line(v, "archive_path", 4096),
    account_id: accountId,
    username,
    fingerprint: pattern(v, "fingerprint", FINGERPRINT_RE),
    post_count: postCount,
    embedder: line(v, "embedder", 100),
    k,
    centered: field(v, "centered", isBool, true),
    tau: threshold(v, "tau"),
    delta: threshold(v, "delta"),
    merges: record(v, "merges", MAX_KEYED, intKey, categoryId),
    renames: record(v, "renames", MAX_KEYED, intKey, name),
    rejected,
    category_marks: record(v, "category_marks", MAX_KEYED, intKey, mark),
    post_marks: record(v, "post_marks", MAX_POSTS, idKey, mark),
    brand: line(v, "brand", 2000),
    llm_preset: line(v, "llm_preset", 100),
    llm_base_url: line(v, "llm_base_url", 2000),
    llm_model: line(v, "llm_model", 200),
    llm_focus: line(v, "llm_focus", 2000),
    taxonomy,
    labels,
    llm_category_marks,
    relevance_marks,
    created_at: pattern(v, "created_at", TIMESTAMP_RE),
    updated_at: pattern(v, "updated_at", TIMESTAMP_RE),
  };
}

/** Whether a loaded project belongs to the given archive's posts. */
export function projectMatches(state: ProjectState, posts: readonly Pick<Post, "id">[]): boolean {
  return (
    state.fingerprint !== "" && state.post_count === posts.length && state.fingerprint === archiveFingerprint(posts)
  );
}

/**
 * Apply merges to a category assignment: every category becomes the root of its merge chain
 * (source to target). A cycle stops where it closes. Returns a new array; ids without a merge,
 * `-1` included, stay.
 */
export function applyMerges(categories: ArrayLike<number>, merges: Readonly<Record<string, number>>): Int32Array {
  const root = (c: number): number => {
    const seen = new Set<number>();
    while (Object.hasOwn(merges, c) && !seen.has(c)) {
      seen.add(c);
      c = merges[c]!;
    }
    return c;
  };
  return Int32Array.from({ length: categories.length }, (_, i) => root(categories[i]!));
}
