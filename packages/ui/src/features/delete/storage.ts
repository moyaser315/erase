import type { QueueStorage, SourceArchive, SourceDefinition } from "@erase/core";
import { CoreError } from "@erase/core";
import type { AppFiles, Platform } from "../../platform/types.ts";
import { accountFile } from "../../platform/paths.ts";
import { AccountRunLock, type LockOptions } from "./run-lock.ts";

const encoder = new TextEncoder();

/** `accounts/<key>/delete/queue-<method>.jsonl` and its request log. */
export function queuePath(key: string, methodId: string): string {
  return accountFile(key, `delete/queue-${methodId}.jsonl`);
}
export function requestsPath(key: string, methodId: string): string {
  return accountFile(key, `delete/requests-${methodId}.jsonl`);
}

/**
 * The core's `QueueStorage` on the platform's files: append-only JSON Lines, so a crash loses at most the last line.
 * Files are created by the platform; on the desktop they are in the app's data folder, which only the user can read.
 */
export class PlatformQueueStorage implements QueueStorage {
  private readonly queue: string;
  private readonly requests: string;
  private readonly runLock: AccountRunLock;

  private readonly files: AppFiles;

  constructor(platform: Platform, key: string, methodId: string, lock: LockOptions = {}) {
    this.files = platform.files;
    this.queue = queuePath(key, methodId);
    this.requests = requestsPath(key, methodId);
    this.runLock = new AccountRunLock(platform.files, key, methodId, lock);
  }

  async readQueue(): Promise<string> {
    return (await this.files.readText(this.queue)) ?? "";
  }
  appendQueue(text: string): Promise<void> {
    return this.files.appendBytes(this.queue, encoder.encode(text));
  }
  async readRequests(): Promise<string> {
    return (await this.files.readText(this.requests)) ?? "";
  }
  appendRequests(text: string): Promise<void> {
    return this.files.appendBytes(this.requests, encoder.encode(text));
  }
  /** One lock per account for every method (see `AccountRunLock`). */
  acquireLock(): Promise<boolean> {
    return this.runLock.acquire();
  }
  releaseLock(): Promise<void> {
    return this.runLock.release();
  }
}

/** `20261219T101500Z` (no colons: file names may not hold them). */
export function fileStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/**
 * Writes the backup of the posts about to be deleted to `accounts/<key>/backups/` and checks it is there.
 * The core refuses to queue anything when this throws. Returns the file's path.
 */
export async function writeBackup(
  platform: Platform,
  key: string,
  source: SourceDefinition,
  archive: SourceArchive,
  ids: readonly string[],
  nowMs: number,
): Promise<string> {
  const format = source.exports.find((e) => e.id === "backup");
  if (format === undefined) throw new CoreError("delete_backup_failed", "this source has no backup format");
  const built = format.build(archive, ids, { generatedAt: new Date(nowMs) });
  const bytes = typeof built === "string" ? encoder.encode(built) : built;
  const path = accountFile(key, `backups/backup-${fileStamp(nowMs)}.${format.extension}`);
  await platform.files.writeBytes(path, bytes, { atomic: true });
  if (!(await platform.files.exists(path))) throw new CoreError("delete_backup_failed", "the backup file is not there");
  return path;
}
