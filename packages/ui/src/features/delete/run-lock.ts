import type { AppFiles } from "../../platform/types.ts";
import { accountFile } from "../../platform/paths.ts";

/** A lock nobody has refreshed for this long belongs to a run that died: it can be taken over. */
export const LOCK_STALE_MS = 120_000;
/** How often the running side refreshes the lock (well inside the stale limit). */
export const LOCK_HEARTBEAT_MS = 30_000;

/** What is in `accounts/<key>/delete/run.lock`. */
export interface LockInfo {
  owner: string;
  /** The method that holds it (`api` or `browser`): shown to the user, never trusted. */
  method: string;
  /** Epoch milliseconds of the last heartbeat. */
  at: number;
}

export interface LockOptions {
  now?: () => number;
  /** 0 turns the heartbeat off (tests that simulate a crash). */
  heartbeatMs?: number;
  staleMs?: number;
  /** Called BEFORE a stale lock is taken over, so the user can be told. `info` is null when the file was unreadable. */
  onStaleTakeover?: (info: LockInfo | null, ageMs: number | null) => void;
}

export const lockPath = (key: string): string => accountFile(key, "delete/run.lock");

// Inside one app instance the check below and the write are not atomic, so two starts in the same tick could both get past
// the check: acquires of one account are done one after the other. The file does the rest across app windows.
const chains = new WeakMap<object, Map<string, Promise<unknown>>>();
function inTurn<T>(files: object, key: string, job: () => Promise<T>): Promise<T> {
  let map = chains.get(files);
  if (map === undefined) chains.set(files, (map = new Map()));
  const run = (map.get(key) ?? Promise.resolve()).then(job, job);
  map.set(key, run.catch(() => undefined));
  return run;
}

function newOwner(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function parse(text: string | null): LockInfo | null {
  if (text === null) return null;
  try {
    const v = JSON.parse(text) as Partial<LockInfo>;
    if (typeof v.owner === "string" && typeof v.method === "string" && typeof v.at === "number" && Number.isFinite(v.at)) return { owner: v.owner, method: v.method, at: v.at };
  } catch {
    // unreadable: handled by the caller
  }
  return null;
}

/**
 * One deletion run per ACCOUNT, whatever the method: API and browser runs can never go at once, so X's limits hold.
 * The lock is a file with an owner id and a heartbeat. A crash leaves the file behind; the queue next to it is append-only
 * and stays valid, so after the stale time (2 minutes without a heartbeat) the next run takes over and resumes.
 */
export class AccountRunLock {
  readonly owner = newOwner();
  private readonly files: AppFiles;
  private readonly key: string;
  private readonly method: string;
  private readonly now: () => number;
  private readonly heartbeatMs: number;
  private readonly staleMs: number;
  private readonly onStaleTakeover: LockOptions["onStaleTakeover"];
  private timer: ReturnType<typeof setInterval> | undefined;
  private holding = false;

  constructor(files: AppFiles, key: string, method: string, options: LockOptions = {}) {
    this.files = files;
    this.key = key;
    this.method = method;
    this.now = options.now ?? Date.now;
    this.heartbeatMs = options.heartbeatMs ?? LOCK_HEARTBEAT_MS;
    this.staleMs = options.staleMs ?? LOCK_STALE_MS;
    this.onStaleTakeover = options.onStaleTakeover;
  }

  private read(): Promise<string | null> {
    return this.files.readText(lockPath(this.key));
  }

  private mine(): string {
    return JSON.stringify({ owner: this.owner, method: this.method, at: this.now() } satisfies LockInfo);
  }

  /** `false` when another run of this account (any method, any app window) holds a fresh lock. */
  acquire(): Promise<boolean> {
    return inTurn(this.files, this.key, () => this.acquireNow());
  }

  private async acquireNow(): Promise<boolean> {
    if (this.holding) return false;
    const text = await this.read();
    if (text !== null) {
      const info = parse(text);
      const age = info === null ? null : this.now() - info.at;
      // A heartbeat from the future (clock changed) is as stale as an old one.
      const fresh = info !== null && age !== null && age >= 0 && age <= this.staleMs;
      if (fresh) return false;
      this.onStaleTakeover?.(info, age);
    }
    await this.files.writeText(lockPath(this.key), this.mine(), { atomic: true });
    if (parse(await this.read())?.owner !== this.owner) return false;
    this.holding = true;
    this.startHeartbeat();
    return true;
  }

  private startHeartbeat(): void {
    if (this.heartbeatMs <= 0) return;
    let busy = false;
    this.timer = setInterval(() => {
      if (busy) return;
      busy = true;
      void (async () => {
        try {
          const cur = parse(await this.read());
          if (cur?.owner !== this.owner) {
            this.stopHeartbeat(); // someone took it over: do not fight for it
            return;
          }
          await this.files.writeText(lockPath(this.key), this.mine(), { atomic: true });
        } catch {
          // try again at the next beat; the lock only goes stale after several missed beats
        } finally {
          busy = false;
        }
      })();
    }, this.heartbeatMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private stopHeartbeat(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Gives the lock back. Removes the file only when it still names this owner. */
  async release(): Promise<void> {
    if (!this.holding) return;
    this.holding = false;
    this.stopHeartbeat();
    await inTurn(this.files, this.key, async () => {
      if (parse(await this.read())?.owner === this.owner) await this.files.remove(lockPath(this.key));
    });
  }
}
