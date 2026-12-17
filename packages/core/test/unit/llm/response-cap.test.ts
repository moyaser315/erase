import { afterEach, describe, expect, it } from "vitest";
import { CoreError, GROUP_NAME_SCHEMA, validateGroupName, type LlmClient } from "../../../src/index.ts";
import { MAX_RESPONSE_BYTES } from "../../../src/llm/client.ts";
import { clientFor, ollamaReply, serve, type TestServer } from "./server.ts";

const servers: TestServer[] = [];
afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
});
const start = async (handler: Parameters<typeof serve>[0]): Promise<TestServer> => {
  const server = await serve(handler);
  servers.push(server);
  return server;
};
const ask = (client: LlmClient) =>
  client.completeJson("system مرحبا", "user: ana 3ayez a5las el project, خلصت", GROUP_NAME_SCHEMA, validateGroupName, { name: "GroupNameReply" });
const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof CoreError ? error.code : `other: ${String(error)}`;
  }
};

describe("LLM response size cap", () => {
  it("is 2 MiB", () => {
    expect(MAX_RESPONSE_BYTES).toBe(2 * 1024 * 1024);
  });

  it("refuses a reply larger than the cap with llm_response_too_large (mixed Arabic/Arabizi filler)", async () => {
    const filler = "نص عربي ana ba7ebak ".repeat(Math.ceil(MAX_RESPONSE_BYTES / 10));
    const server = await start(() => ({ body: JSON.stringify({ message: { content: filler } }) }));
    expect(await code(ask(clientFor(server, "ollama")))).toBe("llm_response_too_large");
  });

  it("refuses by Content-Length before reading, and does not retry", async () => {
    const server = await start(() => ({ body: "x".repeat(MAX_RESPONSE_BYTES + 10) }));
    expect(await code(ask(clientFor(server, "ollama")))).toBe("llm_response_too_large");
    expect(server.requests).toHaveLength(1);
  });

  it("stops reading a stream that has no Content-Length once it passes the cap", async () => {
    const server = await start(() => ollamaReply({}));
    let sent = 0;
    let cancelled = false;
    const chunk = new TextEncoder().encode("نص ana ".repeat(10_000));
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetcher = async () => ({ status: 200, headers: {}, text: async () => "", body });
    const client = clientFor(server, "ollama", { fetcher });
    expect(await code(ask(client))).toBe("llm_response_too_large");
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(MAX_RESPONSE_BYTES * 2);
  });

  it("a normal reply still works", async () => {
    const server = await start(() => ollamaReply({ name: "الذكاء الاصطناعي", description: "Posts about AI.", coherent: true }));
    expect(await code(ask(clientFor(server, "ollama")))).toBe("ok");
  });
});
