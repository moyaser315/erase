import { CoreError, type PostLabel } from "@erase/core";
import { afterEach, describe, expect, it } from "vitest";
import { memoryPlatform } from "../../platform/memory.ts";
import { secretNameFor, choiceOf, isLocalChoice, effectiveBaseUrl } from "./config.ts";
import { detectOllama, testConnection } from "./detect.ts";
import { keyHint, looksLikeKey, removeKey, saveKey } from "./keys.ts";
import { FileLabelCache, cacheLine, parseCache } from "./label-cache.ts";
import { loadAiPrefs, parsePrice, setPrices } from "./prefs.ts";
import { PullTracker, pullModel, type PullProgress } from "./pull.ts";
import { fakeOllama, platformFor, startServer, type FakeServer } from "./testing/fake-llm.ts";

let server: FakeServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const label = (name: string): PostLabel => ({ categories: [name], has_topic: true, relevance: null, confidence: "high", source: "llm", error: null });

describe("detection", () => {
  it("reports not-found when nothing answers on this computer", async () => {
    expect(await detectOllama(platformFor(null))).toEqual({ kind: "not-found" });
  });

  it("reports ready when the default model is there", async () => {
    server = await startServer(fakeOllama({ models: ["llama3:8b", "qwen3:14b"] }));
    const state = await detectOllama(platformFor(server));
    expect(state).toMatchObject({ kind: "ready", model: "qwen3:14b" });
  });

  it("accepts the smaller model, with or without :latest", async () => {
    server = await startServer(fakeOllama({ models: ["qwen3:8b:latest"] }));
    expect(await detectOllama(platformFor(server))).toMatchObject({ kind: "ready", model: "qwen3:8b" });
  });

  it("reports no-model when Ollama runs without a suitable model", async () => {
    server = await startServer(fakeOllama({ models: ["llama3:8b"] }));
    expect(await detectOllama(platformFor(server))).toEqual({ kind: "no-model", models: ["llama3:8b"] });
  });

  it("treats a server that is not Ollama as not found", async () => {
    server = await startServer(() => ({ status: 500, body: "boom" }));
    expect((await detectOllama(platformFor(server))).kind).toBe("not-found");
  });
});

describe("connection test", () => {
  it("is ok when Ollama has the model", async () => {
    server = await startServer(fakeOllama());
    const platform = platformFor(server);
    const result = await testConnection(platform, { preset: "Ollama", baseUrl: "", model: "qwen3:14b" });
    expect(result.status).toBe("ok");
  });

  it("lists what exists when the model is missing", async () => {
    server = await startServer(fakeOllama({ models: ["llama3:8b"] }));
    const result = await testConnection(platformFor(server), { preset: "Ollama", baseUrl: "", model: "qwen3:14b" });
    expect(result).toMatchObject({ status: "unavailable", error: "llm_model_not_found", models: ["llama3:8b"] });
  });

  it("says the key is missing for a keyed service without calling it", async () => {
    const result = await testConnection(memoryPlatform(), { preset: "OpenAI", baseUrl: "", model: "gpt-x" });
    expect(result).toMatchObject({ status: "unavailable", error: "llm_key_missing" });
  });
});

describe("pull", () => {
  it("sums layers into one fraction", () => {
    const t = new PullTracker();
    expect(t.push({ status: "pulling manifest" }).fraction).toBeNull();
    t.push({ status: "pulling a", digest: "a", total: 800, completed: 200 });
    const p = t.push({ status: "pulling b", digest: "b", total: 200, completed: 0 });
    expect(p.fraction).toBeCloseTo(0.2);
    expect(t.push({ status: "pulling b", digest: "b", total: 200, completed: 200 }).fraction).toBeCloseTo(0.4);
    expect(t.push({ status: "success" }).fraction).toBe(1);
    expect(t.done).toBe(true);
  });

  it("throws on an error line", () => {
    expect(() => new PullTracker().push({ error: "disk full" })).toThrow(CoreError);
  });

  it("streams progress from Ollama's API and finishes on success", async () => {
    server = await startServer(
      fakeOllama({
        pull: [
          '{"status":"pulling manifest"}',
          '{"status":"pulling x","digest":"x","total":1000,"completed":250}',
          '{"status":"pulling x","digest":"x","total":1000,"completed":1000}',
          '{"status":"success"}',
        ],
      }),
    );
    const seen: PullProgress[] = [];
    await pullModel(platformFor(server), "qwen3:8b", { onProgress: (p) => seen.push(p) });
    expect(seen.map((p) => p.fraction)).toEqual([null, 0.25, 1, 1]);
    expect(server.requests[0]!.body).toEqual({ model: "qwen3:8b", stream: true });
  });

  it("fails when the stream ends before success, and on an error line", async () => {
    server = await startServer(fakeOllama({ pull: ['{"status":"pulling manifest"}'] }));
    await expect(pullModel(platformFor(server), "qwen3:8b")).rejects.toMatchObject({ code: "network_failed" });
    await server.close();
    server = await startServer(fakeOllama({ pull: ['{"error":"pull model manifest: file does not exist"}'] }));
    await expect(pullModel(platformFor(server), "nope")).rejects.toMatchObject({ code: "llm_request_failed" });
  });

  it("stops when the user stops it", async () => {
    server = await startServer(
      fakeOllama({ pull: ['{"status":"pulling x","digest":"x","total":10,"completed":1}', '{"status":"pulling x","digest":"x","total":10,"completed":5}', '{"status":"success"}'], pullDelayMs: 40 }),
    );
    const abort = new AbortController();
    const done = pullModel(platformFor(server), "qwen3:8b", { signal: abort.signal, onProgress: () => abort.abort() });
    await expect(done).rejects.toMatchObject({ code: "network_cancelled" });
  });
});

describe("keys", () => {
  const openai = { preset: "OpenAI", baseUrl: "", model: "" };
  const KEY = "sk-test-0123456789abcdefWXYZ";

  it("uses one keychain entry per preset and none for local ones", () => {
    const names = ["OpenAI", "Anthropic", "Groq", "OpenRouter"].map((preset) => secretNameFor({ preset, baseUrl: "", model: "" }));
    expect(new Set(names).size).toBe(4);
    expect(names.every((n) => n !== null && /^llm\.key\.[a-z0-9-]+$/.test(n))).toBe(true);
    expect(secretNameFor({ preset: "Ollama", baseUrl: "", model: "" })).toBeNull();
    expect(secretNameFor({ preset: "Custom", baseUrl: "http://localhost:1234/v1", model: "m" })).toBeNull();
    expect(secretNameFor({ preset: "Custom", baseUrl: "https://llm.example.com/v1", model: "m" })).toMatch(/example-com/);
  });

  it("stores a key only in the keychain and shows only its tail", async () => {
    const platform = memoryPlatform();
    await saveKey(platform, openai, `  ${KEY}\n`);
    expect([...platform.memory.secrets.values()]).toEqual([KEY]);
    for (const bytes of platform.memory.files.values()) expect(new TextDecoder().decode(bytes)).not.toContain(KEY);
    const hint = await keyHint(platform, openai);
    expect(hint).toBe("••••WXYZ");
    expect(hint).not.toContain("sk-");
    await removeKey(platform, openai);
    expect(await keyHint(platform, openai)).toBeNull();
  });

  it("refuses keys with spaces or control characters", async () => {
    expect(looksLikeKey("sk-abc def-1234")).toBe(false);
    expect(looksLikeKey("short")).toBe(false);
    await expect(saveKey(memoryPlatform(), openai, "has a space inside")).rejects.toBeInstanceOf(CoreError);
  });

  it("does not leak the key into prices or other preference files", async () => {
    const platform = memoryPlatform();
    await saveKey(platform, openai, KEY);
    await setPrices(platform.files, "OpenAI", { input_usd_per_mtok: 0.15, output_usd_per_mtok: 0.6 });
    expect((await loadAiPrefs(platform.files)).prices["OpenAI"]).toEqual({ input_usd_per_mtok: 0.15, output_usd_per_mtok: 0.6 });
    for (const bytes of platform.memory.files.values()) expect(new TextDecoder().decode(bytes)).not.toContain(KEY);
  });
});

describe("choice helpers", () => {
  it("knows what is local", () => {
    expect(isLocalChoice({ preset: "Ollama", baseUrl: "", model: "" })).toBe(true);
    expect(isLocalChoice({ preset: "OpenAI", baseUrl: "http://localhost:9", model: "" })).toBe(false); // a keyed preset ignores the field
    expect(effectiveBaseUrl({ preset: "OpenAI", baseUrl: "http://localhost:9", model: "" })).toBe("https://api.openai.com/v1");
    expect(choiceOf({ llm_preset: "", llm_base_url: "", llm_model: "" })).toBeNull();
  });

  it("parses prices", () => {
    expect(parsePrice("0,15")).toBe(0.15);
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("-1")).toBeNull();
    expect(parsePrice("abc")).toBeNull();
  });
});

describe("label cache file", () => {
  const path = "accounts/x-1/cache/llm-labels.jsonl";

  it("writes the prototype's line format, appends, and reloads", async () => {
    const platform = memoryPlatform();
    const cache = new FileLabelCache(platform.files, path);
    await cache.setMany(new Map([["k1", label("كرة القدم")]]));
    await cache.setMany(new Map([["k2", label("Ramadan w el doa3a2")]]));
    const text = (await platform.files.readText(path))!;
    expect(text.split("\n")).toHaveLength(3);
    expect(text.split("\n")[0]).toBe(
      '{"key":"k1","label":{"categories":["كرة القدم"],"has_topic":true,"relevance":null,"confidence":"high","source":"llm","error":null}}',
    );
    const again = new FileLabelCache(platform.files, path);
    expect((await again.get("k1"))!.categories).toEqual(["كرة القدم"]);
    expect([...(await again.getMany(["k2", "zzz"])).keys()]).toEqual(["k2"]);
  });

  it("skips damaged lines and keeps going after a line cut short by a crash", async () => {
    const platform = memoryPlatform({ files: { [path]: `${cacheLine("a", label("A"))}{"key":"b","label":{"categ` } });
    const cache = new FileLabelCache(platform.files, path);
    expect([...(await cache.getMany(["a", "b"])).keys()]).toEqual(["a"]);
    await cache.setMany(new Map([["c", label("C")]]));
    const reread = parseCache((await platform.files.readText(path))!);
    expect([...reread.keys()].sort()).toEqual(["a", "c"]);
  });

  it("rejects labels with bad fields", () => {
    const bad = '{"key":"x","label":{"categories":["a","b","c"],"has_topic":true,"source":"llm"}}\n{"key":"y","label":{"categories":["a"],"has_topic":"yes","source":"llm"}}\n';
    expect(parseCache(bad).size).toBe(0);
  });
});
