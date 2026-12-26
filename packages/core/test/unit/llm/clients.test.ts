import { afterEach, describe, expect, it } from "vitest";
import {
  checkConnection,
  CoreError,
  createLlmClient,
  GROUP_NAME_SCHEMA,
  validateGroupName,
  type LlmClient,
  type ProviderKind,
} from "../../../src/index.ts";
import { fetcherFrom, guardFetcher } from "../../../src/net.ts";
import {
  anthropicReply,
  clientFor,
  connectionFor,
  fakeTime,
  guarded,
  ollamaReply,
  openaiReply,
  serve,
  testSettings,
  type Recorded,
  type Reply,
  type TestServer,
} from "./server.ts";

const servers: TestServer[] = [];
afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
});
const start = async (handler: Parameters<typeof serve>[0]): Promise<TestServer> => {
  const server = await serve(handler);
  servers.push(server);
  return server;
};

const ANSWER = { name: "الذكاء الاصطناعي", description: "Posts about AI.", coherent: true };
const ask = (client: LlmClient, signal?: AbortSignal) =>
  client.completeJson("system مرحبا", "user: ana 3ayez a5las el project, خلصت", GROUP_NAME_SCHEMA, validateGroupName, {
    name: "GroupNameReply",
    ...(signal === undefined ? {} : { signal }),
  });
const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof CoreError ? error.code : `other: ${String(error)}`;
  }
};

const REPLIES: Record<ProviderKind, (answer: unknown) => Reply> = {
  ollama: ollamaReply,
  openai_compatible: openaiReply,
  anthropic: (a) => anthropicReply(a, "GroupNameReply"),
};
const KINDS: ProviderKind[] = ["ollama", "openai_compatible", "anthropic"];
const KEY = "sk-test-key-123";
const make = (server: TestServer, kind: ProviderKind, extra: Parameters<typeof clientFor>[2] = {}) =>
  clientFor(server, kind, { apiKey: kind === "ollama" ? undefined : KEY, ...extra });

describe("request shapes", () => {
  it("Ollama: /api/chat with think off, the schema as format, temperature and context window", async () => {
    const server = await start(() => ollamaReply(ANSWER));
    expect(await ask(make(server, "ollama"))).toEqual(ANSWER);
    const [r] = server.posts();
    expect(r!.path).toBe("/api/chat");
    expect(r!.body).toMatchObject({
      model: "qwen3:14b",
      stream: false,
      think: false,
      format: GROUP_NAME_SCHEMA,
      options: { temperature: 0, num_ctx: 8192 },
    });
    expect(r!.body.messages).toEqual([
      { role: "system", content: "system مرحبا" },
      { role: "user", content: "user: ana 3ayez a5las el project, خلصت" },
    ]);
  });

  it("OpenAI-compatible: strict json_schema and a bearer key", async () => {
    const server = await start(() => openaiReply(ANSWER));
    expect(await ask(make(server, "openai_compatible"))).toEqual(ANSWER);
    const [r] = server.posts();
    expect(r!.path).toBe("/v1/chat/completions");
    expect(r!.headers["authorization"]).toBe(`Bearer ${KEY}`);
    expect(r!.body.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "GroupNameReply", schema: GROUP_NAME_SCHEMA, strict: true },
    });
    expect(r!.body.temperature).toBe(0);
  });

  it("OpenAI-compatible without a key sends no authorization header", async () => {
    const server = await start(() => openaiReply(ANSWER));
    await ask(clientFor(server, "openai_compatible"));
    expect(server.posts()[0]!.headers["authorization"]).toBeUndefined();
  });

  it("Anthropic: key and version headers, a cached system block and one forced tool", async () => {
    const server = await start(() => anthropicReply(ANSWER, "GroupNameReply"));
    expect(await ask(make(server, "anthropic"))).toEqual(ANSWER);
    const [r] = server.posts();
    expect(r!.path).toBe("/v1/messages");
    expect(r!.headers["x-api-key"]).toBe(KEY);
    expect(r!.headers["anthropic-version"]).toBe("2023-06-01");
    expect(r!.body.system).toEqual([{ type: "text", text: "system مرحبا", cache_control: { type: "ephemeral" } }]);
    expect(r!.body.tools).toEqual([
      { name: "GroupNameReply", description: "Record the answer.", input_schema: GROUP_NAME_SCHEMA },
    ]);
    expect(r!.body.tool_choice).toEqual({ type: "tool", name: "GroupNameReply" });
    expect(r!.body).toMatchObject({ max_tokens: 4096, temperature: 0 });
    expect(r!.body.messages).toEqual([{ role: "user", content: "user: ana 3ayez a5las el project, خلصت" }]);
  });

  it("Anthropic needs a key, and says so without a request", async () => {
    const server = await start(() => anthropicReply(ANSWER));
    const make = () => createLlmClient(connectionFor(server.url, "anthropic"), testSettings(), { fetcher: guarded(server.url) });
    expect(make).toThrow(expect.objectContaining({ code: "llm_key_missing" }));
    expect(server.requests).toHaveLength(0);
  });
});

describe("OpenAI schema fallback", () => {
  it("switches to json_object with the schema in the prompt when response_format is rejected, and remembers it", async () => {
    const server = await start((req) =>
      req.body.response_format.type === "json_schema"
        ? { status: 400, body: { error: { message: "response_format json_schema is not supported" } } }
        : openaiReply(ANSWER),
    );
    const client = clientFor(server, "openai_compatible");
    expect(await ask(client)).toEqual(ANSWER);
    expect(await ask(client)).toEqual(ANSWER);
    const posts = server.posts();
    expect(posts.map((p) => p.body.response_format.type)).toEqual(["json_schema", "json_object", "json_object"]);
    const system: string = posts[1]!.body.messages[0].content;
    expect(system.startsWith("system مرحبا\n\nReply with only a JSON object that matches this JSON schema:\n")).toBe(true);
    expect(system).toContain('"coherent"');
  });

  it("treats an unrelated 400 as an error, not a reason to fall back", async () => {
    const server = await start(() => ({ status: 400, body: { error: { message: "context too long" } } }));
    expect(await code(ask(clientFor(server, "openai_compatible")))).toBe("llm_request_failed");
    expect(server.posts()).toHaveLength(1);
  });
});

describe("retries", () => {
  it.each(KINDS)("%s: honors Retry-After on 429 and then succeeds", async (kind) => {
    const time = fakeTime();
    const server = await start((_r, i) =>
      i === 0 ? { status: 429, headers: { "retry-after": "7" }, body: {} } : REPLIES[kind](ANSWER),
    );
    expect(await ask(make(server, kind, time))).toEqual(ANSWER);
    expect(server.posts()).toHaveLength(2);
    expect(time.sleeps).toEqual([7000]);
  });

  it("reads Retry-After as an HTTP date", async () => {
    const time = fakeTime();
    const server = await start((_r, i) =>
      i === 0
        ? { status: 429, headers: { "retry-after": new Date(time.now() + 3000).toUTCString() }, body: {} }
        : ollamaReply(ANSWER),
    );
    await ask(clientFor(server, "ollama", time));
    expect(time.sleeps).toEqual([3000]);
  });

  it("backs off exponentially on 5xx", async () => {
    const time = fakeTime();
    const server = await start((_r, i) => (i < 2 ? { status: 503, body: {} } : ollamaReply(ANSWER)));
    await ask(clientFor(server, "ollama", time));
    expect(server.posts()).toHaveLength(3);
    expect(time.sleeps).toEqual([2000, 4000]);
  });

  it("retries Anthropic's 529 overloaded", async () => {
    const time = fakeTime();
    const server = await start((_r, i) => (i === 0 ? { status: 529, body: {} } : anthropicReply(ANSWER, "GroupNameReply")));
    await ask(make(server, "anthropic", time));
    expect(time.sleeps).toEqual([2000]);
  });

  it("stops with llm_rate_limited when 429 never clears, after the allowed attempts", async () => {
    const time = fakeTime();
    const server = await start(() => ({ status: 429, headers: { "retry-after": "1" }, body: {} }));
    expect(await code(ask(clientFor(server, "ollama", time)))).toBe("llm_rate_limited");
    expect(server.posts()).toHaveLength(4);
  });

  it("5xx that never clears is llm_request_failed", async () => {
    const time = fakeTime();
    const server = await start(() => ({ status: 502, body: {} }));
    expect(await code(ask(clientFor(server, "ollama", { ...time, settings: { maxAttempts: 2 } })))).toBe("llm_request_failed");
    expect(server.posts()).toHaveLength(2);
  });

  it("does not wait for a Retry-After longer than the allowed wait", async () => {
    const time = fakeTime();
    const server = await start(() => ({ status: 429, headers: { "retry-after": "301" }, body: {} }));
    expect(await code(ask(clientFor(server, "ollama", time)))).toBe("llm_rate_limited");
    expect(server.posts()).toHaveLength(1);
    expect(time.sleeps).toEqual([]);
  });

  it.each([
    [401, "llm_auth_failed"],
    [403, "llm_auth_failed"],
    [404, "llm_model_not_found"],
    [400, "llm_request_failed"],
  ])("does not retry HTTP %i", async (status, expected) => {
    const server = await start(() => ({ status, body: {} }));
    expect(await code(ask(clientFor(server, "ollama")))).toBe(expected);
    expect(server.posts()).toHaveLength(1);
  });

  it("a closed port is llm_unavailable, at once", async () => {
    const server = await serve(() => ({}));
    const client = clientFor(server, "ollama");
    await server.close();
    expect(await code(ask(client))).toBe("llm_unavailable");
  });

  it("a slow answer is llm_timeout", async () => {
    const server = await start(() => ({ ...ollamaReply(ANSWER), delayMs: 1500 }));
    expect(await code(ask(clientFor(server, "ollama", { settings: { timeoutS: 0.2 } })))).toBe("llm_timeout");
  });
});

describe("repair round", () => {
  it.each(KINDS)("%s: sends an invalid reply back once with the problems, never the values", async (kind) => {
    const bad = { name: "[SECRET](x)", description: "ok", coherent: true };
    const server = await start((_r, i) => REPLIES[kind](i === 0 ? bad : ANSWER));
    expect(await ask(make(server, kind))).toEqual(ANSWER);
    const posts = server.posts();
    expect(posts).toHaveLength(2);
    const messages = (r: Recorded): Array<{ role: string; content: string }> => r.body.messages;
    const second = messages(posts[1]!);
    expect(second.map((m) => m.role).filter((r) => r !== "system")).toEqual(["user", "assistant", "user"]);
    const repair = second.at(-1)!.content;
    expect(repair).toContain("Your reply did not match the required JSON schema");
    expect(repair).toContain("- name:");
    expect(repair).not.toContain("SECRET");
  });

  it("reads an answer wrapped in a code fence or text", async () => {
    const server = await start(() => ollamaReply("Sure!\n```json\n" + JSON.stringify(ANSWER) + "\n```"));
    expect(await ask(clientFor(server, "ollama"))).toEqual(ANSWER);
    expect(server.posts()).toHaveLength(1);
  });

  it("invalid twice is llm_output_invalid, after exactly two requests", async () => {
    const server = await start(() => ollamaReply({ name: "ok" }));
    expect(await code(ask(clientFor(server, "ollama")))).toBe("llm_output_invalid");
    expect(server.posts()).toHaveLength(2);
  });

  it("an Anthropic reply without a tool call is repaired", async () => {
    const server = await start((_r, i) =>
      i === 0
        ? { body: { content: [{ type: "text", text: "I cannot." }], stop_reason: "end_turn" } }
        : anthropicReply(ANSWER, "GroupNameReply"),
    );
    expect(await ask(make(server, "anthropic"))).toEqual(ANSWER);
    expect(server.posts()).toHaveLength(2);
  });

  it("a response that is not the provider's format is llm_request_failed", async () => {
    const server = await start(() => ({ body: { nonsense: true } }));
    for (const kind of ["ollama", "openai_compatible", "anthropic"] as const) {
      expect(await code(ask(make(server, kind)))).toBe("llm_request_failed");
    }
  });
});

describe("health and model checks", () => {
  it("Ollama has the model, with or without the :latest tag", async () => {
    const server = await start(() => ({ body: { models: [{ name: "qwen3:14b" }, { name: "gemma3:latest" }] } }));
    const client = clientFor(server, "ollama");
    expect(await client.checkModel()).toBe(true);
    expect(await client.health()).toBe("ok");
    const other = clientFor(server, "ollama", { connection: { model: "gemma3" } });
    expect(await other.checkModel()).toBe(true);
  });

  it("lists the models the provider has when the configured one is missing", async () => {
    const server = await start(() => ({ body: { models: [{ name: "llama3:8b" }] } }));
    const client = clientFor(server, "ollama");
    expect(await client.health()).toBe("unavailable");
    expect(await checkConnection(client)).toEqual({ status: "unavailable", error: "llm_model_not_found", models: ["llama3:8b"] });
  });

  it("OpenAI-compatible and Anthropic list models", async () => {
    const server = await start(() => ({ body: { data: [{ id: "qwen3:14b" }, { id: "x" }] } }));
    expect(await clientFor(server, "openai_compatible").checkModel()).toBe(true);
    expect(await make(server, "anthropic").models()).toEqual(["qwen3:14b", "x"]);
    expect(server.requests.map((r) => r.path)).toEqual(["/v1/models", "/v1/models"]);
  });

  it("reports an unreachable provider and a rejected key", async () => {
    const dead = await serve(() => ({}));
    const client = clientFor(dead, "ollama");
    await dead.close();
    expect(await client.health()).toBe("unavailable");
    expect(await checkConnection(client)).toMatchObject({ status: "unavailable", error: "llm_unavailable" });
    const denied = await start(() => ({ status: 401, body: {} }));
    expect(await checkConnection(clientFor(denied, "openai_compatible"))).toMatchObject({ error: "llm_auth_failed" });
  });
});

describe("cancellation", () => {
  it("aborting a request in flight is network_cancelled", async () => {
    const server = await start(() => ({ ...ollamaReply(ANSWER), delayMs: 3000 }));
    const controller = new AbortController();
    const run = ask(clientFor(server, "ollama"), controller.signal);
    setTimeout(() => controller.abort(), 100);
    expect(await code(run)).toBe("network_cancelled");
  });

  it("aborting during a Retry-After wait stops without another request", async () => {
    const server = await start(() => ({ status: 429, headers: { "retry-after": "60" }, body: {} }));
    const controller = new AbortController();
    const run = ask(clientFor(server, "ollama"), controller.signal);
    setTimeout(() => controller.abort(), 150);
    expect(await code(run)).toBe("network_cancelled");
    expect(server.posts()).toHaveLength(1);
  });

  it("an already aborted signal sends nothing", async () => {
    const server = await start(() => ollamaReply(ANSWER));
    const controller = new AbortController();
    controller.abort();
    expect(await code(ask(clientFor(server, "ollama"), controller.signal))).toBe("network_cancelled");
    expect(server.requests).toHaveLength(0);
  });
});

describe("network policy and secrets", () => {
  it("a host outside the allowlist is refused before any request", async () => {
    const server = await start(() => ollamaReply(ANSWER));
    const client = createLlmClient(connectionFor(server.url), testSettings(), {
      fetcher: guardFetcher(fetcherFrom(fetch), ["https://api.x.com"]),
    });
    expect(await code(ask(client))).toBe("network_host_not_allowed");
    expect(server.requests).toHaveLength(0);
  });

  it("a redirect is an error, not followed", async () => {
    const server = await start(() => ({ status: 302, headers: { location: "https://example.com/" } }));
    expect(await code(ask(clientFor(server, "ollama")))).toBe("network_redirect");
  });

  it("the API key and the post text never appear in an error message", async () => {
    const server = await start(() => ({ status: 401, body: { error: "bad key sk-test-key-123" } }));
    for (const kind of KINDS) {
      const error = await ask(make(server, kind)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CoreError);
      const text = `${(error as CoreError).message} ${(error as CoreError).stack ?? ""}`;
      expect(text).not.toContain(KEY);
      expect(text).not.toContain("a5las");
      expect(text).not.toContain("خلصت");
    }
  });

  it("two parallel requests back off together after a 429", async () => {
    const time = fakeTime();
    const server = await start((_r, i) => (i === 0 ? { status: 429, headers: { "retry-after": "5" }, body: {} } : ollamaReply(ANSWER)));
    const client = clientFor(server, "ollama", { ...time, connection: { concurrency: 2 } });
    await Promise.all([ask(client), ask(client)]);
    // The first waits out the Retry-After; the second, starting later, also waited for the shared deadline.
    expect(time.sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(5000);
    expect(server.posts()).toHaveLength(3);
  });
});
