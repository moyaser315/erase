// The X API deletion backend: the per-item action the generic runner (core) drives.

import { CoreError, finish, type DeletionBackend, type PostKind, type QueueEntry, type RequestKind, type StepResult } from "@erase/core";
import type { XClient } from "./x-client.ts";
import type { XCallResult } from "./types.ts";

/**
 * X API: delete posts and replies by id, look reposts' sources up in batches, then undo each repost.
 * Each post's kind comes from `kindOf` (the archive), never from the queue or the selection.
 */
export class ApiDeletionBackend implements DeletionBackend {
  readonly accountKind: RequestKind = "me";
  private userId: string | null = null;
  private refreshed = false;
  private readonly client: XClient;
  private readonly lookupBatchSize: number;
  private readonly kindOf: (id: string) => PostKind | undefined;

  constructor(client: XClient, lookupBatchSize: number, kindOf: (id: string) => PostKind | undefined) {
    this.client = client;
    this.lookupBatchSize = lookupBatchSize;
    this.kindOf = kindOf;
  }

  stepKind(entry: QueueEntry): RequestKind {
    if (this.kind(entry.id) !== "repost") return "delete_post";
    return entry.source_id !== null ? "unrepost" : "lookup_reposts";
  }

  batchLimit(kind: RequestKind): number {
    return kind === "lookup_reposts" ? this.lookupBatchSize : 1;
  }

  async checkAccount(): Promise<StepResult> {
    const call = await this.checked(await this.client.me());
    const result = step(call);
    if (call.user === null) return result;
    this.userId = call.user.id;
    return { ...result, account: { userId: call.user.id, username: call.user.username } };
  }

  async runStep(kind: RequestKind, entries: QueueEntry[]): Promise<StepResult> {
    if (kind === "lookup_reposts") return this.lookup(entries);
    const entry = entries[0];
    if (entries.length !== 1 || entry === undefined) throw new CoreError("delete_unexpected_error", "one entry per request");
    let call: XCallResult;
    if (kind === "delete_post") {
      call = await this.checked(await this.client.deletePost(entry.id));
    } else {
      if (this.userId === null || entry.source_id === null) {
        throw new CoreError("x_sign_in_required", "the account was not checked");
      }
      call = await this.checked(await this.client.unrepost(this.userId, entry.source_id));
    }
    return step(call, finish(entry, call.outcome, call.error));
  }

  private async lookup(entries: QueueEntry[]): Promise<StepResult> {
    const call = await this.checked(await this.client.lookupReposts(entries.map((e) => e.id)));
    if (call.outcome !== "ok") return step(call);
    const found = new Set(call.foundIds);
    const updates = entries.map((e): QueueEntry => {
      const looked = { ...e, looked_up: true, attempts: e.attempts + 1 };
      const source = call.sourceIds.get(e.id);
      if (source !== undefined) return { ...looked, source_id: source };
      if (found.has(e.id)) return { ...looked, state: "failed", error: "x_repost_source_missing" };
      return { ...looked, state: "gone" };
    });
    return step(call, updates);
  }

  /** Refreshes the token once on a 401 (the step is retried, paced); a second 401 in a row needs a new sign-in. */
  private async checked(call: XCallResult): Promise<XCallResult> {
    if (call.outcome !== "unauthorized") {
      this.refreshed = false;
      return call;
    }
    if (this.refreshed) throw new CoreError("x_sign_in_required", "X refused the token: sign in again");
    await this.client.refresh();
    this.refreshed = true;
    return call;
  }

  private kind(id: string): PostKind {
    const kind = this.kindOf(id);
    if (kind === undefined) throw new CoreError("delete_selection_mismatch", "a queued post is not in the archive");
    return kind;
  }
}

/** A `StepResult` from an API call and the entries it changed. */
export function step(call: XCallResult, updates: QueueEntry[] = []): StepResult {
  return {
    outcome: call.outcome,
    httpStatus: call.httpStatus,
    error: call.error,
    rate: call.rate,
    billedItems: call.billedItems,
    updates,
    account: null,
  };
}

