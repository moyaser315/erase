import type { CoreErrorCode, RateLimitInfo, StepOutcome } from "@erase/core";

/** The signed-in user from `GET /2/users/me`. */
export interface XUser {
  id: string;
  username: string;
}

/** Outcome of one X API request. */
export interface XCallResult {
  outcome: StepOutcome;
  /** `null` on a network error. */
  httpStatus: number | null;
  error: CoreErrorCode | null;
  rate: RateLimitInfo;
  /** Posts returned by a lookup (billed per post). */
  billedItems: number;
  user: XUser | null;
  /** Repost id to the id of the post it reposts. */
  sourceIds: Map<string, string>;
  /** Repost ids the lookup returned. */
  foundIds: string[];
}

