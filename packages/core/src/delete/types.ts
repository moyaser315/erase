// Shared types of the deletion module. `QueueEntry`, `RequestRecord` and `RateLimitInfo` are written to
// disk as JSON Lines exactly as the Python prototype writes them, so their fields stay snake_case.

import type { CoreErrorCode } from "../errors.ts";
import type { PostKind } from "../types.ts";

/** State of one post in the queue. Failed entries wait for an explicit retry. */
export type QueueState = "pending" | "done" | "gone" | "failed";

/** A paced request: one API endpoint, or one browser action. Each kind has its own rate window. */
export type RequestKind = "me" | "delete_post" | "lookup_reposts" | "unrepost" | "browser_action";

/** What one request or browser action came back with. */
export type StepOutcome = "ok" | "gone" | "failed" | "rate_limited" | "unauthorized" | "transient_error" | "blocked";

export type DeleteMethod = "api" | "browser";

/** `paused` is new in TypeScript (the Python runner has no pause). */
export type RunStatus = "idle" | "running" | "paused" | "finished" | "stopped" | "halted";

export const QUEUE_STATES: readonly QueueState[] = ["pending", "done", "gone", "failed"];
export const REQUEST_KINDS: readonly RequestKind[] = [
  "me",
  "delete_post",
  "lookup_reposts",
  "unrepost",
  "browser_action",
];
export const STEP_OUTCOMES: readonly StepOutcome[] = [
  "ok",
  "gone",
  "failed",
  "rate_limited",
  "unauthorized",
  "transient_error",
  "blocked",
];

/** Rate limit headers of one response (remaining, reset time, `retry-after`). */
export interface RateLimitInfo {
  remaining: number | null;
  /** Seconds since the epoch. */
  reset_at: number | null;
  retry_after_s: number | null;
}

export const NO_RATE: RateLimitInfo = { remaining: null, reset_at: null, retry_after_s: null };

/** One line of `queue.jsonl`: the full latest state of one post. The post's kind is never stored here. */
export interface QueueEntry {
  id: string;
  state: QueueState;
  /** For a repost: the reposted post's id, once looked up. */
  source_id: string | null;
  looked_up: boolean;
  attempts: number;
  /** Code of the last failure. */
  error: string | null;
  /** `YYYY-MM-DDTHH:MM:SSZ`, stamped when saved. */
  updated_at: string;
}

/** One line of `requests.jsonl`: a request that was sent, for pacing across restarts and the spent total. */
export interface RequestRecord {
  /** Seconds since the epoch. */
  at: number;
  kind: RequestKind;
  outcome: StepOutcome;
  http_status: number | null;
  rate: RateLimitInfo;
  billed_items: number;
}

/** Who is signed in: an id from the API, a handle from the website. */
export interface SignedInAccount {
  userId: string | null;
  username: string | null;
}

/** What one backend step did: the request outcome and the queue entries it changed. */
export interface StepResult {
  outcome: StepOutcome;
  httpStatus: number | null;
  error: CoreErrorCode | null;
  rate: RateLimitInfo;
  billedItems: number;
  updates: QueueEntry[];
  account: SignedInAccount | null;
}

/** The part of a selection the deleter needs (`SelectionFile` from `export.ts` satisfies it). */
export interface DeleteSelection {
  account_id: string | null;
  items: ReadonlyArray<{ id: string; kind: PostKind }>;
}

/** The archive as the deleter sees it: the account, each live post's kind and text, and the ids in `deleted-tweets.js`. */
export interface ArchiveView {
  accountId: string | null;
  username: string | null;
  posts: ReadonlyMap<string, { kind: PostKind; text: string }>;
  deletedIds: ReadonlySet<string>;
}
