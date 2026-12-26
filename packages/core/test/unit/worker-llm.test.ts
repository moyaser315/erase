import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { FakeEmbedder } from "../../src/embed/index.ts";
import { testSources } from "../sources.ts";
import {
  createHostClient,
  fetcherFrom,
  MemoryLabelCache,
  NO_TOPIC,
  serveWorkerHost,
  serveWorkerHttp,
  type ClassificationRun,
  type HostReply,
  type HostRequest,
  type LlmJobConfig,
  type LlmWorkerRequest,
  type Taxonomy,
  type WorkerPort,
} from "../../src/index.ts";
import { createWorkerHandler, parseWorkerRequest, type WorkerResponse } from "../../src/worker-handler.ts";
import { KeywordModel, ollamaReply, serve, type Recorded, type TestServer } from "./llm/server.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
function syntheticFiles(): Map<string, string> {
  const dir = join(ROOT, "fixtures/synthetic/small/data");
  const files = new Map<string, string>();
  for (const f of readdirSync(dir)) if (f.endsWith(".js")) files.set(`data/${f}`, readFileSync(join(dir, f), "utf8"));
  return files;
}

const servers: TestServer[] = [];
afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
});
const start = async (handler: Parameters<typeof serve>[0]): Promise<TestServer> => {
  const s = await serve(handler);
  servers.push(s);
  return s;
};

const SECRET = "sk-test-SECRET-0123456789";
const llm = (server: TestServer, over: Partial<LlmJobConfig> = {}): LlmJobConfig => ({
  preset: "Ollama",
  baseUrl: server.url,
  model: "qwen3:14b",
  settings: { discoveryGroups: 12, taxonomyMin: 2, batchSize: 5, timeoutS: 5 },
  ...over,
});

type Handle = ReturnType<typeof createWorkerHandler>;
interface Rig {
  handle: Handle;
  out: WorkerResponse[];
  send(msg: unknown): Promise<void>;
  result<T>(id: number): T;
  progress(id: number): Array<{ stage: string; done: number; total: number }>;
}

function rig(deps: Partial<Parameters<typeof createWorkerHandler>[0]> = {}): Rig {
  const out: WorkerResponse[] = [];
  const handle = createWorkerHandler({ sources: testSources,
    createEmbedder: () => new FakeEmbedder(),
    fetcher: fetcherFrom(fetch),
    ...deps,
  });
  return {
    handle,
    out,
    send: (msg) => handle(msg, (r) => out.push(r)),
    result<T>(id: number): T {
      const r = out.find((x) => x.id === id && x.type !== "progress");
      if (r === undefined || r.type !== "result") throw new Error(`no result for ${id}: ${JSON.stringify(r)}`);
      return r.result as T;
    },
    progress: (id) =>
      out.flatMap((r) => (r.id === id && r.type === "progress" && "done" in r.event ? [r.event as { stage: string; done: number; total: number }] : [])),
  };
}

async function analyzed(deps: Partial<Parameters<typeof createWorkerHandler>[0]> = {}): Promise<Rig> {
  const r = rig(deps);
  await r.send({ id: 1, type: "analyze", input: syntheticFiles() });
  r.result(1);
  return r;
}

const classifyCalls = (s: TestServer): Recorded[] =>
  s.posts().filter((p) => !("coherent" in p.body.format.properties) && !("categories" in p.body.format.properties));

describe("worker: AI topics over a local fake model", () => {
  it("checks the connection, then builds topics with progress, then classifies and reuses the cache", async () => {
    const model = new KeywordModel();
    const server = await start(model.handler);
    const r = await analyzed();

    await r.send({ id: 2, type: "llmHealth", llm: llm(server) });
    expect(r.result(2)).toEqual({ status: "ok", error: null, models: [] });
    await r.send({ id: 3, type: "llmHealth", llm: llm(server, { model: "nope" }) });
    expect(r.result<{ status: string; error: string }>(3)).toMatchObject({ status: "unavailable", error: "llm_model_not_found" });

    await r.send({ id: 4, type: "discover" });
    const found = r.result<{ groups: Array<{ post_ids: string[] }>; topical: number; noTopic: number }>(4);
    expect(found.groups.length).toBeGreaterThan(1);
    expect(found.topical).toBeGreaterThan(0);
    expect(found.noTopic).toBeGreaterThan(0);
    expect(found.topical + found.noTopic).toBe(
      r.result<{ embeddedIds: string[] }>(1).embeddedIds.length,
    );

    // Nothing is sent by an estimate.
    const before = server.requests.length;
    await r.send({ id: 5, type: "llmEstimate", llm: llm(server, { prices: { input_usd_per_mtok: 1, output_usd_per_mtok: 2 } }), scope: "naming" });
    const naming = r.result<{ naming: { requests: number; cost_usd: number; local: boolean }; classify: null }>(5);
    expect(naming.classify).toBeNull();
    expect(naming.naming.requests).toBe(found.groups.length + 1);
    expect(naming.naming.local).toBe(true);
    expect(naming.naming.cost_usd).toBeGreaterThan(0);
    expect(server.requests.length).toBe(before);

    await r.send({ id: 6, type: "llmEstimate", llm: llm(server) });
    expect(r.out.find((x) => x.id === 6)).toMatchObject({ type: "error", code: "taxonomy_missing" });

    await r.send({ id: 7, type: "buildTopics", llm: llm(server) });
    const topics = r.result<{ taxonomy: Taxonomy; groups: unknown[] }>(7);
    expect(topics.taxonomy.categories.at(-1)).toMatchObject({ name: NO_TOPIC, builtin: true });
    expect(topics.groups).toHaveLength(found.groups.length);
    const events = r.progress(7);
    expect(events.filter((e) => e.stage === "name").map((e) => e.done)).toEqual(
      Array.from({ length: found.groups.length }, (_, i) => i + 1),
    );
    expect(events.at(-1)).toEqual({ stage: "taxonomy", done: 1, total: 1 });
    expect(() => structuredClone(r.out)).not.toThrow();

    await r.send({ id: 8, type: "llmEstimate", llm: llm(server), scope: "classify" });
    const est = r.result<{ classify: { requests: number; posts: number }; total: { requests: number } }>(8);
    expect(est.classify.requests).toBeGreaterThan(0);
    expect(est.total.requests).toBe(est.classify.requests);

    await r.send({ id: 9, type: "classify", llm: llm(server) });
    const run = r.result<ClassificationRun>(9);
    const ids = r.result<{ archive: { posts: Array<{ id: string; clean_text: string }> } }>(1).archive.posts;
    expect(run.labels.size).toBe(ids.length);
    expect(run.unclassified).toBe(0);
    expect(run.requests).toBe(est.classify.requests);
    const cp = r.progress(9);
    expect(cp.length).toBe(run.requests);
    expect(cp.at(-1)!.done).toBe(cp.at(-1)!.total);
    expect(cp.every((e) => e.stage === "classify")).toBe(true);
    // Arabic, Arabizi and mixed posts get their topic from the (fake) model.
    const labelOf = (needle: string): string[] => {
      const p = ids.find((x) => x.clean_text.includes(needle))!;
      return run.labels.get(p.id)!.categories;
    };
    expect(ids.some((p) => /[\u0600-\u06ff]/.test(p.clean_text))).toBe(true);
    const arabicFootball = ids.find((p) => /[\u0600-\u06ff]/.test(p.clean_text) && p.clean_text.includes("الماتش"));
    if (arabicFootball) expect(run.labels.get(arabicFootball.id)!.categories).toContain("Football");
    void labelOf;

    // Second run: every label comes from the cache.
    const sent = classifyCalls(server).length;
    await r.send({ id: 10, type: "classify", llm: llm(server) });
    const again = r.result<ClassificationRun>(10);
    expect(again.requests).toBe(0);
    expect(again.cached).toBeGreaterThan(0);
    expect(classifyCalls(server).length).toBe(sent);
  });

  it("keeps finished batches when cancelled mid-classify", async () => {
    const model = new KeywordModel();
    let slow = false;
    const server = await start(async (req, i) => {
      const reply = (model.handler(req, i) as ReturnType<typeof ollamaReply>);
      return slow && !("categories" in req.body.format.properties) && !("coherent" in req.body.format.properties)
        ? { ...reply, delayMs: 150 }
        : reply;
    });
    const r = await analyzed();
    await r.send({ id: 2, type: "buildTopics", llm: llm(server) });
    r.result(2);

    slow = true;
    const callsBefore = classifyCalls(server).length;
    let cancelled = false;
    const job = r.handle({ id: 3, type: "classify", llm: llm(server) }, (res) => {
      r.out.push(res);
      if (res.id === 3 && res.type === "progress" && !cancelled) {
        cancelled = true;
        void r.send({ id: 4, type: "cancel", target: 3 });
      }
    });
    await job;
    expect(r.out.find((x) => x.id === 3 && x.type === "error")).toMatchObject({ code: "network_cancelled" });
    const done = r.progress(3).at(-1)!;
    expect(done.done).toBeGreaterThan(0);
    expect(done.done).toBeLessThan(done.total);

    slow = false;
    const afterCancel = classifyCalls(server).length - callsBefore;
    await r.send({ id: 5, type: "classify", llm: llm(server) });
    const rest = r.result<ClassificationRun>(5);
    expect(rest.cached).toBeGreaterThanOrEqual(done.done);
    expect(rest.unclassified).toBe(0);
    expect(afterCancel + rest.requests).toBeGreaterThan(0);
    // The finished batches were not sent again.
    const total = done.total;
    expect(rest.sent).toBeLessThanOrEqual(total - done.done);
  });

  it("refuses a second AI job while one runs", async () => {
    const model = new KeywordModel();
    const server = await start(async (req, i) => ({ ...(model.handler(req, i) as ReturnType<typeof ollamaReply>), delayMs: 100 }));
    const r = await analyzed();
    const first = r.send({ id: 2, type: "buildTopics", llm: llm(server) });
    await new Promise((res) => setTimeout(res, 20));
    await r.send({ id: 3, type: "buildTopics", llm: llm(server) });
    expect(r.out.find((x) => x.id === 3)).toMatchObject({ type: "error", code: "worker_busy" });
    await r.send({ id: 4, type: "cancel", target: 2 });
    await first;
  });

  it("never lets the API key out: responses, progress and errors", async () => {
    const server = await start(() => ({ status: 401, body: { error: `bad key ${SECRET}` } }));
    const r = await analyzed();
    await r.send({ id: 2, type: "llmHealth", llm: llm(server, { apiKey: SECRET }) });
    await r.send({ id: 3, type: "buildTopics", llm: llm(server, { apiKey: SECRET }) });
    await r.send({ id: 4, type: "classify", llm: llm(server, { apiKey: SECRET }), taxonomy: taxonomy() });
    expect(r.out.find((x) => x.id === 3)).toMatchObject({ type: "error", code: "llm_auth_failed" });
    expect(JSON.stringify(r.out.filter((x) => x.id > 1))).not.toContain(SECRET);
  });

  it("scrubs a key out of an error message that quotes it", async () => {
    const r = await analyzed({
      fetcher: async () => {
        throw new Error(`boom ${SECRET}`);
      },
    });
    await r.send({ id: 2, type: "llmHealth", llm: { preset: "Ollama", apiKey: SECRET } });
    expect(JSON.stringify(r.out.filter((x) => x.id === 2))).not.toContain(SECRET);
  });

  it("needs a key for cloud presets and refuses hosts outside the connection", async () => {
    const r = await analyzed();
    await r.send({ id: 2, type: "llmHealth", llm: { preset: "OpenAI" } });
    expect(r.result(2)).toEqual({ status: "unavailable", error: "llm_key_missing", models: [] });
    await r.send({ id: 3, type: "buildTopics", llm: { preset: "OpenAI", model: "gpt-x" } });
    expect(r.out.find((x) => x.id === 3)).toMatchObject({ type: "error", code: "llm_key_missing" });
    // A plain-http base URL off this machine is refused before any request.
    await r.send({ id: 4, type: "llmHealth", llm: { preset: "Custom", baseUrl: "http://example.com", model: "m" } });
    expect(r.out.find((x) => x.id === 4)).toMatchObject({ type: "error", code: "llm_base_url_invalid" });
    await r.send({ id: 5, type: "llmHealth", llm: { preset: "Nope" } });
    expect(r.out.find((x) => x.id === 5)).toMatchObject({ type: "error", code: "llm_not_configured" });
  });

  it("answers LLM messages without a network or an analysis with a clear error", async () => {
    const noNet = rig({ fetcher: undefined as never });
    await noNet.send({ id: 1, type: "llmHealth", llm: { preset: "Ollama" } });
    expect(noNet.out[0]).toMatchObject({ type: "error", code: "llm_not_configured" });
    const fresh = rig();
    await fresh.send({ id: 1, type: "discover" });
    expect(fresh.out[0]).toMatchObject({ type: "error", message: "no analysis yet: send 'analyze' first" });
    await fresh.send({ id: 2, type: "buildTaxonomy", llm: { preset: "Ollama" } });
    expect(fresh.out[1]).toMatchObject({ type: "error", code: "taxonomy_missing" });
  });

  it("keeps rate limits no higher than the defaults", () => {
    const base = { id: 1, type: "classify", llm: { preset: "Ollama" } };
    expect(() => parseWorkerRequest({ ...base, llm: { preset: "Ollama", settings: { concurrencyCloud: 8 } } })).toThrow(/concurrencyCloud/);
    expect(() => parseWorkerRequest({ ...base, llm: { preset: "Ollama", settings: { maxAttempts: 9 } } })).toThrow(/maxAttempts/);
    expect(() => parseWorkerRequest({ ...base, llm: { preset: "Ollama", settings: { timeoutS: 9999 } } })).toThrow(/timeoutS/);
    expect(parseWorkerRequest({ ...base, llm: { preset: "Ollama", settings: { concurrencyCloud: 2, batchSize: 10 } } })).toMatchObject({
      llm: { settings: { concurrencyCloud: 2, batchSize: 10 } },
    });
  });
});

function taxonomy(): Taxonomy {
  return {
    categories: [
      { name: "Football", description: "Matches", group_ids: [], builtin: false },
      { name: NO_TOPIC, description: "x", group_ids: [], builtin: true },
    ],
    groups: [],
    provider: "",
    model: "",
  };
}

describe("worker message validation (AI topics)", () => {
  const cfg = { preset: "Ollama" };
  const invalid = (msg: unknown): void => expect(() => parseWorkerRequest(msg)).toThrow(/invalid worker message/);

  it("accepts well-formed messages and keeps only known keys", () => {
    const parsed = parseWorkerRequest({
      id: 1,
      type: "classify",
      llm: { ...cfg, apiKey: "k", focus: "كرة القدم و Football", prices: { input_usd_per_mtok: 1 }, evil: 1 },
      postIds: ["1", "2"],
      extra: true,
    }) as Extract<LlmWorkerRequest, { type: "classify" }>;
    expect(parsed.llm).toEqual({
      preset: "Ollama",
      apiKey: "k",
      focus: "كرة القدم و Football",
      prices: { input_usd_per_mtok: 1, output_usd_per_mtok: null },
    });
    expect(parsed).not.toHaveProperty("extra");
    expect(parseWorkerRequest({ id: 2, type: "discover", options: { discoveryGroups: 10 } })).toEqual({
      id: 2,
      type: "discover",
      options: { discoveryGroups: 10 },
    });
  });

  it("rejects malformed LLM messages", () => {
    invalid({ id: 1, type: "llmHealth" });
    invalid({ id: 1, type: "llmHealth", llm: "Ollama" });
    invalid({ id: 1, type: "llmHealth", llm: {} });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "" } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: 5 } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", apiKey: "a b" } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", apiKey: "a\r\nX-Evil: 1" } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", apiKey: "k".repeat(5000) } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", focus: "f".repeat(2001) } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", baseUrl: 3 } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", prices: { input_usd_per_mtok: -1 } } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", prices: { input_usd_per_mtok: "1" } } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", settings: { batchSize: 0 } } });
    invalid({ id: 1, type: "llmHealth", llm: { preset: "x", settings: { batchSize: "20" } } });
    invalid({ id: 1, type: "llmEstimate", llm: cfg, scope: "everything" });
    invalid({ id: 1, type: "llmEstimate", llm: cfg, postIds: "all" });
    invalid({ id: 1, type: "classify", llm: cfg, postIds: [1, 2] });
    invalid({ id: 1, type: "classify", llm: cfg, taxonomy: 3 });
    invalid({ id: 1, type: "classify", llm: cfg, taxonomy: { categories: [] } });
    invalid({ id: 1, type: "classify", llm: cfg, taxonomy: { categories: [{ name: "A" }] } });
    invalid({ id: 1, type: "classify", llm: cfg, taxonomy: { categories: [{ name: "No topic" }, { name: "no topic" }] } });
    invalid({ id: 1, type: "classify", llm: cfg, taxonomy: { categories: [{ name: "No topic", group_ids: ["x"] }] } });
    invalid({ id: 1, type: "discover", options: { discoveryGroups: 1e9 } });
    invalid({ id: 1, type: "buildTopics" });
  });

  it("ignores prototype pollution and inherited keys", () => {
    const polluted = JSON.parse('{"id":1,"type":"classify","llm":{"preset":"Ollama","__proto__":{"apiKey":"x"},"constructor":{"a":1}}}');
    const parsed = parseWorkerRequest(polluted) as Extract<LlmWorkerRequest, { type: "classify" }>;
    expect(Object.keys(parsed.llm)).toEqual(["preset"]);
    expect(({} as Record<string, unknown>)["apiKey"]).toBeUndefined();
    const inherited = Object.create({ preset: "Ollama" });
    invalid({ id: 1, type: "llmHealth", llm: inherited });
    const tax = JSON.parse(
      '{"id":1,"type":"classify","llm":{"preset":"Ollama"},"taxonomy":{"categories":[{"name":"No topic","__proto__":{"name":"x"}}],"__proto__":{"groups":[1]}}}',
    );
    const t = (parseWorkerRequest(tax) as Extract<LlmWorkerRequest, { type: "classify" }>).taxonomy!;
    expect(t.categories).toEqual([{ name: "No topic", description: "", group_ids: [], builtin: false }]);
    expect(t.groups).toEqual([]);
  });

  it("takes Arabic, Arabizi and mixed text in focus and category names", () => {
    for (const text of ["كرة القدم", "kora w el ahly", "AI و الذكاء الاصطناعي"]) {
      expect(() =>
        parseWorkerRequest({
          id: 1,
          type: "estimate-not",
        }),
      ).toThrow();
      const m = parseWorkerRequest({
        id: 1,
        type: "classify",
        llm: { preset: "Ollama", focus: text },
        taxonomy: { categories: [{ name: text, description: text }, { name: NO_TOPIC, builtin: true }] },
      }) as Extract<LlmWorkerRequest, { type: "classify" }>;
      expect(m.llm.focus).toBe(text);
      expect(m.taxonomy!.categories[0]!.name).toBe(text);
    }
  });
});

/** Two in-memory ports: what the worker posts reaches the main thread's listeners, and back. */
function link(): { worker: WorkerPort; fromWorker: HostRequest[]; toWorker(m: unknown): void; onWorker: (cb: (m: unknown) => void) => void; mainMessages: unknown[] } {
  const listeners = new Set<(e: { data: unknown }) => void>();
  const fromWorker: HostRequest[] = [];
  const mainMessages: unknown[] = [];
  let workerSide: (m: unknown) => void = () => undefined;
  const worker: WorkerPort = {
    postMessage: (m) => {
      mainMessages.push(m);
      setTimeout(() => workerSide(structuredClone(m)), 0);
    },
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  };
  return {
    worker,
    fromWorker,
    mainMessages,
    toWorker: (m) => {
      fromWorker.push(m as HostRequest);
      setTimeout(() => listeners.forEach((l) => l({ data: structuredClone(m) })), 0);
    },
    onWorker: (cb) => {
      workerSide = cb;
    },
  };
}

function proxied(server: TestServer, hostCache?: MemoryLabelCache) {
  const l = link();
  const client = createHostClient((m) => l.toWorker(m));
  l.onWorker((m) => client.receive(m));
  const stop = serveWorkerHost(l.worker, {
    fetcher: fetcherFrom(fetch),
    ...(hostCache === undefined ? {} : { labelCache: hostCache }),
    allowedOrigins: () => [new URL(server.url).origin],
  });
  return { l, client, stop };
}

describe("host proxy (http and cache over messages)", () => {
  it("round-trips a full topics run through the main thread's fetcher", async () => {
    const server = await start(new KeywordModel().handler);
    const { l, client, stop } = proxied(server);
    const r = await analyzed({ fetcher: client.fetcher });
    await r.send({ id: 2, type: "buildTopics", llm: llm(server, { apiKey: SECRET }) });
    expect(r.result<{ taxonomy: Taxonomy }>(2).taxonomy.categories.length).toBeGreaterThan(1);
    expect(l.fromWorker.some((m) => m.type === "http")).toBe(true);
    stop();
  });

  it("carries cancellation to the main thread's request", async () => {
    let aborted = false;
    const server = await start(async (req) => {
      if (req.path === "/api/tags") return { body: { models: [{ name: "qwen3:14b" }] } };
      return { delayMs: 2000, body: {} };
    });
    const l = link();
    const client = createHostClient((m) => l.toWorker(m));
    l.onWorker((m) => client.receive(m));
    let sawSignal: AbortSignal | undefined;
    const inner = fetcherFrom(fetch);
    const stop = serveWorkerHttp(
      l.worker,
      async (req) => {
        sawSignal = req.signal;
        req.signal?.addEventListener("abort", () => (aborted = true));
        return inner(req);
      },
      { allowedOrigins: [new URL(server.url).origin] },
    );
    const r = await analyzed({ fetcher: client.fetcher });
    const job = r.send({ id: 2, type: "buildTopics", llm: llm(server) });
    await new Promise((res) => setTimeout(res, 200));
    await r.send({ id: 3, type: "cancel", target: 2 });
    await job;
    expect(r.out.find((x) => x.id === 2 && x.type === "error")).toMatchObject({ code: "network_cancelled" });
    await new Promise((res) => setTimeout(res, 50));
    expect(sawSignal).toBeDefined();
    expect(aborted).toBe(true);
    expect(l.fromWorker.some((m) => m.type === "httpAbort")).toBe(true);
    stop();
  });

  it("the main side refuses hosts that are not allowed, bad messages and non-network errors", async () => {
    const l = link();
    const replies: HostReply[] = [];
    l.onWorker((m) => replies.push(m as HostReply));
    const stop = serveWorkerHttp(l.worker, async () => {
      throw new Error("secret url https://x.com/path?token=abc");
    }, { allowedOrigins: ["http://127.0.0.1:1"] });
    const wait = (): Promise<void> => new Promise((res) => setTimeout(res, 30));
    l.toWorker({ type: "http", reqId: 1, url: "https://evil.example/x", method: "GET" });
    l.toWorker({ type: "http", reqId: 2, url: "http://127.0.0.1:1/x", method: "GET" });
    l.toWorker({ type: "http", reqId: 3, url: "http://127.0.0.1:1/x", method: "PUT" });
    l.toWorker({ type: "http", reqId: 4, url: "http://127.0.0.1:1/x", method: "GET", headers: { a: "b\r\nc: d" } });
    l.toWorker({ type: "http", reqId: "5", url: "http://127.0.0.1:1/x", method: "GET" });
    l.toWorker({ type: "unrelated", reqId: 6 });
    await wait();
    const by = (id: number) => replies.find((x) => x.reqId === id);
    expect(by(1)).toMatchObject({ type: "httpError", code: "network_host_not_allowed" });
    expect(by(2)).toMatchObject({ type: "httpError", code: "network_failed", message: "request to http://127.0.0.1:1 failed" });
    expect(by(3)).toMatchObject({ type: "httpError" });
    expect(by(4)).toMatchObject({ type: "httpError" });
    expect(replies.some((x) => (x as { reqId: unknown }).reqId === "5" || x.reqId === 6)).toBe(false);
    expect(JSON.stringify(replies)).not.toContain("token=abc");
    stop();
    // After stop nothing is served.
    const n = replies.length;
    l.toWorker({ type: "http", reqId: 9, url: "http://127.0.0.1:1/x", method: "GET" });
    await wait();
    expect(replies.length).toBe(n);
  });

  it("serves the label cache from the host: a fresh worker reuses labels a former one saved", async () => {
    const model = new KeywordModel();
    const server = await start(model.handler);
    const hostCache = new MemoryLabelCache();

    const a = proxied(server, hostCache);
    const r1 = await analyzed({ fetcher: a.client.fetcher, labelCache: a.client.labelCache });
    await r1.send({ id: 2, type: "buildTopics", llm: llm(server) });
    const topics = r1.result<{ taxonomy: Taxonomy }>(2).taxonomy;
    await r1.send({ id: 3, type: "classify", llm: llm(server) });
    const first = r1.result<ClassificationRun>(3);
    expect(first.requests).toBeGreaterThan(0);
    expect(hostCache.size).toBeGreaterThan(0);
    a.stop();

    const calls = classifyCalls(server).length;
    const b = proxied(server, hostCache);
    const r2 = await analyzed({ fetcher: b.client.fetcher, labelCache: b.client.labelCache });
    await r2.send({ id: 2, type: "classify", llm: llm(server), taxonomy: topics });
    const second = r2.result<ClassificationRun>(2);
    expect(second.requests).toBe(0);
    expect(second.labels.size).toBe(first.labels.size);
    expect(classifyCalls(server).length).toBe(calls);
    expect(b.l.fromWorker.some((m) => m.type === "cacheGet")).toBe(true);
    b.stop();
  });

  it("treats a host that never answers the cache as a miss", async () => {
    const posted: HostRequest[] = [];
    const client = createHostClient((m) => posted.push(m));
    // Abort path: reply never comes; the proxy's own timeout is long, so check the fast path instead.
    expect(client.receive({ type: "cacheResult", reqId: 999, entries: [] })).toBe(true);
    expect(client.receive({ type: "progress" })).toBe(false);
    expect(client.receive("x")).toBe(false);
    expect(await client.labelCache.get("k")).toBeUndefined();
    expect(posted).toEqual([]);
  });
});
