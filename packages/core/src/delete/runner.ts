// Safety checks of a real run, and the runner that works through the queue one request at a time.
//
// Rules this file keeps (hard rules of the project):
//  - Dry run is the default: nothing here sends a request unless `prepareDeletionRun` accepted an explicit
//    `execute` flag AND the phrase `delete N posts` typed for the exact selection. The runner only accepts the
//    `PreparedRun` that function returns.
//  - One request at a time. Every request waits for the pacer, which never allows more than the published limit.
//  - 429 waits until the reset time; 401 refreshes once then stops; 402 stops; the owner is checked first.
//  - Every request is logged and every result saved before the next request, so a crash resumes cleanly.

import { CoreError, type CoreErrorCode } from "../errors.ts";
import type { DeletionBackend } from "./backend.ts";
import type { Clock } from "./clock.ts";
import { checkSelection, confirmationPhrase, countDeletions, selectionHash, totalDeletions } from "./estimate.ts";
import type { Pacer } from "./pacer.ts";
import type { DeletionQueue } from "./queue.ts";
import { NO_RATE } from "./types.ts";
import type {
  ArchiveView,
  DeleteMethod,
  DeleteSelection,
  QueueEntry,
  RequestKind,
  RequestRecord,
  RunStatus,
  SignedInAccount,
  StepOutcome,
  StepResult,
} from "./types.ts";

const DAY_S = 86_400;
const ERROR_OUTCOMES: ReadonlySet<StepOutcome> = new Set(["failed", "transient_error"]);
// Outcomes after which the same step is tried again once the pacer allows it.
const RETRIED_OUTCOMES: ReadonlySet<StepOutcome> = new Set(["rate_limited", "unauthorized", "transient_error"]);

const prepared = Symbol("prepared");

/** A run that passed the safety checks and has its backup. Only `prepareDeletionRun` makes one. */
export interface PreparedRun {
  readonly [prepared]: true;
  readonly method: DeleteMethod;
  /** Posts the run will work on. */
  readonly pending: number;
  /** Ids of the selected posts that are in the archive. */
  readonly selectedIds: readonly string[];
  readonly queue: DeletionQueue;
  /** Gives the run lock back when the run will not start. A started run releases it itself. */
  release(): Promise<void>;
}

interface PreparedInternal extends PreparedRun {
  consumed: boolean;
}

export interface BackupRequest {
  /** The selected posts that are in the archive: back these up (filtered archive plus the original tweet files). */
  ids: string[];
}

export interface PrepareOptions {
  selection: DeleteSelection;
  view: ArchiveView;
  queue: DeletionQueue;
  /** Default `api`. */
  method?: DeleteMethod;
  /** A real run needs this to be `true`; the default is a dry run. */
  execute: boolean;
  /** What the user typed; must be `confirmationPhrase(n)` for the posts still to do. */
  typedPhrase: string;
  /** `selectionHash()` of the selection the phrase was typed for. */
  confirmedSelection: string;
  /** For the browser method: the user ticked the warning box. */
  riskAccepted?: boolean;
  /** Writes the backup. Called once, before the first request and before anything is queued. */
  backup: (request: BackupRequest) => Promise<void>;
}

/**
 * The safety checks of a real run, then the account's run lock, the backup and the queue. Nothing is sent.
 * Throws `delete_execute_required`, `delete_risk_not_accepted`, `delete_selection_mismatch`,
 * `delete_already_running`, `delete_nothing_to_do`, `delete_not_confirmed`, `delete_selection_changed` or
 * `delete_backup_failed`. On success the queue keeps the run lock for the runner; on failure it is released.
 */
export async function prepareDeletionRun(options: PrepareOptions): Promise<PreparedRun> {
  const method = options.method ?? "api";
  if (!options.execute) throw new CoreError("delete_execute_required", "this is a dry run: turn on execute");
  if (method === "browser" && options.riskAccepted !== true) {
    throw new CoreError("delete_risk_not_accepted", "read the browser method warning and tick the box first");
  }
  checkSelection(options.selection, options.view);
  const queue = options.queue;
  const taken = await queue.lock();
  try {
    return await prepare(options, method);
  } catch (error) {
    if (taken) await queue.unlock();
    throw error;
  }
}

async function prepare(options: PrepareOptions, method: DeleteMethod): Promise<PreparedRun> {
  const { selection, view, queue } = options;
  const counts = countDeletions(selection, view, queue.entries());
  const total = totalDeletions(counts);
  if (total === 0) throw new CoreError("delete_nothing_to_do", "nothing is left to delete");
  if (options.typedPhrase.trim() !== confirmationPhrase(total)) {
    throw new CoreError("delete_not_confirmed", "the confirmation phrase does not match");
  }
  if (options.confirmedSelection !== (await selectionHash(selection))) {
    throw new CoreError("delete_selection_changed", "the selection changed after the phrase was typed");
  }
  const live = selection.items.filter((i) => view.posts.has(i.id)).map((i) => i.id);
  try {
    await options.backup({ ids: live });
  } catch {
    throw new CoreError("delete_backup_failed", "the backup could not be written, so nothing was sent");
  }
  await queue.add(live);
  const run: PreparedInternal = {
    [prepared]: true,
    method,
    pending: total,
    selectedIds: live,
    queue,
    consumed: false,
    release: () => queue.unlock(),
  };
  return run;
}

/** Live state of a runner. `waitingUntil` is seconds since the epoch. */
export interface RunState {
  status: RunStatus;
  stopCode: CoreErrorCode | null;
  waitingUntil: number | null;
}

/** Progress for the UI, emitted after every request and when a wait starts. */
export interface RunProgress {
  status: RunStatus;
  done: number;
  gone: number;
  failed: number;
  /** Still pending. */
  remaining: number;
  /** Seconds the rest needs at the current limits, or `null` when unknown. */
  etaS: number | null;
  /** Approximate cost of every successful request in the account's log. */
  spentUsd: number;
  waitingUntil: number | null;
}

export interface RunnerOptions {
  prepared: PreparedRun;
  backend: DeletionBackend;
  newPacer: (history: RequestRecord[]) => Pacer;
  /** The archive's account: the signed-in account must match it before anything is deleted. */
  owner: { accountId: string | null; username: string | null };
  clock: Clock;
  maxConsecutiveErrors: number;
  costOf?: (record: RequestRecord) => number;
  etaOf?: (pending: QueueEntry[]) => number;
  onProgress?: (progress: RunProgress) => void;
}

/**
 * Works through the selected pending posts one request at a time. It holds the account's run lock for the
 * whole run and builds its pacer from the account's request log once the lock is held. It first checks that
 * the signed-in account owns the archive, then, before each request, waits until the pacer allows that kind
 * (choosing the kind that is ready soonest, so endpoints keep separate windows). `cancel()` (or the signal
 * given to `run`) wakes any wait at once; a request already sent finishes and is saved.
 */
export class DeletionRunner {
  private readonly queue: DeletionQueue;
  private readonly selected: Set<string>;
  private readonly controller = new AbortController();
  private pacer: Pacer;
  private state: RunState = { status: "idle", stopCode: null, waitingUntil: null };
  private paused = false;
  private wake: (() => void) | null = null;
  private started = false;
  private spent = 0;

  private readonly o: RunnerOptions;

  constructor(options: RunnerOptions) {
    this.o = options;
    const o = options;
    const run = o.prepared as PreparedInternal;
    this.queue = run.queue;
    this.selected = new Set(run.selectedIds);
    this.pacer = o.newPacer([]);
  }

  /** A snapshot of the run's state. */
  getState(): RunState {
    return { ...this.state };
  }

  /** Stops before the next request until `resume()`. A request in flight finishes first. */
  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.wake?.();
  }

  /** Stops the run. The queue keeps its state; start a new prepared run to resume. */
  cancel(): void {
    this.controller.abort();
    this.wake?.();
  }

  /**
   * Takes the run lock, checks ownership, then works until the selection is done, the run is cancelled (or
   * `signal` aborts), or a stop condition halts it. Never throws: any failure ends the run `halted` with a code.
   */
  async run(signal?: AbortSignal): Promise<RunState> {
    const run = this.o.prepared as PreparedInternal;
    if (this.started || run.consumed) {
      throw new CoreError("delete_not_confirmed", "a prepared run starts once: prepare and confirm again to resume");
    }
    this.started = run.consumed = true;
    const forward = (): void => this.cancel();
    if (signal?.aborted === true) this.cancel();
    signal?.addEventListener("abort", forward, { once: true });
    this.set({ status: "running", stopCode: null, waitingUntil: null });
    let final: RunState;
    try {
      await this.queue.lock();
      this.pacer = this.o.newPacer(this.queue.requests(this.nowS() - DAY_S));
      this.spent = this.queue.requests().reduce((sum, r) => sum + (this.o.costOf?.(r) ?? 0), 0);
      final = await this.work();
    } catch (error) {
      // Code only: an exception's message can hold post ids or tokens.
      const code = error instanceof CoreError ? error.code : "delete_unexpected_error";
      final = { status: "halted", stopCode: code, waitingUntil: null };
    } finally {
      signal?.removeEventListener("abort", forward);
      try {
        await this.queue.unlock();
      } catch {
        // the lock goes away with the process; the run state matters more
      }
    }
    this.set(final);
    return this.getState();
  }

  private get stopped(): boolean {
    return this.controller.signal.aborted;
  }

  private nowS(): number {
    return this.o.clock.now() / 1000;
  }

  private async work(): Promise<RunState> {
    let ownerChecked = false;
    let errorsInRow = 0;
    while (!this.stopped) {
      if (!(await this.gate())) break;
      let result: StepResult | null;
      if (!ownerChecked) {
        result = await this.paced(this.o.backend.accountKind, () => this.o.backend.checkAccount());
      } else {
        const next = this.nextStep();
        if (next === null) return { status: "finished", stopCode: null, waitingUntil: null };
        result = await this.paced(next.kind, () => this.o.backend.runStep(next.kind, next.entries));
      }
      if (result === null) break;
      for (const update of result.updates) await this.queue.save(update);
      if (result.outcome === "blocked") throw new CoreError(result.error ?? "x_request_rejected", "the request was refused");
      if (!ownerChecked && result.outcome === "ok") {
        if (result.account === null || !owns(result.account, this.o.owner)) {
          throw new CoreError("x_owner_mismatch", "the signed-in account does not own this archive");
        }
        ownerChecked = true;
      } else if (!ownerChecked && !RETRIED_OUTCOMES.has(result.outcome)) {
        throw new CoreError(result.error ?? "x_request_rejected", "the account check failed");
      }
      if (ERROR_OUTCOMES.has(result.outcome)) {
        errorsInRow += 1;
        if (errorsInRow >= this.o.maxConsecutiveErrors) {
          throw new CoreError("delete_too_many_errors", "too many requests in a row failed");
        }
      } else if (result.outcome === "ok" || result.outcome === "gone") {
        errorsInRow = 0;
      }
      this.emit();
    }
    return { status: "stopped", stopCode: null, waitingUntil: null };
  }

  /** Blocks while paused. `false` when the run was cancelled meanwhile. */
  private async gate(): Promise<boolean> {
    while (this.paused && !this.stopped) {
      this.set({ status: "paused", stopCode: null, waitingUntil: null });
      this.emit();
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
    if (this.state.status === "paused") this.set({ status: "running", stopCode: null, waitingUntil: null });
    return !this.stopped;
  }

  /** For each kind, the first pending entries it can take; then the kind the pacer allows soonest. */
  private nextStep(): { kind: RequestKind; entries: QueueEntry[] } | null {
    const batches = new Map<RequestKind, QueueEntry[]>();
    const firstIndex = new Map<RequestKind, number>();
    this.queue.entries().forEach((entry, index) => {
      if (entry.state !== "pending" || !this.selected.has(entry.id)) return;
      const kind = this.o.backend.stepKind(entry);
      const batch = batches.get(kind) ?? [];
      batches.set(kind, batch);
      if (!firstIndex.has(kind)) firstIndex.set(kind, index);
      if (batch.length < this.o.backend.batchLimit(kind)) batch.push(entry);
    });
    let best: RequestKind | null = null;
    for (const kind of batches.keys()) {
      if (best === null) {
        best = kind;
        continue;
      }
      const a = [this.pacer.readyAt(kind), firstIndex.get(kind) ?? 0] as const;
      const b = [this.pacer.readyAt(best), firstIndex.get(best) ?? 0] as const;
      if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) best = kind;
    }
    const entries = best === null ? undefined : batches.get(best);
    return best === null || entries === undefined ? null : { kind: best, entries };
  }

  /** Waits for the pacer, sends, logs. `null` when stopped during the wait. */
  private async paced(kind: RequestKind, call: () => Promise<StepResult>): Promise<StepResult | null> {
    if (!(await this.waitUntil(this.pacer.readyAt(kind)))) return null;
    const at = this.nowS();
    let result: StepResult;
    try {
      result = await call();
    } catch (error) {
      await this.log({ at, kind, outcome: "blocked", http_status: null, rate: NO_RATE, billed_items: 0 });
      throw error;
    }
    await this.log({
      at,
      kind,
      outcome: result.outcome,
      http_status: result.httpStatus,
      rate: result.rate,
      billed_items: result.billedItems,
    });
    return result;
  }

  private async waitUntil(readyS: number): Promise<boolean> {
    for (let now = this.nowS(); now < readyS && !this.stopped; now = this.nowS()) {
      this.set({ status: "running", stopCode: null, waitingUntil: readyS });
      this.emit();
      await this.o.clock.sleep((readyS - now) * 1000, this.controller.signal);
    }
    this.set({ status: "running", stopCode: null, waitingUntil: null });
    return !this.stopped;
  }

  private async log(record: RequestRecord): Promise<void> {
    await this.queue.logRequest(record);
    this.pacer.record(record);
    this.spent += this.o.costOf?.(record) ?? 0;
  }

  private set(state: RunState): void {
    this.state = state;
  }

  private emit(): void {
    if (this.o.onProgress === undefined) return;
    const counts = { pending: 0, done: 0, gone: 0, failed: 0 };
    const pending: QueueEntry[] = [];
    for (const entry of this.queue.entries()) {
      if (!this.selected.has(entry.id)) continue;
      counts[entry.state] += 1;
      if (entry.state === "pending") pending.push(entry);
    }
    try {
      this.o.onProgress({
        status: this.state.status,
        done: counts.done,
        gone: counts.gone,
        failed: counts.failed,
        remaining: counts.pending,
        etaS: this.o.etaOf === undefined ? null : this.o.etaOf(pending),
        spentUsd: Math.round(this.spent * 1e6) / 1e6,
        waitingUntil: this.state.waitingUntil,
      });
    } catch {
      // a broken listener must not stop a run
    }
  }
}

/** The API sends the user id, a website the handle; either must match the archive's account. */
function owns(account: SignedInAccount, owner: { accountId: string | null; username: string | null }): boolean {
  if (account.userId !== null) return account.userId === owner.accountId;
  return (
    account.username !== null &&
    owner.username !== null &&
    account.username.toLowerCase() === owner.username.toLowerCase()
  );
}
