// The per-item action of a deletion method. Everything else (queue, pacing, safety) is shared by the runner,
// so the browser backend (a Node sidecar) can plug in by implementing `DeletionBackend`.

import type { CoreErrorCode } from "../errors.ts";
import type { QueueEntry, QueueState, RequestKind, StepOutcome, StepResult } from "./types.ts";
import { NO_RATE } from "./types.ts";

export interface DeletionBackend {
  /** The kind of request that checks who is signed in (paced like any other). */
  readonly accountKind: RequestKind;
  /** Which request the entry needs next. */
  stepKind(entry: QueueEntry): RequestKind;
  /** How many entries one request of this kind can take. */
  batchLimit(kind: RequestKind): number;
  /** Who is signed in: one paced request. */
  checkAccount(): Promise<StepResult>;
  /** One request or browser action for these entries. */
  runStep(kind: RequestKind, entries: QueueEntry[]): Promise<StepResult>;
}

const FINAL_STATES: Partial<Record<StepOutcome, QueueState>> = { ok: "done", gone: "gone", failed: "failed" };

/** A result with no request details, for backends without HTTP. */
export function plainResult(outcome: StepOutcome, error: CoreErrorCode | null, updates: QueueEntry[] = []): StepResult {
  return { outcome, httpStatus: null, error, rate: NO_RATE, billedItems: 0, updates, account: null };
}

/** The entry's final state for ok, gone and failed; nothing for outcomes that leave it pending. */
export function finish(entry: QueueEntry, outcome: StepOutcome, error: CoreErrorCode | null): QueueEntry[] {
  const state = FINAL_STATES[outcome];
  if (state === undefined) return [];
  return [{ ...entry, state, error, attempts: entry.attempts + 1 }];
}
