// The generic runner: one queue, one action at a time, pacing, stop rules, pause/resume. It knows nothing about X or
// Playwright: the per-item action is a function the caller supplies (a `Source` bound to a browser page).
import type { Clock } from "./clock.ts";
import type { BrowserSettings } from "./limits.ts";
import type { BrowserPacer } from "./pacer.ts";
import type { Counts, Event, ItemKind, RunState, StopReason, WorkItem } from "./protocol.ts";
import { StopSignal, type ItemResult } from "./source.ts";

export interface RunnerOptions {
  items: WorkItem[];
  settings: BrowserSettings;
  pacer: BrowserPacer;
  clock: Clock;
  emit: (ev: Event) => void;
  /** Real runs only. Absent for a dry run, which opens no browser and waits for nothing. */
  act?: (item: WorkItem) => Promise<ItemResult>;
  /** Ids handled earlier in this process (done or gone): never repeated. */
  alreadyHandled?: ReadonlySet<string>;
  /** Called with every id that reached done or gone, so the caller can remember it. */
  onHandled?: (id: string) => void;
}

const STOP_REASONS: Record<string, StopReason> = {
  rate_limited: "rate_limited",
  challenge: "challenge",
  error_page: "error_page",
  unexpected_page: "unexpected_page",
  wrong_account: "wrong_account",
  browser_closed: "browser_closed",
};

export class Runner {
  private readonly o: RunnerOptions;
  private readonly counts: Counts;
  private paused = false;
  private stopped = false;
  private waitingUser = false;
  private wake = new AbortController();
  private resumeWaiters: (() => void)[] = [];
  private current: string | undefined;
  private finished = false;
  private halted: { reason: StopReason; code: string } | undefined;

  constructor(options: RunnerOptions) {
    this.o = options;
    this.counts = { total: options.items.length, done: 0, gone: 0, failed: 0 };
  }

  pause(): void {
    if (this.finished || this.paused) return;
    this.paused = true;
    this.wakeUp();
    this.progress(this.waitingUser ? "waiting-user" : "paused");
  }

  /** Continues after a pause or after the user handled a login or challenge in the window. */
  resume(): void {
    if (this.finished) return;
    const wasPaused = this.paused || this.waitingUser;
    this.paused = false;
    this.waitingUser = false;
    for (const w of this.resumeWaiters.splice(0)) w();
    if (wasPaused) this.progress("running");
  }

  /** Ends the run with a reason of its own (a safety rule was hit outside the current action). */
  halt(reason: StopReason, code: string): void {
    this.halted ??= { reason, code };
    this.stop();
  }

  stop(): void {
    this.stopped = true;
    this.wakeUp();
    for (const w of this.resumeWaiters.splice(0)) w();
  }

  get isFinished(): boolean {
    return this.finished;
  }

  async run(): Promise<void> {
    const { items, act } = this.o;
    const dry = act === undefined;
    this.progress("running");
    let errorsInRow = 0;
    for (const item of items) {
      if (this.stopped) break;
      if (this.o.alreadyHandled?.has(item.id)) {
        this.emitItem(item, "skipped", "already_handled");
        continue;
      }
      if (dry) {
        this.emitItem(item, "dry_run");
        continue;
      }
      const result = await this.attempt(item, act);
      if (result === "stop") return;
      if (result.status === "failed") {
        this.counts.failed += 1;
        errorsInRow += 1;
        this.emitItem(item, "failed", result.code);
        if (errorsInRow >= this.o.settings.maxConsecutiveErrors) return this.end("too_many_errors", result.code);
      } else {
        errorsInRow = 0;
        this.counts[result.status] += 1;
        this.o.onHandled?.(item.id);
        this.emitItem(item, result.status);
      }
    }
    this.endStopped();
  }

  /** Waits for pacing, runs the action, and retries the same item after the user handled a login or challenge. */
  private async attempt(item: WorkItem, act: (item: WorkItem) => Promise<ItemResult>): Promise<ItemResult | "stop"> {
    for (;;) {
      if (!(await this.beforeAction())) {
        this.endStopped();
        return "stop";
      }
      this.current = item.id;
      this.progress("running");
      const started = this.o.clock.now();
      try {
        const result = await act(item);
        this.o.pacer.record(started / 1000, this.o.clock.now() / 1000);
        return result;
      } catch (e) {
        this.o.pacer.record(started / 1000, this.o.clock.now() / 1000);
        if (!(e instanceof StopSignal)) {
          this.end("browser_failed", "browser_failed");
          return "stop";
        }
        if (e.kind === "stop") {
          this.end(STOP_REASONS[e.reason] ?? "unexpected_page", e.code);
          return "stop";
        }
        this.waitingUser = true;
        this.o.emit({ type: "needs-user", reason: "login", code: e.code, itemId: item.id });
        this.progress("waiting-user");
        await this.untilResumed();
      }
    }
  }

  /** Resolves true when the next action may start; false when the run was stopped. */
  private async beforeAction(): Promise<boolean> {
    for (;;) {
      if (this.stopped) return false;
      if (this.paused || this.waitingUser) {
        await this.untilResumed();
        continue;
      }
      const waitMs = this.o.pacer.readyAt() * 1000 - this.o.clock.now();
      if (waitMs <= 0) return true;
      this.progress("waiting-pace", this.o.pacer.readyAt() * 1000);
      await this.o.clock.sleep(waitMs, this.wake.signal);
      if (this.wake.signal.aborted) this.wake = new AbortController();
    }
  }

  private untilResumed(): Promise<void> {
    if (this.stopped || !(this.paused || this.waitingUser)) return Promise.resolve();
    return new Promise((r) => this.resumeWaiters.push(r));
  }

  private wakeUp(): void {
    this.wake.abort();
  }

  private endStopped(): void {
    if (this.halted) this.end(this.halted.reason, this.halted.code);
    else this.end(this.stopped ? "user" : "finished");
  }

  private end(reason: StopReason = "finished", code?: string): void {
    if (this.finished) return;
    this.finished = true;
    this.o.emit({ type: "stopped", reason, ...(code === undefined ? {} : { code }), ...this.counts });
  }

  private emitItem(item: { id: string; kind: ItemKind }, status: "done" | "gone" | "failed" | "dry_run" | "skipped", code?: string): void {
    this.o.emit({ type: "item", id: item.id, kind: item.kind, status, ...(code === undefined ? {} : { code }), at: Math.floor(this.o.clock.now() / 1000) });
    this.progress("running");
  }

  private progress(state: RunState, nextActionAt?: number): void {
    this.o.emit({
      type: "progress",
      state,
      dryRun: this.o.act === undefined,
      ...(this.current === undefined ? {} : { current: this.current }),
      ...(nextActionAt === undefined ? {} : { nextActionAt }),
      ...this.counts,
    });
  }
}
