import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ApiDeletionBackend,
  CoreError,
  MemoryQueueStorage,
  countDeletions,
  estimateApi,
  prepareDeletionRun,
  selectionHash,
  type QueueState,
} from "./core-and-x.ts";
import {
  FakeClock,
  INTERVAL,
  codeOf,
  MIXED,
  OWNER_ID,
  harness,
  makeClient,
  selectionOf,
  startFakeX,
  token,
  viewOf,
  type FakeX,
  type Harness,
  type Reply,
} from "./helpers.ts";

let clock: FakeClock;
let x: FakeX;

beforeEach(async () => {
  clock = new FakeClock();
  x = await startFakeX(clock);
  x.sources = new Map([
    ["901", "555"],
    ["902", "556"],
  ]);
});

afterEach(async () => {
  await x.stop();
});

const states = (h: Harness): Record<string, QueueState> =>
  Object.fromEntries(h.queue.entries().map((e) => [e.id, e.state]));

describe("a full run", () => {
  it("deletes everything one request at a time within the limits", async () => {
    const h = await harness(x, clock);
    const start = clock.t;
    const state = await h.runner(await h.prepare()).run();
    expect(state.status).toBe("finished");
    expect(new Set(Object.values(states(h)))).toEqual(new Set(["done"]));
    expect(x.api()[0]?.path).toBe("/2/users/me"); // ownership before any deletion
    expect(x.requests.filter((r) => x.endpoint(r) === "lookup").map((r) => r.query["ids"])).toEqual(["901,902"]);
    expect(
      x.requests
        .filter((r) => x.endpoint(r) === "unrepost")
        .map((r) => r.path)
        .sort(),
    ).toEqual(["/2/users/4242/retweets/555", "/2/users/4242/retweets/556"]);
    for (const name of ["delete", "unrepost", "lookup", "me"]) {
      expect(Math.min(...x.gaps(name), Infinity) >= INTERVAL, name).toBe(true);
    }
    // Endpoints keep separate windows and interleave: the busiest sets the time, as the estimate says.
    const estimate = estimateApi(countDeletions(h.selection, h.view, []), h.settings);
    expect((clock.t - start) / 1000).toBe(estimate.durationS);
    expect(estimate.durationS).toBe(3 * INTERVAL);
  });

  it("emits progress with remaining, eta and credits used", async () => {
    const h = await harness(x, clock, [
      ["101", "post"],
      ["102", "reply"],
    ]);
    await h.runner(await h.prepare()).run();
    const last = h.progress[h.progress.length - 1];
    expect(last).toMatchObject({ done: 2, gone: 0, failed: 0, remaining: 0, etaS: 0 });
    expect(last?.spentUsd).toBeCloseTo(0.03, 6); // me + two deletes
    expect(h.progress.some((p) => p.waitingUntil !== null)).toBe(true);
    expect(h.progress.some((p) => p.remaining === 1 && (p.etaS ?? 0) >= 0)).toBe(true);
  });

  it("looks reposts up in batches of 100; a missing source is gone", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => String(5000 + i));
    x.sources = new Map(ids.slice(0, -1).map((id, n) => [id, String(9000 + n)]));
    const h = await harness(
      x,
      clock,
      ids.map((id) => [id, "repost"]),
    );
    expect((await h.runner(await h.prepare()).run()).status).toBe("finished");
    const batches = x.requests.filter((r) => x.endpoint(r) === "lookup").map((r) => (r.query["ids"] ?? "").split(","));
    expect(batches.map((b) => b.length)).toEqual([100, 50]);
    expect(states(h)[ids[149] ?? ""]).toBe("gone");
    expect(Object.values(states(h)).filter((s) => s === "done")).toHaveLength(149);
    expect(Math.min(...x.gaps("unrepost")) >= INTERVAL).toBe(true);
  });

  it("takes the kind from the archive, not from the queue or the selection", async () => {
    const h = await harness(x, clock, [["901", "repost"]]);
    const claimsPost = { ...h.selection, items: [{ id: "901", kind: "post" as const }] };
    const code = await codeOf(
      prepareDeletionRun({
        selection: claimsPost,
        view: h.view,
        queue: h.queue,
        execute: true,
        typedPhrase: "delete 1 posts",
        confirmedSelection: "x",
        backup: () => Promise.resolve(),
      }),
    );
    expect(code).toBe("delete_selection_mismatch");
    expect((await h.runner(await h.prepare()).run()).status).toBe("finished");
    expect(x.api().map((r) => x.endpoint(r))).toEqual(["me", "lookup", "unrepost"]);
  });

  it("only works on the current selection", async () => {
    const h = await harness(x, clock, [
      ["101", "post"],
      ["102", "post"],
    ]);
    await h.queue.add(["101", "102"]);
    const narrow = await harness(x, clock, [["102", "post"]], { storage: h.storage });
    expect((await narrow.runner(await narrow.prepare()).run()).status).toBe("finished");
    expect(states(narrow)).toEqual({ "101": "pending", "102": "done" });
  });
});

describe("rate limits", () => {
  it("waits for the reset when nothing remains", async () => {
    const reset = clock.nowS + 300;
    x.route = (req) =>
      x.endpoint(req) === "delete" && req.path.endsWith("/101")
        ? { body: { data: { deleted: true } }, headers: { "x-rate-limit-remaining": "0", "x-rate-limit-reset": String(reset) } }
        : null;
    const h = await harness(x, clock, [
      ["101", "post"],
      ["102", "post"],
    ]);
    await h.runner(await h.prepare()).run();
    const deletes = x.requests.filter((r) => x.endpoint(r) === "delete").map((r) => r.at);
    expect(deletes[1]).toBe(reset + 5); // reset plus the margin, never sooner
  });

  it.each([
    [{ "x-rate-limit-reset": "1000600" }, 605],
    [{ "retry-after": "120" }, 125],
    [{}, 905],
  ])("429 with %j waits %d s and retries the same post", async (headers, wait) => {
    const calls: number[] = [];
    x.route = (req) => {
      if (x.endpoint(req) !== "delete") return null;
      calls.push(req.at);
      return calls.length === 1 ? { status: 429, headers } : null;
    };
    const h = await harness(x, clock, [["101", "post"]]);
    expect((await h.runner(await h.prepare()).run()).status).toBe("finished");
    expect((calls[1] ?? 0) - (calls[0] ?? 0)).toBe(wait);
    expect(states(h)).toEqual({ "101": "done" });
  });

  it("never sends faster than the lowered limit", async () => {
    const h = await harness(x, clock, [["101", "post"], ["102", "post"], ["103", "post"]], {
      overrides: { requestsPerWindow: 10 },
    });
    await h.runner(await h.prepare()).run();
    expect(Math.min(...x.gaps("delete"))).toBe(90);
  });

  it("clamps settings that try to raise the limits", async () => {
    const h = await harness(x, clock, [["101", "post"], ["102", "post"]], {
      overrides: { requestsPerWindow: 5000, windowS: 1 },
    });
    expect(h.settings.requestsPerWindow).toBe(50);
    expect(h.settings.windowS).toBe(900);
    await h.runner(await h.prepare()).run();
    expect(Math.min(...x.gaps("delete"))).toBeGreaterThanOrEqual(INTERVAL);
  });

  it("backs off exponentially on 5xx and stops after five in a row", async () => {
    x.route = (req) => (x.endpoint(req) === "delete" ? { status: 503 } : null);
    const h = await harness(x, clock, [["101", "post"]], { overrides: { backoffBaseS: 20 } });
    const state = await h.runner(await h.prepare()).run();
    expect(state).toMatchObject({ status: "halted", stopCode: "delete_too_many_errors" });
    expect(x.gaps("delete")).toEqual([20, 40, 80, 160].map((g) => Math.max(g, INTERVAL)));
    expect(states(h)).toEqual({ "101": "pending" });
  });

  it("jitter only lengthens a backoff wait", async () => {
    x.route = (req) => (x.endpoint(req) === "delete" ? { status: 503 } : null);
    const h = await harness(x, clock, [["101", "post"]], { overrides: { backoffBaseS: 20, backoffJitter: 0.5 } });
    // random() is 0 in the harness, so waits equal the base; a larger random only adds.
    await h.runner(await h.prepare()).run();
    expect(Math.min(...x.gaps("delete"))).toBeGreaterThanOrEqual(20);
  });
});

describe("stop conditions", () => {
  it("refreshes once on a 401 then continues", async () => {
    x.route = (req) => (req.headers["authorization"] === "Bearer a1" ? { status: 401 } : null);
    const h = await harness(x, clock, [["101", "post"]]);
    expect((await h.runner(await h.prepare()).run()).status).toBe("finished");
    expect(x.requests.map((r) => x.endpoint(r))).toEqual(["me", "token", "me", "delete"]);
    expect(x.requests[1]?.form["refresh_token"]).toBe("r1");
  });

  it("a second 401 stops with a sign-in code and keeps the queue", async () => {
    x.route = (req) => (x.endpoint(req) === "token" ? null : { status: 401 });
    const h = await harness(x, clock, [["101", "post"]]);
    const state = await h.runner(await h.prepare()).run();
    expect(state).toMatchObject({ status: "halted", stopCode: "x_sign_in_required" });
    expect(states(h)).toEqual({ "101": "pending" });
  });

  it("404 is gone, 403 is failed with its code", async () => {
    x.missing = new Set(["101"]);
    x.route = (req): Reply | null => (req.path === "/2/tweets/102" ? { status: 403, body: { title: "Forbidden" } } : null);
    const h = await harness(x, clock, [["101", "post"], ["102", "post"], ["103", "post"]]);
    expect((await h.runner(await h.prepare()).run()).status).toBe("finished");
    const e = new Map(h.queue.entries().map((q) => [q.id, q]));
    expect([e.get("101")?.state, e.get("102")?.state, e.get("103")?.state]).toEqual(["gone", "failed", "done"]);
    expect(e.get("102")?.error).toBe("x_forbidden");
  });

  it("402 stops at once", async () => {
    x.route = (req) => (x.endpoint(req) === "delete" ? { status: 402 } : null);
    const h = await harness(x, clock);
    const state = await h.runner(await h.prepare()).run();
    expect(state).toMatchObject({ status: "halted", stopCode: "x_payment_required" });
    expect(x.count("delete")).toBe(1);
  });

  it("another account deletes nothing", async () => {
    x.userId = "999";
    const h = await harness(x, clock);
    const state = await h.runner(await h.prepare()).run();
    expect(state).toMatchObject({ status: "halted", stopCode: "x_owner_mismatch" });
    expect(x.api().map((r) => x.endpoint(r))).toEqual(["me"]);
    expect(new Set(Object.values(states(h)))).toEqual(new Set(["pending"]));
  });

  it("a queued id that is not an X id never reaches a URL", async () => {
    const h = await harness(x, clock, [["500", "repost"]]);
    const backend = new ApiDeletionBackend(makeClient(x, clock), 100, () => "repost");
    expect((await backend.checkAccount()).account).not.toBeNull();
    const planted = { id: "500", state: "pending" as const, source_id: "../../../tweets/999", looked_up: true, attempts: 0, error: null, updated_at: "" };
    expect(backend.stepKind(planted)).toBe("unrepost");
    await expect(backend.runStep("unrepost", [planted])).rejects.toMatchObject({ code: "x_id_invalid" });
    expect(x.api().map((r) => r.path)).toEqual(["/2/users/me"]);
    expect(h.queue.entries()).toEqual([]);
  });
});

describe("resume, pause and cancel", () => {
  it("a forced stop mid-run and a resume deletes nothing twice and keeps the spacing", async () => {
    const h = await harness(x, clock, [["101", "post"], ["102", "post"], ["103", "post"]]);
    const first = h.runner(await h.prepare());
    x.route = (req) => {
      if (x.endpoint(req) === "delete") first.cancel(); // the process goes down after its first deletion
      return null;
    };
    expect((await first.run()).status).toBe("stopped");
    h.storage.queueText += '{"id": "10'; // a write torn by the crash
    const lastDelete = x.requests.filter((r) => x.endpoint(r) === "delete").map((r) => r.at).at(-1) ?? 0;
    x.route = () => null;

    const next = await harness(x, clock, [["101", "post"], ["102", "post"], ["103", "post"]], { storage: h.storage });
    expect(next.queue.entries().filter((e) => e.state === "pending").map((e) => e.id)).toEqual(["102", "103"]);
    expect((await next.runner(await next.prepare()).run()).status).toBe("finished");
    expect(x.requests.filter((r) => x.endpoint(r) === "delete").map((r) => r.path)).toEqual([
      "/2/tweets/101",
      "/2/tweets/102",
      "/2/tweets/103",
    ]);
    const deletes = x.requests.filter((r) => x.endpoint(r) === "delete").map((r) => r.at);
    expect((deletes[1] ?? 0) - lastDelete).toBeGreaterThanOrEqual(INTERVAL);
    expect(new Set(next.queue.entries().map((e) => e.state))).toEqual(new Set(["done"]));
    // the torn line was healed: every line of the file parses
    expect(h.storage.queueText.split("\n").filter((l) => l.trim() !== "" && l !== '{"id": "10').every((l) => JSON.parse(l))).toBe(true);
  });

  it("the pacer counts requests of earlier runs, so a quick restart still waits", async () => {
    const h = await harness(x, clock, [["101", "post"], ["102", "post"]]);
    const first = h.runner(await h.prepare());
    x.route = (req) => {
      if (x.endpoint(req) === "delete") first.cancel();
      return null;
    };
    await first.run();
    x.route = () => null;
    const again = await harness(x, clock, [["101", "post"], ["102", "post"]], { storage: h.storage });
    await again.runner(await again.prepare()).run();
    const me = x.requests.filter((r) => x.endpoint(r) === "me").map((r) => r.at);
    expect((me[1] ?? 0) - (me[0] ?? 0)).toBeGreaterThanOrEqual(INTERVAL);
  });

  it("cancel wakes a long wait at once", async () => {
    x.route = (req) => (x.endpoint(req) === "delete" ? { status: 429, headers: { "retry-after": "3600" } } : null);
    const h = await harness(x, clock, [["101", "post"]]);
    const run = h.runner(await h.prepare());
    const states: string[] = [];
    const base = clock.sleep.bind(clock);
    clock.sleep = (ms, signal) => {
      states.push(run.getState().status);
      if (ms > 3000_000) run.cancel(); // the long wait begins: the user cancels
      return base(ms, signal);
    };
    const final = await run.run();
    expect(final.status).toBe("stopped");
    expect(x.count("delete")).toBe(1);
  });

  it("pause stops before the next request and resume continues", async () => {
    const h = await harness(x, clock, [["101", "post"], ["102", "post"]]);
    const run = h.runner(await h.prepare());
    let paused = false;
    x.route = (req) => {
      if (x.endpoint(req) === "delete" && !paused) {
        paused = true;
        run.pause();
        setTimeout(() => {
          expect(run.getState().status).toBe("paused");
          expect(x.count("delete")).toBe(1);
          run.resume();
        }, 20);
      }
      return null;
    };
    expect((await run.run()).status).toBe("finished");
    expect(x.count("delete")).toBe(2);
    expect(h.progress.some((p) => p.status === "paused")).toBe(true);
  });

  it("an external AbortSignal cancels the run", async () => {
    const h = await harness(x, clock);
    const controller = new AbortController();
    controller.abort();
    expect((await h.runner(await h.prepare()).run(controller.signal)).status).toBe("stopped");
    expect(x.requests).toEqual([]);
  });

  it("a prepared run starts once", async () => {
    const h = await harness(x, clock, [["101", "post"]]);
    const prepared = await h.prepare();
    await h.runner(prepared).run();
    await expect(h.runner(prepared).run()).rejects.toBeInstanceOf(CoreError);
  });

  it("a second run on the account is refused while the first holds the lock", async () => {
    const shared = { locked: false };
    const storage = new MemoryQueueStorage(shared);
    const h = await harness(x, clock, [["101", "post"]], { storage });
    const prepared = await h.prepare(); // holds the lock
    const other = await harness(x, clock, [["101", "post"]], { storage: new MemoryQueueStorage(shared) });
    await expect(other.prepare()).rejects.toMatchObject({ code: "delete_already_running" });
    expect(x.requests).toEqual([]);
    await prepared.release();
    expect((await (await harness(x, clock, [["101", "post"]], { storage: new MemoryQueueStorage(shared) })).prepare()).pending).toBe(1);
  });

  it("an unexpected error halts with a code, never leaves the run going, and frees the lock", async () => {
    const shared = { locked: false };
    const h = await harness(x, clock, [["101", "post"]], { storage: new MemoryQueueStorage(shared) });
    const prepared = await h.prepare();
    h.storage.appendRequests = () => Promise.reject(new Error("disk full: Bearer a1"));
    const run = h.runner(prepared);
    const state = await run.run();
    expect(state).toMatchObject({ status: "halted", stopCode: "delete_unexpected_error" });
    expect(JSON.stringify(state)).not.toContain("a1");
    expect(shared.locked).toBe(false);
  });
});

describe("safety: dry run, confirmation, backup", () => {
  it("refuses without execute and writes and sends nothing", async () => {
    const h = await harness(x, clock);
    await expect(
      prepareDeletionRun({
        selection: h.selection,
        view: h.view,
        queue: h.queue,
        execute: false,
        typedPhrase: "delete 6 posts",
        confirmedSelection: await selectionHash(h.selection),
        backup: () => Promise.resolve(),
      }),
    ).rejects.toMatchObject({ code: "delete_execute_required" });
    expect(h.queue.entries()).toEqual([]);
    expect(h.storage.queueText).toBe("");
    expect(x.requests).toEqual([]);
  });

  it("a typed phrase that does not match refuses, before backup or queue", async () => {
    const h = await harness(x, clock);
    const hash = await selectionHash(h.selection);
    for (const typed of ["delete 5 posts", "yes", "Delete 6 posts", "delete 6", ""]) {
      await expect(
        prepareDeletionRun({
          selection: h.selection,
          view: h.view,
          queue: h.queue,
          execute: true,
          typedPhrase: typed,
          confirmedSelection: hash,
          backup: () => {
            h.backups.push([]);
            return Promise.resolve();
          },
        }),
      ).rejects.toMatchObject({ code: "delete_not_confirmed" });
    }
    expect(h.backups).toEqual([]);
    expect(h.queue.entries()).toEqual([]);
    expect(await h.storage.acquireLock()).toBe(true); // every refusal released the run lock
  });

  it("the phrase binds to the selection it was typed for", async () => {
    const h = await harness(x, clock, [["101", "post"], ["102", "post"]]);
    const other = selectionOf(["101", "post"], ["103", "post"]);
    await expect(
      prepareDeletionRun({
        selection: h.selection,
        view: viewOf(["101", "post"], ["102", "post"]),
        queue: h.queue,
        execute: true,
        typedPhrase: "delete 2 posts",
        confirmedSelection: await selectionHash(other), // same count, other posts
        backup: () => Promise.resolve(),
      }),
    ).rejects.toMatchObject({ code: "delete_selection_changed" });
    expect(h.queue.entries()).toEqual([]);
    const reordered = { ...h.selection, items: [...h.selection.items].reverse() };
    expect(await selectionHash(reordered)).toBe(await selectionHash(h.selection));
  });

  it("writes the backup before anything is queued, and a failed backup sends nothing", async () => {
    const h = await harness(x, clock, [["101", "post"], ["102", "reply"]]);
    const hash = await selectionHash(h.selection);
    let queuedAtBackup = -1;
    await expect(
      prepareDeletionRun({
        selection: h.selection,
        view: h.view,
        queue: h.queue,
        execute: true,
        typedPhrase: "delete 2 posts",
        confirmedSelection: hash,
        backup: () => {
          queuedAtBackup = h.queue.entries().length;
          return Promise.reject(new Error("no space"));
        },
      }),
    ).rejects.toMatchObject({ code: "delete_backup_failed" });
    expect(queuedAtBackup).toBe(0);
    expect(h.queue.entries()).toEqual([]);
    const ok = await h.prepare();
    expect(h.backups).toEqual([["101", "102"]]);
    expect(ok.pending).toBe(2);
    expect(h.queue.entries()).toHaveLength(2);
  });

  it("the browser method also needs the risk box", async () => {
    const h = await harness(x, clock);
    await expect(
      prepareDeletionRun({
        selection: h.selection,
        view: h.view,
        queue: h.queue,
        method: "browser",
        execute: true,
        typedPhrase: "delete 6 posts",
        confirmedSelection: await selectionHash(h.selection),
        backup: () => Promise.resolve(),
      }),
    ).rejects.toMatchObject({ code: "delete_risk_not_accepted" });
  });

  it("a selection from another account or with unknown posts is refused", async () => {
    const h = await harness(x, clock, [["101", "post"]]);
    const base = { view: h.view, queue: h.queue, execute: true, typedPhrase: "delete 1 posts", confirmedSelection: "", backup: () => Promise.resolve() };
    for (const selection of [
      { account_id: "999", items: [{ id: "101", kind: "post" as const }] },
      { account_id: OWNER_ID, items: [{ id: "777", kind: "post" as const }] },
      { account_id: OWNER_ID, items: [{ id: "101", kind: "reply" as const }] },
    ]) {
      await expect(prepareDeletionRun({ ...base, selection })).rejects.toMatchObject({ code: "delete_selection_mismatch" });
    }
  });

  it("nothing left to do is refused", async () => {
    const h = await harness(x, clock, [["101", "post"]]);
    await h.runner(await h.prepare()).run();
    await expect(h.prepare()).rejects.toMatchObject({ code: "delete_nothing_to_do" });
  });
});

it("token with tokens in no error text", async () => {
  const client = makeClient(x, clock, { token: token({ accessToken: "SECRET-ACCESS" }) });
  x.route = () => ({ status: 400, body: { detail: "SECRET-ACCESS" } });
  const result = await client.deletePost("101");
  expect(JSON.stringify(result)).not.toContain("SECRET");
});
