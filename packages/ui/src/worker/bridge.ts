import { CoreError, type CoreErrorCode, type WorkerProgress, type WorkerRequest, type WorkerResponse } from "@erase/core";

/** The slice of the `Worker` API the bridge uses; tests pass a fake. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
}

/** Messages the bridge understands: every request has a numeric `id` and a `type`. */
export interface BridgeRequest {
  id: number;
  type: string;
}

export interface BridgeResponse {
  id: number;
  type: string;
}

export class WorkerCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "WorkerCancelled";
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface RequestOptions<Progress> {
  onProgress?: (event: Progress) => void;
  /** Aborting sends `cancel` to the worker and rejects with `WorkerCancelled`. */
  signal?: AbortSignal;
  /** Buffers to move to the worker instead of copying (e.g. the archive zip's `ArrayBuffer`). */
  transfer?: Transferable[];
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: unknown): void;
  onProgress?: ((event: never) => void) | undefined;
  cleanup(): void;
}

/**
 * Request/response over a worker with ids, progress events and cancel. Generic over the message
 * types, so new worker messages need no change here.
 */
export class WorkerBridge<
  Req extends BridgeRequest = WorkerRequest,
  Res extends BridgeResponse = WorkerResponse,
  Progress = WorkerProgress,
> {
  private worker: WorkerLike | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  private readonly create: () => WorkerLike;
  private readonly createHooks: Array<(worker: WorkerLike) => void> = [];

  constructor(create: () => WorkerLike) {
    this.create = create;
  }

  /**
   * Runs `hook` on the worker now (starting it if needed) and on every worker started after a dispose,
   * after the bridge has set its own `onmessage`. Used to serve the worker's network and label cache.
   */
  onCreate(hook: (worker: WorkerLike) => void): void {
    this.createHooks.push(hook);
    if (this.worker) hook(this.worker);
    else this.ensure(); // starting the worker runs every hook, this one included
  }

  private ensure(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.create();
    worker.onmessage = (event) => this.onMessage(event.data as Res);
    worker.onerror = (event) => this.failAll(new Error(event.message || "the worker stopped"));
    this.worker = worker;
    for (const hook of this.createHooks) hook(worker);
    return worker;
  }

  /** Sends a request (without `id`) and resolves with the worker's `result`. */
  request<R = unknown>(message: DistributiveOmit<Req, "id">, options: RequestOptions<Progress> = {}): Promise<R> {
    const id = this.nextId++;
    const worker = this.ensure();
    const { signal } = options;
    if (signal?.aborted) return Promise.reject(new WorkerCancelled());
    return new Promise<R>((resolve, reject) => {
      const onAbort = (): void => {
        if (!this.pending.has(id)) return;
        this.cancel(id);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        onProgress: options.onProgress as ((event: never) => void) | undefined,
        cleanup: () => signal?.removeEventListener("abort", onAbort),
      });
      worker.postMessage({ ...message, id }, options.transfer ?? []);
    });
  }

  /** Stops request `id`: tells the worker and rejects the caller right away. */
  cancel(id: number): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    entry.cleanup();
    this.worker?.postMessage({ id: this.nextId++, type: "cancel", target: id });
    entry.reject(new WorkerCancelled());
  }

  /** Ends the worker; open requests reject. The next request starts a new one. */
  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.failAll(new WorkerCancelled());
  }

  private failAll(error: unknown): void {
    const entries = [...this.pending.values()];
    this.pending.clear();
    for (const entry of entries) {
      entry.cleanup();
      entry.reject(error);
    }
  }

  private onMessage(msg: Res): void {
    const entry = this.pending.get(msg.id);
    if (!entry) return; // late reply to a cancelled request
    const m = msg as unknown as { type: string; event?: unknown; result?: unknown; message?: string; code?: CoreErrorCode };
    if (m.type === "progress") {
      entry.onProgress?.(m.event as never);
      return;
    }
    this.pending.delete(msg.id);
    entry.cleanup();
    if (m.type === "result") entry.resolve(m.result);
    else if (m.type === "error") {
      entry.reject(m.code !== undefined ? new CoreError(m.code, m.message ?? "") : new Error(m.message ?? "worker error"));
    }
  }
}
