import { centerVectors, languageMeans, type Centering } from "./center.ts";
import { categoryTopics, topicLines, topicVectors, TOPICS } from "./topics.ts";
import {
  buildLinkage,
  checkLinkageSize,
  clusterSample,
  cutAll,
  DEFAULT_CLUSTER_CAP,
  type DistancePrecision,
} from "./cluster.ts";
import type { Embedder } from "./embed/index.ts";
import { labelCategories } from "./label.ts";
import { DEFAULTS } from "./resources.ts";
import {
  brandAlignment,
  computeCentroids,
  nearestCategory,
  primaryOf,
  scoreVectors,
  type BrandAlignment,
  type Centroids,
} from "./score.ts";
import { CoreError } from "./errors.ts";
import type { SourceRegistry } from "./sources/registry.ts";
import type { ArchiveInput, ArchiveLimits, SourceArchive, SourceId } from "./sources/types.ts";
import type { Linkage, ScoreList } from "./types.ts";

export type Stage = "parse" | "embed" | "cluster" | "label" | "score" | "done";

export interface ProgressEvent {
  stage: Stage;
  done: number;
  total: number;
}

export interface CategorizeOptions {
  /** Number of categories (5–40 in the UI). Default `k_default`. */
  k?: number;
  rejected?: Iterable<number>;
  tau?: number;
  delta?: number;
  topTerms?: number;
}

export interface AnalyzeOptions extends CategorizeOptions {
  embedder: Embedder;
  /** Distance matrix storage. Default float32. */
  precision?: DistancePrecision;
  /** Most bytes clustering may allocate; see `BuildLinkageOptions.maxBytes`. */
  maxClusterBytes?: number;
  /** Most posts Ward runs on (default `cluster_sample_cap`); the rest join the nearest cluster. */
  clusterCap?: number;
  /** Caps on reading the archive input; see `ArchiveLimits`. */
  limits?: ArchiveLimits;
  /** The known sources; needed when the input is not already a parsed archive. */
  sources?: SourceRegistry;
  /** Which source reads the input; detected from the file names when absent. */
  sourceId?: SourceId;
  /** Language centering (spec §3b). Default true; turn off only to compare with raw vectors. */
  center?: boolean;
  onProgress?: (event: ProgressEvent) => void;
  signal?: AbortSignal;
}

/** Everything that doesn't depend on k. */
export interface EmbeddedArchive {
  archive: SourceArchive;
  modelId: string;
  dim: number;
  /** Index into `archive.posts` of each embedded post (lang_class != "none"), in post order. */
  embeddedIndex: number[];
  embeddedIds: string[];
  /** Raw model output, row-major, one row per embedded post (used for brand alignment). */
  embeddings: Float32Array;
  /** Per-language means; null when centering is off. */
  centering: Centering | null;
  /**
   * Vectors used for clustering, centroids and scoring: language-centered and normalized
   * (float64), or the raw embeddings when centering is off.
   */
  vectors: Float64Array;
  /** Merge tree over `vectors` (only the `sample` rows when set). */
  linkage: Linkage;
  /** Embedded rows the tree covers, ascending; absent or null when it covers every row. */
  sample?: Int32Array | null;
  /** Built-in topic vectors (`TOPICS` order, row-major, unit length), for naming categories. */
  topicVectors: Float64Array;
}

export interface Categorization {
  k: number;
  /** Categories actually produced (fewer than k when merge heights tie). */
  count: number;
  /** Category per embedded post, 0..count-1. */
  categories: Int32Array;
  /** Category per post (`archive.posts` order), -1 for posts without text. */
  postCategories: Int32Array;
  /** Number of posts per category id. */
  sizes: number[];
  /** c-TF-IDF terms per category id. */
  labels: string[][];
  rejected: number[];
  centroids: Centroids;
  /** Multi-label scores per embedded post. */
  scores: ScoreList[];
  /** Built-in topic (index into `TOPICS`) per category id; -1 for an empty category. */
  topics: number[];
  /** Primary category per post (`archive.posts` order) after rejection; -1 for no text. */
  primary: Int32Array;
}

export interface Analysis extends EmbeddedArchive {
  categorization: Categorization;
}

/** Posts that get embedded and clustered (lang_class != "none"), as indices into `posts`. */
export function embeddableIndices(archive: SourceArchive): number[] {
  const out: number[] = [];
  archive.posts.forEach((p, i) => {
    if (p.lang_class !== "none") out.push(i);
  });
  return out;
}

/** Spread values for embedded posts to all posts, -1 elsewhere. */
function toPostOrder(base: EmbeddedArchive, values: ArrayLike<number>): Int32Array {
  const out = new Int32Array(base.archive.posts.length).fill(-1);
  base.embeddedIndex.forEach((postIdx, row) => {
    out[postIdx] = values[row]!;
  });
  return out;
}

/** Scores and primary categories for a fixed category assignment (use after rejecting). */
export function rescore(
  base: EmbeddedArchive,
  categories: Int32Array,
  options: Pick<CategorizeOptions, "rejected" | "tau" | "delta"> = {},
): Pick<Categorization, "centroids" | "scores" | "primary" | "rejected"> {
  const rejected = [...new Set(options.rejected ?? [])].sort((a, b) => a - b);
  const centroids = computeCentroids(base.vectors, base.dim, categories, rejected);
  const scores = scoreVectors(base.vectors, centroids, { tau: options.tau, delta: options.delta });
  return { centroids, scores, primary: toPostOrder(base, primaryOf(scores)), rejected };
}

/** Cut the tree at k, label and score. Cheap compared to embedding; use it for the slider. */
export function categorize(base: EmbeddedArchive, options: CategorizeOptions = {}): Categorization {
  const k = options.k ?? DEFAULTS.k_default;
  const categories =
    base.embeddedIndex.length > 0 ? cutAll(base.linkage, k, base.vectors, base.dim, base.sample) : new Int32Array(0);
  let count = 0;
  for (const c of categories) count = Math.max(count, c + 1);
  const sizes = new Array<number>(count).fill(0);
  for (const c of categories) sizes[c]!++;
  const texts = base.embeddedIndex.map((i) => base.archive.posts[i]!.clean_text);
  const labels = labelCategories(texts, categories, { topTerms: options.topTerms });
  const topics = categoryTopics(base.embeddings, base.dim, categories, base.topicVectors ?? new Float64Array(0));
  return {
    k,
    count,
    categories,
    postCategories: toPostOrder(base, categories),
    sizes,
    labels,
    topics,
    ...rescore(base, categories, options),
  };
}

function gatherRows(vectors: Float64Array, dim: number, rows: Int32Array): Float64Array {
  const out = new Float64Array(rows.length * dim);
  rows.forEach((row, i) => out.set(vectors.subarray(row * dim, (row + 1) * dim), i * dim));
  return out;
}

/** Embed the posts that have text and build the merge tree (on a sample above the cluster cap). */
export async function embedArchive(
  archive: SourceArchive,
  options: Pick<
    AnalyzeOptions,
    "embedder" | "precision" | "maxClusterBytes" | "clusterCap" | "center" | "onProgress" | "signal"
  >,
): Promise<EmbeddedArchive> {
  const { embedder, onProgress, signal } = options;
  const embeddedIndex = embeddableIndices(archive);
  const clusterOptions = { precision: options.precision, maxBytes: options.maxClusterBytes };
  // Fail before the slow embedding step when the tree would not fit.
  const sample = clusterSample(embeddedIndex.length, options.clusterCap ?? DEFAULT_CLUSTER_CAP);
  checkLinkageSize(sample ? sample.length : embeddedIndex.length, embedder.dim, clusterOptions);
  const texts = embeddedIndex.map((i) => archive.posts[i]!.clean_text);
  onProgress?.({ stage: "embed", done: 0, total: texts.length });
  const embeddings = await embedder.embed(texts, {
    kind: "passage",
    signal,
    onProgress: (done, total) => onProgress?.({ stage: "embed", done, total }),
  });
  signal?.throwIfAborted();
  // The built-in topics' example lines, embedded like posts (a few hundred short lines), to name categories.
  const lines = topicLines();
  const lineVectors = await embedder.embed(lines.texts, { kind: "passage", signal });
  signal?.throwIfAborted();
  onProgress?.({ stage: "cluster", done: 0, total: 1 });
  const langs = embeddedIndex.map((i) => archive.posts[i]!.lang_class);
  const centering = options.center === false ? null : languageMeans(embeddings, embedder.dim, langs);
  const vectors = centering ? centerVectors(embeddings, embedder.dim, langs, centering) : Float64Array.from(embeddings);
  const linkage = buildLinkage(sample ? gatherRows(vectors, embedder.dim, sample) : vectors, embedder.dim, clusterOptions);
  onProgress?.({ stage: "cluster", done: 1, total: 1 });
  return {
    archive,
    modelId: embedder.modelId,
    dim: embedder.dim,
    embeddedIndex,
    embeddedIds: embeddedIndex.map((i) => archive.posts[i]!.id),
    embeddings,
    centering,
    vectors,
    linkage,
    sample,
    topicVectors: topicVectors(lineVectors, embedder.dim, lines.owner, TOPICS.length),
  };
}

/** Parse → embed → cluster → label → score, with progress events. */
export async function analyze(input: ArchiveInput | SourceArchive, options: AnalyzeOptions): Promise<Analysis> {
  const { onProgress, signal } = options;
  onProgress?.({ stage: "parse", done: 0, total: 1 });
  let archive: SourceArchive;
  if (isArchive(input)) archive = input;
  else {
    if (options.sources === undefined) throw new CoreError("source_unknown", "no sources were given to read the archive with");
    archive = await options.sources.parse(input, {
      limits: options.limits,
      ...(options.sourceId === undefined ? {} : { sourceId: options.sourceId }),
    });
  }
  onProgress?.({ stage: "parse", done: 1, total: 1 });
  signal?.throwIfAborted();
  const base = await embedArchive(archive, options);
  signal?.throwIfAborted();
  onProgress?.({ stage: "label", done: 0, total: 1 });
  const categorization = categorize(base, options);
  onProgress?.({ stage: "score", done: 1, total: 1 });
  onProgress?.({ stage: "done", done: 1, total: 1 });
  return { ...base, categorization };
}

/**
 * Category of each like (nearest centroid), for likes vs posts. Like vectors are centered with
 * the mean of their own lang_class (or `"_global"`) when the analysis is centered.
 *
 * @param likeVectors raw embeddings of the like texts from `embeddableLikes`
 * @param likeLangClasses lang_class of each like text
 */
export function likeCategories(
  base: EmbeddedArchive,
  categorization: Pick<Categorization, "centroids">,
  likeVectors: Float32Array,
  likeLangClasses: readonly string[],
): Int32Array {
  const vectors = base.centering
    ? centerVectors(likeVectors, base.dim, likeLangClasses, base.centering)
    : likeVectors;
  return nearestCategory(vectors, categorization.centroids);
}

/** Brand alignment of every embedded post with a description (raw vectors on both sides). */
export async function alignBrand(
  base: EmbeddedArchive,
  embedder: Embedder,
  description: string,
): Promise<BrandAlignment> {
  const query = await embedder.embed([description], { kind: "query" });
  return brandAlignment(base.embeddings, query);
}

function isArchive(v: unknown): v is SourceArchive {
  return typeof v === "object" && v !== null && "posts" in v && "sourceId" in v;
}
