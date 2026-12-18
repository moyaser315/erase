import { DeletionQueue } from "@erase/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryPlatform } from "../../platform/memory.ts";
import { LOCK_HEARTBEAT_MS, LOCK_STALE_MS, lockPath } from "./run-lock.ts";
import { PlatformQueueStorage } from "./storage.ts";

const KEY = "x-12345";
const ARABIC = "نص عربي";
const ARABIZI = "ana ba7ebak ya sa7by";
const MIXED = `${ARABIC} and ${ARABIZI} 🚀`;

afterEach(() => vi.useRealTimers());

function setup() {
  const platform = memoryPlatform();
  let t = 1_800_000_000_000;
  const clock = { now: () => t, advance: (ms: number) => void (t += ms) };
  const open = (method: string, extra: { heartbeatMs?: number; onStaleTakeover?: () => void } = {}) =>
    new PlatformQueueStorage(platform, KEY, method, { now: clock.now, ...extra });
  return { platform, clock, open };
}

describe("account run lock", () => {
  it("refuses a second run of the same method for the same account", async () => {
    const { open } = setup();
    const a = open("api", { heartbeatMs: 0 });
    const b = open("api", { heartbeatMs: 0 });
    expect(await a.acquireLock()).toBe(true);
    expect(await b.acquireLock()).toBe(false);
    await a.releaseLock();
    expect(await b.acquireLock()).toBe(true);
    await b.releaseLock();
  });

  it("refuses an API run while a browser run holds the account, and the other way round", async () => {
    const { open, platform } = setup();
    const browser = open("browser", { heartbeatMs: 0 });
    const api = open("api", { heartbeatMs: 0 });
    expect(await browser.acquireLock()).toBe(true);
    expect(await api.acquireLock()).toBe(false);
    expect(JSON.parse((await platform.files.readText(lockPath(KEY))) ?? "{}")).toMatchObject({ method: "browser" });
    await browser.releaseLock();
    expect(await api.acquireLock()).toBe(true);
    expect(await open("browser", { heartbeatMs: 0 }).acquireLock()).toBe(false);
    await api.releaseLock();
  });

  it("two starts in the same tick: exactly one gets the lock", async () => {
    const { open } = setup();
    const results = await Promise.all([open("api", { heartbeatMs: 0 }), open("browser", { heartbeatMs: 0 })].map((s) => s.acquireLock()));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("another account is not blocked", async () => {
    const { open, platform, clock } = setup();
    expect(await open("api", { heartbeatMs: 0 }).acquireLock()).toBe(true);
    const other = new PlatformQueueStorage(platform, "x-67890", "api", { now: clock.now, heartbeatMs: 0 });
    expect(await other.acquireLock()).toBe(true);
  });

  it("a lock from another app window (a file, not memory) is respected", async () => {
    const { open, platform, clock } = setup();
    await platform.files.writeText(lockPath(KEY), JSON.stringify({ owner: "other-window", method: "browser", at: clock.now() - 5_000 }));
    expect(await open("api", { heartbeatMs: 0 }).acquireLock()).toBe(false);
  });

  it("takes over a stale lock only after telling the user, and not before the stale time", async () => {
    const { open, platform, clock } = setup();
    await platform.files.writeText(lockPath(KEY), JSON.stringify({ owner: "dead", method: "api", at: clock.now() }));
    const told = vi.fn();
    clock.advance(LOCK_STALE_MS - 1);
    expect(await open("api", { heartbeatMs: 0, onStaleTakeover: told }).acquireLock()).toBe(false);
    expect(told).not.toHaveBeenCalled();
    clock.advance(2);
    const taker = open("browser", { heartbeatMs: 0, onStaleTakeover: told });
    expect(await taker.acquireLock()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    expect(told.mock.calls[0]?.[0]).toMatchObject({ owner: "dead", method: "api" });
    // the new owner is in the file
    expect(JSON.parse((await platform.files.readText(lockPath(KEY))) ?? "{}").owner).not.toBe("dead");
  });

  it("treats an unreadable or future-dated lock file as stale", async () => {
    const { open, platform, clock } = setup();
    await platform.files.writeText(lockPath(KEY), "{not json");
    const told = vi.fn();
    expect(await open("api", { heartbeatMs: 0, onStaleTakeover: told }).acquireLock()).toBe(true);
    expect(told).toHaveBeenCalledWith(null, null);
    await platform.files.writeText(lockPath(KEY), JSON.stringify({ owner: "x", method: "api", at: clock.now() + 10 * LOCK_STALE_MS }));
    expect(await open("api", { heartbeatMs: 0 }).acquireLock()).toBe(true); // a future date means the clock moved: stale
  });

  it("a heartbeat keeps a long run's lock fresh, so nobody takes it over", async () => {
    vi.useFakeTimers();
    const platform = memoryPlatform();
    const a = new PlatformQueueStorage(platform, KEY, "api", { heartbeatMs: LOCK_HEARTBEAT_MS });
    const b = new PlatformQueueStorage(platform, KEY, "browser", {});
    expect(await a.acquireLock()).toBe(true);
    await vi.advanceTimersByTimeAsync(LOCK_STALE_MS * 3);
    expect(await b.acquireLock()).toBe(false);
    await a.releaseLock();
    expect(await platform.files.exists(lockPath(KEY))).toBe(false);
    expect(await b.acquireLock()).toBe(true);
    await b.releaseLock();
  });

  it("release removes the file only when it still names this owner", async () => {
    const { open, platform } = setup();
    const a = open("api", { heartbeatMs: 0 });
    expect(await a.acquireLock()).toBe(true);
    await platform.files.writeText(lockPath(KEY), JSON.stringify({ owner: "taker", method: "browser", at: 1 }));
    await a.releaseLock();
    expect(await platform.files.exists(lockPath(KEY))).toBe(true);
  });

  it("a crash leaves the queue valid: the next run takes over and resumes with what was saved", async () => {
    const { open, platform, clock } = setup();
    const crashed = open("browser", { heartbeatMs: 0 });
    const queue = await DeletionQueue.open(crashed, clock.now);
    expect(await queue.lock()).toBe(true);
    await queue.add(["101", "102", "103"]);
    const [first] = queue.entries();
    await queue.save({ ...first!, state: "done", attempts: 1 });
    // no unlock, no more heartbeat: the process is gone. A torn last line is simulated too.
    await platform.files.appendBytes("accounts/x-12345/delete/queue-browser.jsonl", new TextEncoder().encode('{"id":"10'));
    const told = vi.fn();
    clock.advance(LOCK_STALE_MS + 1);
    const next = await DeletionQueue.open(open("browser", { heartbeatMs: 0, onStaleTakeover: told }), clock.now);
    expect(await next.lock()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    expect(next.entries().map((e) => [e.id, e.state])).toEqual([["101", "done"], ["102", "pending"], ["103", "pending"]]);
    await next.unlock();
  });

  it("keeps Arabic, Arabizi and mixed post ids and text out of the lock file (ids and owner only)", async () => {
    const { open, platform } = setup();
    const a = open("api", { heartbeatMs: 0 });
    await a.acquireLock();
    await a.appendQueue(`${JSON.stringify({ note: MIXED })}\n`);
    const lock = (await platform.files.readText(lockPath(KEY))) ?? "";
    expect(Object.keys(JSON.parse(lock)).sort()).toEqual(["at", "method", "owner"]);
    expect(lock).not.toContain(ARABIC);
    expect(lock).not.toContain(ARABIZI);
  });
});
