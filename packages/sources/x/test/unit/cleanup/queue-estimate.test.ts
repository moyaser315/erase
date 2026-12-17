import { describe, expect, it } from "vitest";
import {
  ApiPacer,
  DeletionQueue,
  MemoryQueueStorage,
  NO_RATE,
  checkSelection,
  confirmationPhrase,
  countDeletions,
  apiDeletionStatus,
  estimateApi,
  planApiDeletion,
  resolveXApiSettings,
  resolveXApiSettingsReport,
  retryFailed,
  apiSpentUsd,
  type DeletionCounts,
  type QueueEntry,
  type RequestRecord,
} from "./core-and-x.ts";
import { OWNER_ID, codeOf, selectionOf, viewOf } from "./helpers.ts";

const entry = (over: Partial<QueueEntry> & { id: string }): QueueEntry => ({
  state: "pending",
  source_id: null,
  looked_up: false,
  attempts: 0,
  error: null,
  updated_at: "",
  ...over,
});

const record = (at: number, over: Partial<RequestRecord> = {}): RequestRecord => ({
  at,
  kind: "delete_post",
  outcome: "ok",
  http_status: 200,
  rate: NO_RATE,
  billed_items: 0,
  ...over,
});

describe("settings", () => {
  it("clamps every value that would raise a limit, and says which", () => {
    const { settings, clamped } = resolveXApiSettingsReport({
      requestsPerWindow: 51,
      windowS: 899,
      lookupBatchSize: 101,
      maxConsecutiveErrors: 6,
      resetMarginS: 0,
      backoffJitter: 9,
    });
    expect(settings).toMatchObject({
      requestsPerWindow: 50,
      windowS: 900,
      lookupBatchSize: 100,
      maxConsecutiveErrors: 5,
      resetMarginS: 1,
      backoffJitter: 1,
    });
    expect(clamped.sort()).toEqual(
      ["backoffJitter", "lookupBatchSize", "maxConsecutiveErrors", "requestsPerWindow", "resetMarginS", "windowS"].sort(),
    );
    expect(resolveXApiSettings({ requestsPerWindow: Number.NaN }).requestsPerWindow).toBe(50);
    expect(resolveXApiSettings({ requestsPerWindow: 10, windowS: 1800 })).toMatchObject({ requestsPerWindow: 10, windowS: 1800 });
    expect(resolveXApiSettingsReport().clamped).toEqual([]);
  });

  it("endpoints must be X over https (or loopback http) and the callback local", () => {
    expect(() => resolveXApiSettings({ authorizeUrl: "https://evil.example/oauth" })).toThrow();
    expect(() => resolveXApiSettings({ tokenPath: "//evil.example/x" })).toThrow();
    expect(() => resolveXApiSettings({ callbackHost: "example.com" })).toThrow();
    // loopback http is for tests only: never from settings, only when a test passes the flag
    expect(() => resolveXApiSettings({ apiBase: "http://127.0.0.1:9" })).toThrow();
    expect(() => resolveXApiSettings({ authorizeUrl: "http://localhost:9/authorize" })).toThrow();
    expect(() => resolveXApiSettings({ apiBase: "http://127.0.0.1:9", testLoopback: true } as never)).toThrow();
    expect(resolveXApiSettings({ apiBase: "http://127.0.0.1:9" }, { testLoopback: true }).apiBase).toBe("http://127.0.0.1:9");
    // a plain copy of settings (as a settings file or a message would give) is checked again; the object we resolved is not
    const resolved = resolveXApiSettings({ apiBase: "http://127.0.0.1:9" }, { testLoopback: true });
    expect(resolveXApiSettings(resolved)).toBe(resolved);
    expect(() => resolveXApiSettings({ ...resolved })).toThrow();
    expect(() => resolveXApiSettings(JSON.parse(JSON.stringify(resolved)))).toThrow();
  });
});

describe("estimate", () => {
  const counts = (over: Partial<DeletionCounts>): DeletionCounts => ({
    posts: 0,
    replies: 0,
    reposts: 0,
    repostsToLookUp: 0,
    skippedDeleted: 0,
    alreadyFinished: 0,
    ...over,
  });

  it("matches Python for 1000 posts and 100 reposts", () => {
    const e = estimateApi(counts({ posts: 1000, reposts: 100, repostsToLookUp: 100 }), resolveXApiSettings());
    expect(e.requests).toEqual({ me: 1, delete_post: 1000, lookup_reposts: 1, unrepost: 100 });
    expect([e.costLowUsd, e.costHighUsd]).toEqual([11.01, 11.51]);
    expect([e.pricesVerified, e.pricingUrl]).toEqual(["2026-12-13", "https://docs.x.com/x-api/getting-started/pricing"]);
    expect(e.durationS).toBe(999 * 18); // 50 per 15 minutes on the busiest endpoint
    expect(estimateApi(counts({ posts: 0 }), resolveXApiSettings()).durationS).toBe(0);
  });

  it("lower limits make it slower", () => {
    const slow = resolveXApiSettings({ requestsPerWindow: 10 });
    expect(estimateApi(counts({ posts: 11 }), slow).durationS).toBe(10 * 90);
  });

  it("counts skip deleted, finished and failed posts; reposts with a known source need no lookup", () => {
    const items: Array<[string, "post" | "repost"]> = [
      ["1", "post"],
      ["2", "post"],
      ["3", "post"],
      ["4", "repost"],
      ["5", "repost"],
    ];
    const view = { ...viewOf(...items), deletedIds: new Set(["9"]) };
    const sel = selectionOf(...items, ["9", "post"]);
    const entries = [
      entry({ id: "1", state: "done" }),
      entry({ id: "2", state: "failed" }),
      entry({ id: "5", source_id: "55", looked_up: true }),
    ];
    expect(countDeletions(sel, view, entries)).toEqual({
      posts: 1,
      replies: 0,
      reposts: 2,
      repostsToLookUp: 1,
      skippedDeleted: 1,
      alreadyFinished: 1,
    });
  });

  it("the dry-run plan lists each post with its text, Arabic, Arabizi and mixed alike", () => {
    const items: Array<[string, "post" | "reply" | "repost"]> = [
      ["1", "post"],
      ["2", "reply"],
      ["3", "repost"],
    ];
    const view = viewOf(...items);
    const plan = planApiDeletion(selectionOf(...items), view, [], resolveXApiSettings());
    expect(plan.steps.map((s) => [s.id, s.action])).toEqual([
      ["1", "DELETE /2/tweets/1"],
      ["2", "DELETE /2/tweets/2"],
      ["3", "GET /2/tweets?ids=3 (batched), then DELETE /2/users/<your id>/retweets/<source id>"],
    ]);
    expect(plan.steps.map((s) => s.text)).toEqual([
      "الحمد لله على كل حال",
      "ana msh 3aref leh keda",
      "Shipping today 🚀 مع الفريق",
    ]);
  });

  it("the confirmation phrase is exactly `delete N posts`", () => {
    expect(confirmationPhrase(1)).toBe("delete 1 posts");
    expect(confirmationPhrase(112)).toBe("delete 112 posts");
  });

  it("check_selection refuses another account, unknown posts and a wrong kind", () => {
    const view = viewOf(["1", "post"]);
    expect(() => checkSelection(selectionOf(["1", "post"]), view)).not.toThrow();
    expect(() => checkSelection({ account_id: "7", items: [] }, view)).toThrow();
    expect(() => checkSelection(selectionOf(["2", "post"]), view)).toThrow();
    expect(() => checkSelection(selectionOf(["1", "reply"]), view)).toThrow();
    expect(() => checkSelection(selectionOf(["1", "post"]), { ...view, accountId: null })).toThrow();
    expect(OWNER_ID).toBe("4242");
  });

  it("status counts, spend and time left; retry puts failed posts back", async () => {
    const items: Array<[string, "post"]> = [["1", "post"], ["2", "post"], ["3", "post"]];
    const view = viewOf(...items);
    const sel = selectionOf(...items);
    const queue = await DeletionQueue.open(new MemoryQueueStorage());
    await queue.save(entry({ id: "1", state: "done" }));
    await queue.save(entry({ id: "2", state: "failed", error: "x_forbidden" }));
    await queue.save(entry({ id: "3" }));
    await queue.logRequest(record(1, { kind: "me" }));
    await queue.logRequest(record(2));
    await queue.logRequest(record(3, { kind: "lookup_reposts", billed_items: 4 }));
    await queue.logRequest(record(4, { outcome: "rate_limited", http_status: 429 }));
    const status = apiDeletionStatus(sel, view, queue, resolveXApiSettings());
    expect(status.counts).toEqual({ pending: 1, done: 1, gone: 0, failed: 1 });
    expect(status.spentUsd).toBe(0.04); // me + delete + 4 looked-up posts; the 429 costs nothing
    expect(status.failed).toEqual([{ id: "2", kind: "post", text: view.posts.get("2")?.text, error: "x_forbidden" }]);
    expect(await retryFailed(sel, queue)).toBe(1);
    expect(queue.get("2")).toMatchObject({ state: "pending", error: null });
    expect(apiSpentUsd([], resolveXApiSettings())).toBe(0);
  });
});

describe("pacer", () => {
  const s = resolveXApiSettings();

  it("spaces each endpoint and honors headers", () => {
    const pacer = new ApiPacer(s, [record(100)]);
    expect(pacer.readyAt("delete_post")).toBe(118);
    expect(pacer.readyAt("unrepost")).toBe(0); // its own window
    pacer.record(record(118, { rate: { remaining: 0, reset_at: 500, retry_after_s: null } }));
    expect(pacer.readyAt("delete_post")).toBe(505);
    pacer.record(record(505, { outcome: "rate_limited", rate: { remaining: null, reset_at: 400, retry_after_s: null } }));
    expect(pacer.readyAt("delete_post")).toBe(523); // a reset in the past never shortens the spacing
  });

  it("a 429 waits until reset or Retry-After plus the margin, never sooner", () => {
    const reset = new ApiPacer(s, [record(0, { outcome: "rate_limited", rate: { remaining: 0, reset_at: 600, retry_after_s: null } })]);
    expect(reset.readyAt("delete_post")).toBe(605);
    const retry = new ApiPacer(s, [record(0, { outcome: "rate_limited", rate: { remaining: null, reset_at: 600, retry_after_s: 120 } })]);
    expect(retry.readyAt("delete_post")).toBe(125);
    const none = new ApiPacer(s, [record(0, { outcome: "rate_limited" })]);
    expect(none.readyAt("delete_post")).toBe(905);
  });

  it("backs off exponentially across endpoints, capped, resets on success; jitter only adds", () => {
    const fast = resolveXApiSettings({ backoffBaseS: 2, backoffMaxS: 10, backoffJitter: 0 });
    const pacer = new ApiPacer(fast, []);
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      pacer.record(record(1000, { outcome: "transient_error", http_status: 503 }));
      times.push(pacer.readyAt("unrepost"));
    }
    expect(times).toEqual([1002, 1004, 1008, 1010, 1010]);
    pacer.record(record(2000));
    pacer.record(record(2000, { outcome: "transient_error" }));
    expect(pacer.readyAt("unrepost")).toBe(2002);
    const jittery = new ApiPacer(resolveXApiSettings({ backoffBaseS: 10, backoffJitter: 0.5 }), [], () => 1);
    jittery.record(record(0, { outcome: "transient_error" }));
    expect(jittery.readyAt("unrepost")).toBe(15);
  });
});

describe("queue", () => {
  it("keeps the last state per id and survives a torn line", async () => {
    const storage = new MemoryQueueStorage();
    const queue = await DeletionQueue.open(storage, () => Date.UTC(2026, 11, 19, 10, 0, 0));
    await queue.add(["1", "2", "3"]);
    expect(await queue.add(["3", "4"])).toBe(1);
    await queue.save(entry({ id: "2", state: "done", attempts: 1 }));
    storage.queueText += '{"id": "3", "sta'; // torn
    const reopened = await DeletionQueue.open(storage);
    expect(reopened.entries().map((e) => [e.id, e.state])).toEqual([
      ["1", "pending"],
      ["2", "done"],
      ["3", "pending"],
      ["4", "pending"],
    ]);
    expect(reopened.get("2")?.updated_at).toBe("2026-12-19T10:00:00Z");
    await reopened.save(entry({ id: "3", state: "gone" }));
    expect(storage.queueText).toContain('\n{"id":"3","state":"gone"'); // the torn tail got its own line
    expect((await DeletionQueue.open(storage)).get("3")?.state).toBe("gone");
  });

  it("reads and writes the Python file format", async () => {
    const storage = new MemoryQueueStorage();
    storage.queueText =
      '{"id":"901","state":"pending","source_id":null,"looked_up":false,"attempts":0,"error":null,"updated_at":"2026-12-13T10:00:00Z"}\n' +
      '{"id":"902","state":"failed","source_id":"556","looked_up":true,"attempts":2,"error":"x_forbidden","updated_at":"2026-12-13T10:00:01Z"}\n';
    storage.requestsText =
      '{"at":1000000.5,"kind":"lookup_reposts","outcome":"ok","http_status":200,"rate":{"remaining":49,"reset_at":1000900.0,"retry_after_s":null},"billed_items":2}\n';
    const queue = await DeletionQueue.open(storage);
    expect(queue.get("902")).toMatchObject({ state: "failed", source_id: "556", error: "x_forbidden", attempts: 2 });
    expect(queue.requests()).toEqual([
      { at: 1000000.5, kind: "lookup_reposts", outcome: "ok", http_status: 200, rate: { remaining: 49, reset_at: 1000900, retry_after_s: null }, billed_items: 2 },
    ]);
    expect(queue.requests(2_000_000)).toEqual([]);
    await queue.save(entry({ id: "901", state: "done" }));
    await queue.logRequest(record(1000001));
    const lastQueue = JSON.parse(storage.queueText.trim().split("\n").at(-1) ?? "{}") as Record<string, unknown>;
    // Exactly the Python QueueEntry fields, in its order (Python rejects anything else).
    expect(Object.keys(lastQueue)).toEqual(["id", "state", "source_id", "looked_up", "attempts", "error", "updated_at"]);
    const lastReq = JSON.parse(storage.requestsText.trim().split("\n").at(-1) ?? "{}") as Record<string, unknown>;
    expect(Object.keys(lastReq)).toEqual(["at", "kind", "outcome", "http_status", "rate", "billed_items"]);
  });

  it("a complete line that is not a valid entry stops the load; planted values never load", async () => {
    const bad = [
      '{"id": "500", "state": "pending", "source_id": "../../../tweets/999", "looked_up": true}\n',
      '{"id": "901", "kind": "post", "state": "pending"}\n',
      '{"id": "1", "state": "weird"}\n',
      '{"id": "not-an-id"}\n',
      "[1,2]\n",
    ];
    for (const line of bad) {
      const storage = new MemoryQueueStorage();
      storage.queueText = line;
      expect(await codeOf(DeletionQueue.open(storage)), line).toBe("delete_queue_invalid");
    }
    const storage = new MemoryQueueStorage();
    storage.requestsText = '{"at": 1, "kind": "nope", "outcome": "ok"}\n';
    expect(await codeOf(DeletionQueue.open(storage))).toBe("delete_queue_invalid");
  });

  it("one run lock per account", async () => {
    const shared = { locked: false };
    const a = await DeletionQueue.open(new MemoryQueueStorage(shared));
    const b = await DeletionQueue.open(new MemoryQueueStorage(shared));
    expect(await a.lock()).toBe(true);
    expect(await a.lock()).toBe(false); // already held by this instance
    expect(await codeOf(b.lock())).toBe("delete_already_running");
    expect(await codeOf(retryFailed(selectionOf(["1", "post"]), b))).toBe("delete_already_running");
    await a.unlock();
    expect(await b.lock()).toBe(true);
    await b.unlock();
  });

  it("lock reloads, so a run holds every earlier run's writes", async () => {
    const storage = new MemoryQueueStorage();
    const a = await DeletionQueue.open(storage);
    const b = await DeletionQueue.open(storage);
    await a.add(["1"]);
    expect(b.entries()).toEqual([]);
    await b.lock();
    expect(b.entries().map((e) => e.id)).toEqual(["1"]);
    await b.unlock();
  });
});
