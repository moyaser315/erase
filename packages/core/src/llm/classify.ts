// Batched classification: the no-topic rule first, then the cache, then the model in batches with one fixed
// system prompt per taxonomy and focus. Posts the model leaves out are re-sent up to `maxRetries` times, then
// marked unclassified with a code.

import { CoreError, type CoreErrorCode } from "../errors.ts";
import type { SourceArchive } from "../sources/types.ts";
import type { Post } from "../types.ts";

/** The part of an archive the classifier reads. */
export type PostArchive = Pick<SourceArchive, "posts" | "account">;
import { copyLabel, lookup, type LabelCache } from "./cache.ts";
import type { LlmClient } from "./client.ts";
import { estimateRun, NO_PRICES } from "./estimate.ts";
import {
  batchMessage,
  classificationSystem,
  labelCacheKey,
} from "./prompts.ts";
import { hasTopic, noTopicLabel } from "./rules.ts";
import {
  labelBatchSchema,
  labelBatchValidator,
  type PostLabelReply,
} from "./schema.ts";
import type { LlmSettings } from "./settings.ts";
import {
  NO_TOPIC,
  type BatchOutcome,
  type ClassificationRun,
  type LlmConnection,
  type LlmEstimate,
  type LlmPrices,
  type LlmProgress,
  type PostItem,
  type PostLabel,
  type Taxonomy,
  type TopicRules,
} from "./types.ts";
import { mapPool, oneLine, pyLen, pyStrip, throwIfAborted, truncate } from "./util.ts";

/** A batch-level failure the next round retries. Anything else (unreachable, auth, rate limit) stops the run. */
const BATCH_ERRORS: ReadonlySet<CoreErrorCode> = new Set(["llm_output_invalid", "llm_timeout"]);

type ClassifySettings = Pick<
  LlmSettings,
  "batchSize" | "postChars" | "contextChars" | "maxRetries" | "charsPerToken" | "outputTokensPerPost"
>;

/** One text waiting for the model, and the posts that share it. */
interface Pending {
  postIds: string[];
  item: PostItem;
  key: string;
}

interface Triage {
  labels: Map<string, PostLabel>;
  rule: number;
  pending: Pending[];
}

export interface ClassifyContext {
  archive: PostArchive;
  taxonomy: Taxonomy;
  focus: string;
  rules: TopicRules;
  settings: ClassifySettings;
  cache: LabelCache;
}

/** The user's own post that a reply answers, when the archive has it. */
export function ownParent(post: Post, archive: PostArchive, byId: ReadonlyMap<string, Post>): Post | null {
  const username = archive.account?.handle;
  if (post.kind !== "reply" || post.reply_to_id === null || username === undefined || username === "") return null;
  if ((post.reply_to_handle ?? "").toLowerCase() !== username.toLowerCase()) return null;
  return byId.get(post.reply_to_id) ?? null;
}

/** A post as the model sees it, without its batch number, plus the parent of a self-reply. */
export function postItem(
  post: Post,
  archive: PostArchive,
  settings: Pick<LlmSettings, "postChars" | "contextChars">,
  byId: ReadonlyMap<string, Post> = indexPosts(archive),
): PostItem {
  const parent = ownParent(post, archive, byId);
  const context =
    parent !== null && settings.contextChars > 0 ? truncate(oneLine(parent.clean_text), settings.contextChars) : null;
  return { kind: post.kind, text: truncate(oneLine(post.clean_text), settings.postChars), context };
}

export function indexPosts(archive: PostArchive): Map<string, Post> {
  return new Map(archive.posts.map((p) => [p.id, p]));
}

async function triage(ctx: ClassifyContext, connection: LlmConnection, postIds: readonly string[]): Promise<Triage> {
  const byId = indexPosts(ctx.archive);
  const labels = new Map<string, PostLabel>();
  const keyed: Array<{ id: string; item: PostItem; key: string }> = [];
  let rule = 0;
  for (const id of postIds) {
    const post = byId.get(id);
    if (post === undefined) throw new CoreError("project_invalid", "a post id is not in the archive");
    if (!hasTopic(post, ctx.rules)) {
      labels.set(id, noTopicLabel());
      rule++;
      continue;
    }
    const item = postItem(post, ctx.archive, ctx.settings, byId);
    keyed.push({ id, item, key: labelCacheKey(item, ctx.taxonomy, ctx.focus, connection) });
  }
  const hits = await lookup(ctx.cache, [...new Set(keyed.map((k) => k.key))]);
  const pending = new Map<string, Pending>();
  for (const { id, item, key } of keyed) {
    const hit = hits.get(key);
    if (hit !== undefined) labels.set(id, copyLabel(hit));
    else {
      const existing = pending.get(key);
      if (existing === undefined) pending.set(key, { postIds: [id], item, key });
      else existing.postIds.push(id);
    }
  }
  return { labels, rule, pending: [...pending.values()] };
}

function batchesOf(pending: Pending[], size: number): Pending[][] {
  const out: Pending[][] = [];
  for (let i = 0; i < pending.length; i += size) out.push(pending.slice(i, i + size));
  return out;
}

/** What a run would send: posts the rule and the cache do not answer, in batches. */
export async function estimateClassification(
  ctx: ClassifyContext,
  connection: LlmConnection,
  postIds: readonly string[],
  prices: LlmPrices = NO_PRICES,
): Promise<LlmEstimate> {
  const { pending } = await triage(ctx, connection, postIds);
  const batches = batchesOf(pending, ctx.settings.batchSize);
  const postChars = pending.reduce((sum, p) => sum + pyLen(p.item.text) + pyLen(p.item.context ?? ""), 0);
  const jsonChars = batches.reduce((sum, b) => sum + pyLen(batchMessage(b.map((p) => p.item))), 0) - postChars;
  const system = classificationSystem(ctx.taxonomy, ctx.focus);
  return estimateRun(
    connection,
    {
      requests: batches.length,
      posts: pending.reduce((sum, p) => sum + p.postIds.length, 0),
      postChars,
      promptChars: batches.length * pyLen(system) + jsonChars,
      outputTokens: ctx.settings.outputTokensPerPost * pending.length,
    },
    ctx.settings,
    prices,
  );
}

export interface ClassifyOptions {
  onProgress?: (progress: LlmProgress) => void;
  signal?: AbortSignal;
  /** For tests: a clock in milliseconds. */
  now?: () => number;
}

/**
 * Labels every post: the no-topic rule first, then the cache, then the model in batches (at most
 * `client.connection.concurrency` at once). Finished batches are saved to the cache as they arrive, so a
 * cancelled or failed run keeps its work.
 */
export async function classifyPosts(
  ctx: ClassifyContext,
  client: LlmClient,
  postIds: readonly string[],
  options: ClassifyOptions = {},
): Promise<ClassificationRun> {
  const now = options.now ?? (() => performance.now());
  const started = now();
  throwIfAborted(options.signal);
  const triaged = await triage(ctx, client.connection, postIds);
  const labels = new Map(triaged.labels);
  let todo = triaged.pending;
  const system = classificationSystem(ctx.taxonomy, ctx.focus);
  const withRelevance = pyStrip(ctx.focus) !== "";
  const total = todo.reduce((sum, p) => sum + p.postIds.length, 0);
  let done = 0;
  let requests = 0;
  const errors = new Map<string, CoreErrorCode>();

  for (let round = 0; round <= ctx.settings.maxRetries && todo.length > 0; round++) {
    const batches = batchesOf(todo, ctx.settings.batchSize);
    const missing: Pending[] = [];
    await mapPool(
      batches,
      client.connection.concurrency,
      async (batch) => {
        const outcome = await labelBatch(batch, system, ctx.taxonomy, withRelevance, client, options.signal);
        requests++;
        await ctx.cache.setMany(outcome.labels);
        for (const p of batch) {
          const label = outcome.labels.get(p.key);
          if (label === undefined) {
            missing.push(p);
            errors.set(p.key, outcome.error ?? "llm_post_missing");
            continue;
          }
          // One copy per post: the user's edits change labels in place.
          for (const id of p.postIds) labels.set(id, copyLabel(label));
          done += p.postIds.length;
        }
        options.onProgress?.({ stage: "classify", done, total });
      },
      options.signal,
    );
    todo = missing;
  }
  for (const p of todo) {
    const unclassified: PostLabel = {
      categories: [],
      has_topic: true,
      relevance: null,
      confidence: null,
      source: "unclassified",
      error: errors.get(p.key) ?? "llm_post_missing",
    };
    for (const id of p.postIds) labels.set(id, { ...unclassified });
  }
  return {
    labels,
    rule: triaged.rule,
    cached: triaged.labels.size - triaged.rule,
    sent: total,
    requests,
    unclassified: todo.reduce((sum, p) => sum + p.postIds.length, 0),
    seconds: Math.round(((now() - started) / 1000) * 10) / 10,
  };
}

async function labelBatch(
  batch: Pending[],
  system: string,
  taxonomy: Taxonomy,
  withRelevance: boolean,
  client: LlmClient,
  signal?: AbortSignal,
): Promise<BatchOutcome> {
  const names = taxonomy.categories.map((c) => c.name);
  let reply;
  try {
    reply = await client.completeJson(
      system,
      batchMessage(batch.map((p) => p.item)),
      labelBatchSchema(batch.length, names, withRelevance),
      labelBatchValidator(withRelevance),
      { name: "PostLabels", ...(signal === undefined ? {} : { signal }) },
    );
  } catch (error) {
    if (error instanceof CoreError && BATCH_ERRORS.has(error.code)) return { labels: new Map(), error: error.code };
    throw error;
  }
  const byName = new Map(names.map((n) => [n.toLowerCase(), n]));
  const labels = new Map<string, PostLabel>();
  for (const item of reply.items) {
    if (item.id < 1 || item.id > batch.length) continue;
    const key = batch[item.id - 1]!.key;
    const label = toLabel(item, byName, withRelevance);
    if (label !== null && !labels.has(key)) labels.set(key, label);
  }
  return { labels, error: null };
}

/** Keeps known names only, at most two, and makes `has_topic` and `No topic` agree. */
export function toLabel(item: PostLabelReply, byName: ReadonlyMap<string, string>, withRelevance: boolean): PostLabel | null {
  const names: string[] = [];
  for (const raw of item.categories) {
    const name = byName.get(pyStrip(raw).toLowerCase());
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  const topical = names.filter((n) => n !== NO_TOPIC).slice(0, 2);
  const hasTopic = item.has_topic && topical.length > 0;
  if (item.has_topic && topical.length === 0 && names.length === 0) return null;
  return {
    categories: hasTopic ? topical : [NO_TOPIC],
    has_topic: hasTopic,
    relevance: withRelevance ? item.relevance : null,
    confidence: item.confidence,
    source: "llm",
    error: null,
  };
}
