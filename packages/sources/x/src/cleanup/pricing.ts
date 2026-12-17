// X API prices and wording for the generic estimate (core), plus runner and plan helpers with X settings.

import {
  ApiPacer,
  minIntervalS,
  countDeletions,
  deletionStatus,
  DeletionRunner,
  needsLookup,
  planDeletion,
  round6,
  spentUsd,
  totalDeletions,
  type ArchiveView,
  type Clock,
  type DeleteSelection,
  type DeletionCounts,
  type DeletionEstimate,
  type DeletionPlan,
  type DeletionPricing,
  type DeletionQueue,
  type DeletionStatus,
  type PostKind,
  type PreparedRun,
  type QueueEntry,
  type RequestRecord,
  type RunProgress,
} from "@erase/core";
import { ApiDeletionBackend } from "./backend.ts";
import type { XApiSettings } from "./settings.ts";
import type { XClient } from "./x-client.ts";

/**
 * Requests, cost range and time for the API method. The time follows the per-endpoint limits: each endpoint
 * has its own window and the runner interleaves them, so the busiest endpoint sets the time.
 */
export function estimateApi(counts: DeletionCounts, settings: XApiSettings): DeletionEstimate {
  const total = totalDeletions(counts);
  const requests: Record<"me" | "delete_post" | "lookup_reposts" | "unrepost", number> = {
    me: total > 0 ? 1 : 0,
    delete_post: counts.posts + counts.replies,
    lookup_reposts: Math.ceil(counts.repostsToLookUp / settings.lookupBatchSize),
    unrepost: counts.reposts,
  };
  const prices = {
    me: settings.meUsd,
    delete_post: settings.deleteUsd,
    lookup_reposts: settings.lookupUsdPerPost,
    unrepost: settings.unrepostUsd,
  };
  const low =
    prices.me * requests.me + prices.delete_post * requests.delete_post + prices.unrepost * requests.unrepost;
  return {
    method: "api",
    counts,
    requests,
    unitPrices: prices,
    costLowUsd: round6(low),
    costHighUsd: round6(low + settings.lookupUsdPerPost * counts.repostsToLookUp),
    pricesVerified: settings.pricesVerified,
    pricingUrl: settings.pricingUrl,
    durationS: Math.max(0, Math.max(...Object.values(requests)) - 1) * minIntervalS(settings),
  };
}

/** Cost of one logged request: only `ok` requests cost; lookups cost per post returned. */
export function requestCostUsd(record: RequestRecord, settings: XApiSettings): number {
  if (record.outcome !== "ok") return 0;
  switch (record.kind) {
    case "me":
      return settings.meUsd;
    case "delete_post":
      return settings.deleteUsd;
    case "unrepost":
      return settings.unrepostUsd;
    case "lookup_reposts":
      return record.billed_items * settings.lookupUsdPerPost;
    default:
      return 0;
  }
}

function actionFor(kind: PostKind, entry: QueueEntry | undefined): string {
  if (kind !== "repost") return "DELETE /2/tweets/{id}";
  const source = entry?.source_id ?? "<source id>";
  const unrepost = `DELETE /2/users/<your id>/retweets/${source}`;
  return needsLookup(entry) ? `GET /2/tweets?ids={id} (batched), then ${unrepost}` : unrepost;
}

/** The X API method's prices and dry-run wording for these settings. */
export function xPricing(settings: XApiSettings): DeletionPricing {
  return {
    estimate: (counts) => estimateApi(counts, settings),
    describe: actionFor,
    costOf: (record) => requestCostUsd(record, settings),
  };
}

/** Dry run through the X API: the estimate and each post with the requests a real run would send. Sends nothing. */
export function planApiDeletion(
  selection: DeleteSelection,
  view: ArchiveView,
  entries: readonly QueueEntry[],
  settings: XApiSettings,
): DeletionPlan {
  return planDeletion(selection, view, entries, xPricing(settings));
}

/** Done, gone, failed and remaining for the selection, approximate spend so far, time left. */
export function apiDeletionStatus(
  selection: DeleteSelection,
  view: ArchiveView,
  queue: DeletionQueue,
  settings: XApiSettings,
): DeletionStatus {
  return deletionStatus(selection, view, queue, xPricing(settings));
}

/** Approximate cost of the successful API requests in the log. */
export function apiSpentUsd(records: readonly RequestRecord[], settings: XApiSettings): number {
  return spentUsd(records, xPricing(settings));
}

export interface ApiRunnerOptions {
  prepared: PreparedRun;
  client: XClient;
  view: ArchiveView;
  settings: XApiSettings;
  clock: Clock;
  /** Random source for backoff jitter; tests pass `() => 0`. */
  random?: () => number;
  onProgress?: (progress: RunProgress) => void;
}

/** A runner that deletes through the X API, paced from the account's request log. */
export function createApiRunner(options: ApiRunnerOptions): DeletionRunner {
  const { settings, view } = options;
  const backend = new ApiDeletionBackend(options.client, settings.lookupBatchSize, (id) => view.posts.get(id)?.kind);
  const owner = { accountId: view.accountId, username: view.username };
  const etaOf = (pending: QueueEntry[]): number => {
    const items = pending.flatMap((e) => {
      const post = view.posts.get(e.id);
      return post === undefined ? [] : [{ id: e.id, kind: post.kind }];
    });
    const selection = { account_id: view.accountId, items };
    return estimateApi(countDeletions(selection, view, pending), settings).durationS;
  };
  return new DeletionRunner({
    prepared: options.prepared,
    backend,
    newPacer: (history) => new ApiPacer(settings, history, options.random),
    owner,
    clock: options.clock,
    maxConsecutiveErrors: settings.maxConsecutiveErrors,
    costOf: (record) => requestCostUsd(record, settings),
    etaOf,
    ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
  });
}
