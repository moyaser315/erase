import { CoreError } from "@erase/core";
import type { Platform, SidecarHandle } from "../../../platform/types.ts";
import { asEvent, type SidecarCommand, type SidecarEvent } from "./protocol.ts";

const HELLO_TIMEOUT_MS = 15_000;
/** The `ref` prefix of `embed` commands. */
export const EMBED_REF = "embed:";

/** A running browser deleter: typed commands out, typed events in. */
export class SidecarClient {
  private readonly listeners = new Set<(event: SidecarEvent) => void>();
  private readonly exitListeners = new Set<() => void>();
  private alive = true;
  private readonly handle: SidecarHandle;
  readonly ready: Extract<SidecarEvent, { type: "ready" }>;

  private constructor(handle: SidecarHandle, ready: Extract<SidecarEvent, { type: "ready" }>) {
    this.handle = handle;
    this.ready = ready;
    handle.onEvent((raw) => {
      const event = asEvent(raw);
      if (event !== null) for (const l of [...this.listeners]) l(event);
    });
    handle.onExit(() => {
      this.alive = false;
      for (const l of [...this.exitListeners]) l();
    });
  }

  /** Starts the sidecar and says hello. `browser_launch_failed` style problems come later as `error` events. */
  static async connect(platform: Platform): Promise<SidecarClient> {
    const sidecar = platform.sidecar;
    if (sidecar === undefined) throw new CoreError("delete_unexpected_error", "no sidecar on this platform");
    const handle = await sidecar.start("deleter-browser");
    const ready = new Promise<Extract<SidecarEvent, { type: "ready" }>>((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new CoreError("delete_unexpected_error", "the browser helper did not answer"));
      }, HELLO_TIMEOUT_MS);
      const off = handle.onEvent((raw) => {
        const event = asEvent(raw);
        if (event?.type === "ready") {
          clearTimeout(timer);
          off();
          resolve(event);
        }
      });
    });
    await handle.send({ type: "hello", protocol: 1 } satisfies SidecarCommand);
    return new SidecarClient(handle, await ready);
  }

  get running(): boolean {
    return this.alive;
  }

  send(command: SidecarCommand): Promise<void> {
    return this.handle.send(command);
  }

  /** Listens for events; returns the unsubscribe function. */
  on(listener: (event: SidecarEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called once if the helper process exits; returns the unsubscribe function. */
  onExit(listener: () => void): () => void {
    if (!this.alive) {
      queueMicrotask(listener); // after the caller has its unsubscribe function
      return () => {};
    }
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  /** Waits for the first event `pick` accepts. Rejects on a sidecar `error` event or the timeout. */
  waitFor<T>(pick: (event: SidecarEvent) => T | null, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs === Infinity ? null : setTimeout(() => finish(() => reject(new CoreError("delete_unexpected_error", "timed out"))), timeoutMs);
      const off = this.on((event) => {
        // A failed `embed` (reading posts) is answered to its own request, not to whoever waits here.
        if (event.type === "error" && event.ref?.startsWith(EMBED_REF) === true) return;
        if (event.type === "error") return finish(() => reject(new CoreError("delete_unexpected_error", event.code)));
        const value = pick(event);
        if (value !== null) finish(() => resolve(value));
      });
      const finish = (action: () => void): void => {
        if (timer !== null) clearTimeout(timer);
        off();
        action();
      };
    });
  }

  async close(): Promise<void> {
    if (!this.alive) return;
    try {
      await this.handle.send({ type: "quit" });
    } catch {
      // already gone
    }
    await this.handle.stop().catch(() => {});
    this.alive = false;
  }
}

const shared = new WeakMap<Platform, Promise<SidecarClient>>();

/** One sidecar per app: sign-in and runs share it. A new one starts if the old one exited. */
export async function sharedSidecar(platform: Platform): Promise<SidecarClient> {
  let pending = shared.get(platform);
  if (pending !== undefined) {
    const existing = await pending.catch(() => null);
    if (existing !== null && existing.running) return existing;
  }
  pending = SidecarClient.connect(platform);
  shared.set(platform, pending);
  return pending;
}
