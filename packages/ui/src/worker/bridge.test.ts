import { CoreError } from "@erase/core";
import { describe, expect, it } from "vitest";
import { createCoreWorker } from "./clients.ts";
import { WorkerBridge, WorkerCancelled, type WorkerLike } from "./bridge.ts";
import { createInProcessWorker } from "./fake.ts";

class ManualWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  sent: Array<Record<string, unknown>> = [];
  terminated = false;
  postMessage(message: unknown): void {
    this.sent.push(message as Record<string, unknown>);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(data: unknown): void {
    this.onmessage?.({ data });
  }
}

describe("WorkerBridge", () => {
  it("runs create hooks on the current worker and on a worker started after dispose", () => {
    const workers: ManualWorker[] = [];
    const bridge = new WorkerBridge(() => {
      const w = new ManualWorker();
      workers.push(w);
      return w;
    });
    const seen: WorkerLike[] = [];
    bridge.onCreate((w) => seen.push(w));
    expect(seen).toEqual([workers[0]]);
    expect(workers[0]?.onmessage).not.toBeNull(); // the bridge set its handler before the hook ran
    bridge.dispose();
    void bridge.request({ type: "brand", description: "x" }).catch(() => {});
    expect(seen).toEqual([workers[0], workers[1]]);
  });

  it("matches replies by id and passes progress to the caller", async () => {
    const w = new ManualWorker();
    const bridge = new WorkerBridge(() => w);
    const progress: unknown[] = [];
    const a = bridge.request<string>({ type: "brand", description: "a" }, { onProgress: (e) => progress.push(e) });
    const b = bridge.request<string>({ type: "brand", description: "b" });
    const [first, second] = w.sent.map((m) => m.id as number);
    w.reply({ id: second, type: "result", result: "B" });
    w.reply({ id: first, type: "progress", event: { stage: "embed", done: 1, total: 2 } });
    w.reply({ id: first, type: "result", result: "A" });
    expect(await a).toBe("A");
    expect(await b).toBe("B");
    expect(progress).toEqual([{ stage: "embed", done: 1, total: 2 }]);
  });

  it("rejects with a CoreError when the worker reports a code", async () => {
    const w = new ManualWorker();
    const bridge = new WorkerBridge(() => w);
    const p = bridge.request({ type: "brand", description: "x" });
    w.reply({ id: w.sent[0]!.id, type: "error", message: "bad", code: "archive_invalid" });
    await expect(p).rejects.toBeInstanceOf(CoreError);
    await expect(p).rejects.toMatchObject({ code: "archive_invalid" });
  });

  it("cancels: tells the worker, rejects at once, ignores a late reply", async () => {
    const w = new ManualWorker();
    const bridge = new WorkerBridge(() => w);
    const controller = new AbortController();
    const p = bridge.request({ type: "brand", description: "x" }, { signal: controller.signal });
    const id = w.sent[0]!.id;
    controller.abort();
    await expect(p).rejects.toBeInstanceOf(WorkerCancelled);
    expect(w.sent[1]).toMatchObject({ type: "cancel", target: id });
    expect(() => w.reply({ id, type: "result", result: 1 })).not.toThrow();
  });

  it("rejects everything when the worker dies, and starts a new one afterwards", async () => {
    const workers: ManualWorker[] = [];
    const bridge = new WorkerBridge(() => {
      const w = new ManualWorker();
      workers.push(w);
      return w;
    });
    const p = bridge.request({ type: "brand", description: "x" });
    workers[0]!.onerror?.({ message: "boom" });
    await expect(p).rejects.toThrow("boom");
    bridge.dispose();
    expect(workers[0]!.terminated).toBe(true);
    void bridge.request({ type: "brand", description: "y" }).catch(() => undefined);
    expect(workers).toHaveLength(2);
  });

  it("is generic over messages the core does not know yet", async () => {
    const w = new ManualWorker();
    const bridge = new WorkerBridge<{ id: number; type: "discover"; n: number }, { id: number; type: string }, { stage: string }>(() => w);
    const p = bridge.request<number>({ type: "discover", n: 3 });
    expect(w.sent[0]).toMatchObject({ type: "discover", n: 3 });
    w.reply({ id: w.sent[0]!.id, type: "result", result: 7 });
    expect(await p).toBe(7);
  });
});

describe("core worker client (in-process, fake embedder)", () => {
  it("analyzes a tiny archive end to end through the real message handler", async () => {
    const tweets = Array.from({ length: 30 }, (_, i) => ({
      tweet: {
        id_str: String(1700000000000000000n + BigInt(i)),
        created_at: "Mon Jan 15 10:00:00 +0000 2024",
        full_text: i % 2 === 0 ? `football match goal team win number ${i}` : `رأيت مباراة كرة القدم والفريق فاز ${i}`,
        favorite_count: String(i),
        retweet_count: "0",
        entities: { hashtags: [], user_mentions: [], urls: [] },
      },
    }));
    const input = {
      "data/tweets.js": `window.YTD.tweets.part0 = ${JSON.stringify(tweets)}`,
      "data/account.js": `window.YTD.account.part0 = [{"account":{"accountId":"42","username":"erase_test","accountDisplayName":"E"}}]`,
    };
    const core = createCoreWorker(createInProcessWorker);
    const stages: string[] = [];
    const analysis = await core.analyze(input, { k: 5 }, { onProgress: (e) => "stage" in e && stages.push(e.stage) });
    expect(analysis.archive.posts).toHaveLength(30);
    expect(stages).toContain("embed");
    core.dispose();
  });
});
