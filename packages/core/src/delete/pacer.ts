// Decides the earliest time the next request of a kind may be sent. Built from the request log, so it
// holds across restarts. Times are seconds since the epoch, like a rate-limit reset header.

import type { RequestKind, RequestRecord } from "./types.ts";

/** The limits a pacer needs. A source's settings object satisfies this; its values can only be lower than the published limits. */
export interface PacerSettings {
  requestsPerWindow: number;
  windowS: number;
  resetMarginS: number;
  backoffBaseS: number;
  backoffMaxS: number;
  backoffJitter: number;
}

/** Spacing between two requests to one endpoint, so no window ever holds more than the limit. */
export function minIntervalS(settings: Pick<PacerSettings, "windowS" | "requestsPerWindow">): number {
  return settings.windowS / settings.requestsPerWindow;
}

export interface Pacer {
  /** Earliest send time for the next request of this kind. */
  readyAt(kind: RequestKind): number;
  /** Accounts for a request that was sent. */
  record(record: RequestRecord): void;
}

/**
 * Request pacing. Requests to one endpoint are at least window/limit apart, so no window can hold more than the published
 * limit. When X reports none remaining, or answers 429, the endpoint waits until the reset time (or
 * Retry-After) plus a margin, never sooner. A 5xx or network error makes every endpoint back off
 * exponentially; the jitter only lengthens a wait.
 */
export class ApiPacer implements Pacer {
  private readonly next = new Map<RequestKind, number>();
  private backoffUntil = 0;
  private errorsInRow = 0;

  private readonly settings: PacerSettings;
  private readonly random: () => number;

  constructor(settings: PacerSettings, history: Iterable<RequestRecord> = [], random: () => number = Math.random) {
    this.settings = settings;
    this.random = random;
    for (const record of history) this.record(record);
  }

  readyAt(kind: RequestKind): number {
    return Math.max(this.next.get(kind) ?? 0, this.backoffUntil);
  }

  record(record: RequestRecord): void {
    const s = this.settings;
    const rate = record.rate;
    let ready = record.at + minIntervalS(s);
    if (record.outcome === "rate_limited") {
      const until =
        rate.retry_after_s !== null
          ? record.at + rate.retry_after_s
          : (rate.reset_at ?? record.at + s.windowS);
      ready = Math.max(ready, until + s.resetMarginS);
    } else if (rate.remaining === 0) {
      ready = Math.max(ready, (rate.reset_at ?? record.at + s.windowS) + s.resetMarginS);
    }
    this.next.set(record.kind, Math.max(this.next.get(record.kind) ?? 0, ready));
    if (record.outcome === "transient_error") {
      this.errorsInRow += 1;
      const base = Math.min(s.backoffBaseS * 2 ** (this.errorsInRow - 1), s.backoffMaxS);
      this.backoffUntil = Math.max(this.backoffUntil, record.at + base * (1 + s.backoffJitter * this.random()));
    } else {
      this.errorsInRow = 0;
    }
  }
}
