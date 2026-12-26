// @vitest-environment node
import { CoreError } from "@erase/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { labelCachePath } from "./host.ts";
import { saveChoice, saveFocus, startLabeling, cancelLabeling, ConsentRequired, isLabeling } from "./run.ts";
import { useAiStore } from "./store.ts";
import { fakeOllama, openSynthetic, platformFor, startServer, testServices, type FakeServer } from "./testing/fake-llm.ts";
import type { Services } from "../../state/services.tsx";
import type { MemoryPlatform } from "../../platform/memory.ts";

let server: FakeServer | null = null;
let services: Services;
let platform: MemoryPlatform;

async function setup(handlerOptions: Parameters<typeof fakeOllama>[0] = {}): Promise<void> {
  server = await startServer(fakeOllama(handlerOptions));
  platform = platformFor(server);
  services = testServices(platform);
  await openSynthetic(services);
  saveChoice(services, { preset: "Ollama", baseUrl: "", model: "qwen3:14b" });
}

beforeEach(() => useAiStore.store.getState().resetRun());
afterEach(async () => {
  cancelLabeling();
  await server?.close();
  server = null;
  services?.dispose();
});

const classifyCalls = (s: FakeServer): number =>
  s.requests.filter((r) => r.path === "/api/chat" && "items" in ((r.body as { format: { properties: object } }).format.properties)).length;

describe("labeling run", () => {
  it("builds topics, sorts every post, saves labels in the project and the cache file", async () => {
    await setup();
    const summary = await startLabeling(services, { chunkSize: 60 });
    const project = services.app.getState().project!;
    const total = services.app.getState().analysis!.archive.posts.length;
    expect(summary).toMatchObject({ total, failed: 0, cancelled: false });
    expect(Object.keys(project.labels)).toHaveLength(total);
    expect(project.taxonomy!.categories.map((c) => c.name)).toContain("No topic");
    expect(useAiStore.store.getState().run.phase).toBe("done");
    expect(services.tasks.getState().tasks).toEqual([]);
    const key = services.app.getState().account!.key;
    const cache = await platform.files.readText(labelCachePath(key));
    expect(cache).not.toBeNull();
    expect(cache!.trim().split("\n").length).toBeGreaterThan(0);
    expect(isLabeling()).toBe(false);
  });

  it("saves labels as they arrive and can be cancelled, then resumes without re-sending finished posts", async () => {
    const sent: string[] = [];
    let cancelAfter = 3; // batches of 20: the first group of 40 posts finishes, the second is cut
    await setup({
      onClassify: (texts) => {
        sent.push(...texts);
        if (--cancelAfter === 0) setTimeout(cancelLabeling, 0);
      },
    });
    const first = await startLabeling(services, { chunkSize: 40 });
    expect(first.cancelled).toBe(true);
    const saved = Object.keys(services.app.getState().project!.labels).length;
    expect(saved).toBeGreaterThan(0);
    expect(saved).toBeLessThan(services.app.getState().analysis!.archive.posts.length);
    expect(useAiStore.store.getState().run.phase).toBe("cancelled");
    expect(services.tasks.getState().tasks).toEqual([]);

    const callsBefore = classifyCalls(server!);
    const buildCallsBefore = server!.requests.filter((r) => r.path === "/api/chat").length - callsBefore;
    cancelAfter = Number.POSITIVE_INFINITY;
    const second = await startLabeling(services, { chunkSize: 40 });
    expect(second.cancelled).toBe(false);
    const project = services.app.getState().project!;
    expect(Object.keys(project.labels)).toHaveLength(services.app.getState().analysis!.archive.posts.length);
    // The topic list was kept: no new naming or taxonomy requests on resume.
    const buildCallsAfter = server!.requests.filter((r) => r.path === "/api/chat").length - classifyCalls(server!);
    expect(buildCallsAfter).toBe(buildCallsBefore);
  });

  it("does not send posts again when a finished batch is in the label cache", async () => {
    const sent: string[] = [];
    await setup({ onClassify: (texts) => sent.push(...texts) });
    await startLabeling(services, { chunkSize: 500 });
    const firstRunSent = sent.length;
    expect(firstRunSent).toBeGreaterThan(0);
    // Forget the labels in the project (as if the file were lost) but keep the cache file.
    services.app.getState().updateProject(null, (d) => {
      for (const id of Object.keys(d.labels)) delete d.labels[id];
    });
    await startLabeling(services, { chunkSize: 500 });
    expect(sent.length).toBe(firstRunSent); // the cache answered every batch
    expect(Object.keys(services.app.getState().project!.labels).length).toBeGreaterThan(0);
  });

  it("refuses a second run while one is going", async () => {
    await setup();
    const running = startLabeling(services, { chunkSize: 200 });
    await expect(startLabeling(services)).rejects.toMatchObject({ code: "worker_busy" });
    await running;
  });

  it("needs a configured provider", async () => {
    server = await startServer(fakeOllama());
    services = testServices(platformFor(server));
    await openSynthetic(services);
    await expect(startLabeling(services)).rejects.toMatchObject({ code: "llm_not_configured" });
  });
});

describe("consent and keys", () => {
  it("refuses a cloud run without the user's agreement and sends nothing", async () => {
    await setup();
    saveChoice(services, { preset: "OpenAI", baseUrl: "", model: "gpt-test" });
    await platform.secrets.set("llm.key.openai", "sk-test-0123456789abcdef");
    await expect(startLabeling(services)).rejects.toBeInstanceOf(ConsentRequired);
    await expect(startLabeling(services, { consentedHost: "api.anthropic.com" })).rejects.toBeInstanceOf(ConsentRequired);
    expect(server!.requests).toHaveLength(0);
    expect(isLabeling()).toBe(false);
    expect(services.tasks.getState().tasks).toEqual([]);
  });

  it("with agreement the run starts and fails cleanly when the host is not reachable (no key leaks)", async () => {
    await setup();
    saveChoice(services, { preset: "OpenAI", baseUrl: "", model: "gpt-test" });
    const key = "sk-test-0123456789abcdefLEAK";
    await platform.secrets.set("llm.key.openai", key);
    const error = await startLabeling(services, { consentedHost: "api.openai.com" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoreError);
    expect(String((error as Error).message)).not.toContain(key);
    expect(useAiStore.store.getState().run.phase).toBe("error");
    for (const bytes of platform.memory.files.values()) expect(new TextDecoder().decode(bytes)).not.toContain(key);
    expect(JSON.stringify(services.app.getState().project)).not.toContain(key);
  });

  it("a missing key is reported before anything is sent", async () => {
    await setup();
    saveChoice(services, { preset: "Groq", baseUrl: "", model: "m" });
    await expect(startLabeling(services, { consentedHost: "api.groq.com" })).rejects.toMatchObject({ code: "llm_key_missing" });
    expect(server!.requests).toHaveLength(0);
  });
});

describe("Arabic, Arabizi and mixed text", () => {
  it("sends the focus as written and saves Arabic and Arabizi topic names", async () => {
    await setup();
    const focus = "الذكاء الاصطناعي w el programming (AI) والكورة";
    saveFocus(services, focus);
    expect(services.app.getState().project!.llm_focus).toBe(focus);
    await startLabeling(services, { chunkSize: 500 });
    const classify = server!.requests.find((r) => r.path === "/api/chat" && "items" in (r.body as { format: { properties: object } }).format.properties)!;
    const system = (classify.body as { messages: Array<{ content: string }> }).messages[0]!.content;
    expect(system).toContain(focus);
    const names = services.app.getState().project!.taxonomy!.categories.map((c) => c.name);
    expect(names.some((n) => /[\u0600-\u06FF]/.test(n))).toBe(true); // an Arabic topic name
    expect(names).toContain("Ramadan w el doa3a2"); // an Arabizi topic name
    const used = new Set(Object.values(services.app.getState().project!.labels).flatMap((l) => l.categories));
    expect([...used].some((n) => /[\u0600-\u06FF]/.test(n))).toBe(true);
    const focusKey = new Set(Object.values(services.app.getState().project!.labels).map((l) => l.relevance));
    expect(focusKey.has("keep") || focusKey.has("off_topic")).toBe(true);
  });
});
