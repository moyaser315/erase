// What a run will do and cost, from the selection, the archive and the queue left by earlier runs.
// Same numbers as the Python prototype for the same input. Prices and wording come from a `DeletionPricing`
// (each source supplies its own).

import { CoreError } from "../errors.ts";
import type { PostKind } from "../types.ts";
import type { SourceArchive } from "../sources/types.ts";
import { round6 } from "../util.ts";
import type { DeletionQueue } from "./queue.ts";
import type {
  ArchiveView,
  DeleteMethod,
  DeleteSelection,
  QueueEntry,
  QueueState,
  RequestKind,
  RequestRecord,
} from "./types.ts";

const FINISHED: ReadonlySet<QueueState> = new Set(["done", "gone"]);

/** What the next run still has to do. */
export interface DeletionCounts {
  posts: number;
  replies: number;
  reposts: number;
  /** Reposts whose source id is still unknown. */
  repostsToLookUp: number;
  /** Selected posts already in `deleted-tweets.js`. */
  skippedDeleted: number;
  /** Selected posts done or gone in an earlier run. */
  alreadyFinished: number;
}

export interface DeletionEstimate {
  method: DeleteMethod;
  counts: DeletionCounts;
  /** Requests per endpoint. */
  requests: Partial<Record<RequestKind, number>>;
  /** Price per request; for lookups, per post returned. */
  unitPrices: Partial<Record<RequestKind, number>>;
  /** Cost when no lookup returns a billed post. */
  costLowUsd: number;
  /** Cost when every repost lookup returns a billed post. */
  costHighUsd: number;
  /** Date the prices were checked on the platform's pricing page. */
  pricesVerified: string;
  pricingUrl: string;
  /** Time the rate limits need, in seconds. */
  durationS: number;
}

/** One line of the dry run. */
export interface PlannedStep {
  id: string;
  kind: PostKind;
  /** The post's text from the archive, to show as plain text. */
  text: string;
  action: string;
}

export interface DeletionPlan {
  estimate: DeletionEstimate;
  steps: PlannedStep[];
}

export interface FailedPost {
  id: string;
  kind: PostKind;
  text: string;
  error: string | null;
}

/** Progress shown while and after a run. */
export interface DeletionStatus {
  counts: Record<QueueState, number>;
  spentUsd: number;
  timeLeftS: number;
  failed: FailedPost[];
}

/** The archive as the deleter needs it. */
export function archiveView(archive: SourceArchive): ArchiveView {
  return {
    accountId: archive.account?.id ?? null,
    username: archive.account?.handle ?? null,
    posts: new Map(archive.posts.map((p) => [p.id, { kind: p.kind, text: p.text }])),
    deletedIds: new Set(archive.deleted.map((p) => p.id)),
  };
}

/** The phrase a real run needs typed, for `n` posts still to do. Exactly this text, even for 1. */
export function confirmationPhrase(n: number): string {
  return `delete ${n} posts`;
}

/**
 * Fingerprint of the account and the selected ids (hex SHA-256 of `account_id\n` + sorted ids joined by
 * commas). Taken when the phrase is typed and checked at start, so the phrase binds to the exact selection.
 */
export async function selectionHash(selection: DeleteSelection): Promise<string> {
  const ids = selection.items.map((i) => i.id).sort();
  const text = `${selection.account_id ?? ""}\n${ids.join(",")}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The selection must be for this archive's account and name only posts in it, with the archive's kinds. */
export function checkSelection(selection: DeleteSelection, view: ArchiveView): void {
  const mismatch = (): CoreError =>
    new CoreError("delete_selection_mismatch", "the selection does not belong to this archive");
  if (view.accountId === null || view.accountId === "" || selection.account_id !== view.accountId) throw mismatch();
  for (const item of selection.items) {
    const post = view.posts.get(item.id);
    if (post === undefined && !view.deletedIds.has(item.id)) throw mismatch();
    if (post !== undefined && post.kind !== item.kind) throw mismatch();
  }
}

/** A repost whose source post is still unknown. */
export function needsLookup(entry: QueueEntry | undefined): boolean {
  return entry === undefined || (entry.source_id === null && !entry.looked_up);
}

interface Split {
  todo: Array<{ id: string; kind: PostKind; text: string; entry: QueueEntry | undefined }>;
  skipped: number;
  finished: number;
}

/** Selected posts still to do, how many are already in `deleted-tweets.js`, how many earlier runs finished. */
function split(selection: DeleteSelection, view: ArchiveView, entries: readonly QueueEntry[]): Split {
  const states = new Map(entries.map((e) => [e.id, e]));
  const out: Split = { todo: [], skipped: 0, finished: 0 };
  for (const item of selection.items) {
    const entry = states.get(item.id);
    const post = view.posts.get(item.id);
    if (post === undefined) out.skipped += 1;
    else if (entry !== undefined && FINISHED.has(entry.state)) out.finished += 1;
    else if (entry === undefined || entry.state === "pending") out.todo.push({ id: item.id, ...post, entry });
  }
  return out;
}

/** What the next run has to do, given the queue left by earlier runs. Failed entries wait for a retry. */
export function countDeletions(
  selection: DeleteSelection,
  view: ArchiveView,
  entries: readonly QueueEntry[],
): DeletionCounts {
  const { todo, skipped, finished } = split(selection, view, entries);
  const of = (kind: PostKind): number => todo.filter((t) => t.kind === kind).length;
  return {
    posts: of("post"),
    replies: of("reply"),
    reposts: of("repost"),
    repostsToLookUp: todo.filter((t) => t.kind === "repost" && needsLookup(t.entry)).length,
    skippedDeleted: skipped,
    alreadyFinished: finished,
  };
}

export function totalDeletions(counts: DeletionCounts): number {
  return counts.posts + counts.replies + counts.reposts;
}

/** What a method charges and how it words each step; one per source and method. */
export interface DeletionPricing {
  /** Requests, cost range and time for these counts. */
  estimate(counts: DeletionCounts): DeletionEstimate;
  /** The request(s) a real run would send for one post, as plain text for the dry run. `{id}` is replaced. */
  describe(kind: PostKind, entry: QueueEntry | undefined): string;
  /** Cost of one logged request. */
  costOf(record: RequestRecord): number;
}

/** Dry run: the estimate and, in order, each post with its text and the requests a real run would send. Sends nothing. */
export function planDeletion(
  selection: DeleteSelection,
  view: ArchiveView,
  entries: readonly QueueEntry[],
  pricing: DeletionPricing,
): DeletionPlan {
  const { todo } = split(selection, view, entries);
  const steps = todo.map((t) => ({
    id: t.id,
    kind: t.kind,
    text: t.text,
    action: pricing.describe(t.kind, t.entry).replace("{id}", t.id),
  }));
  return { estimate: pricing.estimate(countDeletions(selection, view, entries)), steps };
}

/** Approximate cost of the successful requests in the log. */
export function spentUsd(records: readonly RequestRecord[], pricing: Pick<DeletionPricing, "costOf">): number {
  let total = 0;
  for (const r of records) total += pricing.costOf(r);
  return total;
}

/** Done, gone, failed and remaining for the selection, approximate spend so far, time left. */
export function deletionStatus(
  selection: DeleteSelection,
  view: ArchiveView,
  queue: DeletionQueue,
  pricing: DeletionPricing,
): DeletionStatus {
  const entries = queue.entries();
  const states = new Map(entries.map((e) => [e.id, e]));
  const counts: Record<QueueState, number> = { pending: 0, done: 0, gone: 0, failed: 0 };
  const failed: FailedPost[] = [];
  for (const item of selection.items) {
    const post = view.posts.get(item.id);
    if (post === undefined) continue;
    const entry = states.get(item.id);
    counts[entry?.state ?? "pending"] += 1;
    if (entry?.state === "failed") failed.push({ id: item.id, kind: post.kind, text: post.text, error: entry.error });
  }
  const left = pricing.estimate(countDeletions(selection, view, entries));
  return { counts, spentUsd: round6(spentUsd(queue.requests(), pricing)), timeLeftS: left.durationS, failed };
}

/** Puts the selection's failed posts back to pending; returns how many. Refused while a run holds the lock. */
export async function retryFailed(selection: DeleteSelection, queue: DeletionQueue): Promise<number> {
  const selected = new Set(selection.items.map((i) => i.id));
  const taken = await queue.lock();
  try {
    const failed = queue.entries().filter((e) => e.state === "failed" && selected.has(e.id));
    for (const entry of failed) await queue.save({ ...entry, state: "pending", error: null });
    return failed.length;
  } finally {
    if (taken) await queue.unlock();
  }
}
