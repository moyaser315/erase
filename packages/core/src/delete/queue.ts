// The deletion queue and request log: append-only JSON Lines behind a storage interface the app implements
// (files in the account's folder, owner-only, fsync on append). The format is the Python prototype's:
//   queue.jsonl     one `QueueEntry` per line, the LAST line per id wins
//   requests.jsonl  one `RequestRecord` per line, oldest first
// A torn last line (a crash mid-write) is skipped and the next write starts on a new line; a complete line
// that is not a valid record stops the load with `delete_queue_invalid`.

import { CoreError } from "../errors.ts";
import { isNumericId } from "../util.ts";
import {
  NO_RATE,
  QUEUE_STATES,
  REQUEST_KINDS,
  STEP_OUTCOMES,
  type QueueEntry,
  type RateLimitInfo,
  type RequestRecord,
} from "./types.ts";

/** Where the queue lives. Appends must be durable before they resolve. */
export interface QueueStorage {
  readQueue(): Promise<string>;
  /** Appends `text` (already newline-terminated) to `queue.jsonl`, creating it. */
  appendQueue(text: string): Promise<void>;
  readRequests(): Promise<string>;
  appendRequests(text: string): Promise<void>;
  /** Takes the account's run lock without waiting; `false` when another run holds it. */
  acquireLock(): Promise<boolean>;
  releaseLock(): Promise<void>;
}

/** In-memory storage for tests and dry runs. */
export class MemoryQueueStorage implements QueueStorage {
  queueText = "";
  requestsText = "";
  private held = false;

  private readonly shared: { locked: boolean };

  /** Instances given the same `shared` object behave like one account folder: one lock between them. */
  constructor(shared: { locked: boolean } = { locked: false }) {
    this.shared = shared;
  }

  readQueue(): Promise<string> {
    return Promise.resolve(this.queueText);
  }
  appendQueue(text: string): Promise<void> {
    this.queueText += text;
    return Promise.resolve();
  }
  readRequests(): Promise<string> {
    return Promise.resolve(this.requestsText);
  }
  appendRequests(text: string): Promise<void> {
    this.requestsText += text;
    return Promise.resolve();
  }
  acquireLock(): Promise<boolean> {
    if (this.shared.locked) return Promise.resolve(false);
    this.shared.locked = true;
    this.held = true;
    return Promise.resolve(true);
  }
  releaseLock(): Promise<void> {
    if (this.held) {
      this.shared.locked = false;
      this.held = false;
    }
    return Promise.resolve();
  }
}

const ENTRY_KEYS = new Set(["id", "state", "source_id", "looked_up", "attempts", "error", "updated_at"]);
const RECORD_KEYS = new Set(["at", "kind", "outcome", "http_status", "rate", "billed_items"]);
const RATE_KEYS = new Set(["remaining", "reset_at", "retry_after_s"]);

function invalid(file: string, line: number): CoreError {
  return new CoreError("delete_queue_invalid", `line ${line} of ${file} is not a valid record`);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function onlyKeys(v: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(v).every((k) => allowed.has(k));
}

function numOrNull(v: unknown): v is number | null {
  return v === null || (typeof v === "number" && Number.isFinite(v));
}

/** Ids a queue accepts. The default is a run of digits; a source may pass its own rule. */
export type IdCheck = (v: unknown) => v is string;

function parseEntry(v: unknown, isId: IdCheck): QueueEntry | null {
  if (!isObject(v) || !onlyKeys(v, ENTRY_KEYS) || !isId(v["id"])) return null;
  const state = v["state"] ?? "pending";
  const source = v["source_id"] ?? null;
  const attempts = v["attempts"] ?? 0;
  const error = v["error"] ?? null;
  const looked = v["looked_up"] ?? false;
  const updated = v["updated_at"] ?? "";
  if (typeof state !== "string" || !(QUEUE_STATES as readonly string[]).includes(state)) return null;
  if (source !== null && !isId(source)) return null;
  if (typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 0) return null;
  if (error !== null && (typeof error !== "string" || !/^[a-z_]{1,60}$/.test(error))) return null;
  if (typeof looked !== "boolean" || typeof updated !== "string") return null;
  return {
    id: v["id"],
    state: state as QueueEntry["state"],
    source_id: source,
    looked_up: looked,
    attempts,
    error,
    updated_at: updated,
  };
}

function parseRate(v: unknown): RateLimitInfo | null {
  if (v === undefined) return NO_RATE;
  if (!isObject(v) || !onlyKeys(v, RATE_KEYS)) return null;
  const remaining = v["remaining"] ?? null;
  const resetAt = v["reset_at"] ?? null;
  const retry = v["retry_after_s"] ?? null;
  if (!numOrNull(remaining) || !numOrNull(resetAt) || !numOrNull(retry)) return null;
  return { remaining, reset_at: resetAt, retry_after_s: retry };
}

function parseRecord(v: unknown): RequestRecord | null {
  if (!isObject(v) || !onlyKeys(v, RECORD_KEYS)) return null;
  const rate = parseRate(v["rate"]);
  const status = v["http_status"] ?? null;
  const billed = v["billed_items"] ?? 0;
  if (typeof v["at"] !== "number" || !Number.isFinite(v["at"]) || rate === null) return null;
  if (typeof v["kind"] !== "string" || !(REQUEST_KINDS as readonly string[]).includes(v["kind"])) return null;
  if (typeof v["outcome"] !== "string" || !(STEP_OUTCOMES as readonly string[]).includes(v["outcome"])) return null;
  if (status !== null && (typeof status !== "number" || !Number.isInteger(status))) return null;
  if (typeof billed !== "number" || !Number.isInteger(billed) || billed < 0) return null;
  return {
    at: v["at"],
    kind: v["kind"] as RequestRecord["kind"],
    outcome: v["outcome"] as RequestRecord["outcome"],
    http_status: status,
    rate,
    billed_items: billed,
  };
}

interface ParsedLog<T> {
  items: T[];
  endsMidLine: boolean;
}

function parseLines<T>(file: string, text: string, parse: (v: unknown) => T | null): ParsedLog<T> {
  const items: T[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (line.trim() === "") return;
    let data: unknown;
    try {
      data = JSON.parse(line);
    } catch {
      return; // a write torn by a crash
    }
    const item = parse(data);
    if (item === null) throw invalid(file, index + 1);
    items.push(item);
  });
  return { items, endsMidLine: text.length > 0 && !text.endsWith("\n") };
}

/** UTC time as `YYYY-MM-DDTHH:MM:SSZ`. */
function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * One account's deletion queue, request log and run lock. Each `save` is one appended line holding the
 * entry's full latest state, so a crash loses at most that one update and a resume never repeats or skips a post.
 */
export class DeletionQueue {
  private entriesById = new Map<string, QueueEntry>();
  private records: RequestRecord[] = [];
  private queueTorn = false;
  private requestsTorn = false;
  private holdsLock = false;

  private readonly storage: QueueStorage;
  private readonly now: () => number;
  private readonly isId: IdCheck;

  private constructor(storage: QueueStorage, now: () => number, isId: IdCheck) {
    this.storage = storage;
    this.now = now;
    this.isId = isId;
  }

  /** Loads the queue and the request log. `now` is epoch milliseconds, used to stamp saved entries. */
  static async open(storage: QueueStorage, now: () => number = Date.now, isId: IdCheck = isNumericId): Promise<DeletionQueue> {
    const queue = new DeletionQueue(storage, now, isId);
    await queue.load();
    return queue;
  }

  private async load(): Promise<void> {
    const queue = parseLines("queue.jsonl", await this.storage.readQueue(), (v) => parseEntry(v, this.isId));
    const requests = parseLines("requests.jsonl", await this.storage.readRequests(), parseRecord);
    this.entriesById = new Map();
    for (const entry of queue.items) this.entriesById.set(entry.id, entry);
    this.records = requests.items;
    this.queueTorn = queue.endsMidLine;
    this.requestsTorn = requests.endsMidLine;
  }

  /**
   * Takes the run lock and reloads, so the queue holds every earlier run's writes. `false` when this
   * instance already holds it; `delete_already_running` when another run does.
   */
  async lock(): Promise<boolean> {
    if (this.holdsLock) return false;
    if (!(await this.storage.acquireLock())) {
      throw new CoreError("delete_already_running", "a deletion run for this account is already going");
    }
    this.holdsLock = true;
    try {
      await this.load();
    } catch (error) {
      await this.unlock();
      throw error;
    }
    return true;
  }

  /** Releases the run lock if this instance holds it. */
  async unlock(): Promise<void> {
    if (!this.holdsLock) return;
    this.holdsLock = false;
    await this.storage.releaseLock();
  }

  /** Every entry in the order it was first added. */
  entries(): QueueEntry[] {
    return [...this.entriesById.values()];
  }

  get(id: string): QueueEntry | undefined {
    return this.entriesById.get(id);
  }

  /** Adds the posts not in the queue yet as pending; returns how many were new. */
  async add(postIds: Iterable<string>): Promise<number> {
    let added = 0;
    for (const id of postIds) {
      if (this.entriesById.has(id)) continue;
      await this.save({ id, state: "pending", source_id: null, looked_up: false, attempts: 0, error: null, updated_at: "" });
      added += 1;
    }
    return added;
  }

  /** Appends the entry's new state, stamped with the current UTC time. */
  async save(entry: QueueEntry): Promise<QueueEntry> {
    if (parseEntry(entry, this.isId) === null) throw new CoreError("delete_queue_invalid", "refused to save an invalid queue entry");
    const stamped: QueueEntry = {
      id: entry.id,
      state: entry.state,
      source_id: entry.source_id,
      looked_up: entry.looked_up,
      attempts: entry.attempts,
      error: entry.error,
      updated_at: stamp(this.now()),
    };
    const prefix = this.queueTorn ? "\n" : "";
    await this.storage.appendQueue(`${prefix}${JSON.stringify(stamped)}\n`);
    this.queueTorn = false;
    this.entriesById.set(stamped.id, stamped);
    return stamped;
  }

  /** Appends one request to the request log. */
  async logRequest(record: RequestRecord): Promise<void> {
    const line: RequestRecord = {
      at: record.at,
      kind: record.kind,
      outcome: record.outcome,
      http_status: record.http_status,
      rate: { ...record.rate },
      billed_items: record.billed_items,
    };
    const prefix = this.requestsTorn ? "\n" : "";
    await this.storage.appendRequests(`${prefix}${JSON.stringify(line)}\n`);
    this.requestsTorn = false;
    this.records.push(line);
  }

  /** Logged requests sent at or after `since` (seconds since the epoch), oldest first. */
  requests(since = 0): RequestRecord[] {
    return this.records.filter((r) => r.at >= since);
  }
}
