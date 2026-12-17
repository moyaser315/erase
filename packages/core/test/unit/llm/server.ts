// A real HTTP server on 127.0.0.1 for LLM tests (like prototype/tests/llm_server.py), plus a keyword "model"
// that answers the naming, taxonomy and classification requests the way a provider would. Never a real LLM.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fetcherFrom, guardFetcher, type Fetcher } from "../../../src/net.ts";
import {
  resolveLlmSettings,
  type ClientOptions,
  type LlmConnection,
  type LlmSettings,
  type ProviderKind,
  createLlmClient,
  type LlmClient,
} from "../../../src/index.ts";

export interface Recorded {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- test helper over arbitrary JSON
}

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Wait this long before answering (timeout tests). */
  delayMs?: number;
}

export type Handler = (request: Recorded, index: number) => Reply | Promise<Reply>;

export interface TestServer {
  url: string;
  requests: Recorded[];
  posts(): Recorded[];
  close(): Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function serve(handler: Handler): Promise<TestServer> {
  const requests: Recorded[] = [];
  const server: Server = createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = String(v);
      const recorded: Recorded = {
        method: req.method ?? "",
        path: req.url ?? "",
        headers,
        body: raw === "" ? null : JSON.parse(raw),
      };
      const index = requests.length;
      requests.push(recorded);
      const reply = await handler(recorded, index);
      if (reply.delayMs !== undefined) await new Promise((r) => setTimeout(r, reply.delayMs));
      const data = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body ?? {});
      if (res.destroyed) return;
      res.writeHead(reply.status ?? 200, { "content-type": "application/json", ...reply.headers });
      res.end(data);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    requests,
    posts: () => requests.filter((r) => r.method === "POST"),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export const ollamaReply = (answer: unknown): Reply => ({
  body: { model: "m", message: { role: "assistant", content: typeof answer === "string" ? answer : JSON.stringify(answer) }, done: true },
});

export const openaiReply = (answer: unknown): Reply => ({
  body: {
    id: "x",
    choices: [
      { index: 0, message: { role: "assistant", content: typeof answer === "string" ? answer : JSON.stringify(answer) } },
    ],
  },
});

export const anthropicReply = (answer: unknown, name = "answer"): Reply => ({
  body: {
    id: "msg_1",
    type: "message",
    content: [{ type: "tool_use", id: "toolu_1", name, input: answer }],
    stop_reason: "tool_use",
  },
});

/** A fake clock and sleep: sleeping advances the clock and records the wait. */
export function fakeTime(): { sleeps: number[]; sleep: (ms: number) => Promise<void>; now: () => number } {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}

export function connectionFor(
  url: string,
  kind: ProviderKind = "ollama",
  extra: Partial<LlmConnection> = {},
): LlmConnection {
  return {
    preset: kind === "ollama" ? "Ollama" : "Custom",
    kind,
    base_url: kind === "openai_compatible" ? `${url}/v1` : url,
    model: "qwen3:14b",
    local: true,
    concurrency: 1,
    ...extra,
  };
}

export function guarded(url: string): Fetcher {
  return guardFetcher(fetcherFrom(fetch), [new URL(url).origin]);
}

export function testSettings(overrides: Partial<LlmSettings> = {}): LlmSettings {
  return resolveLlmSettings({ timeoutS: 5, ...overrides });
}

export function clientFor(
  server: TestServer,
  kind: ProviderKind = "ollama",
  options: { settings?: Partial<LlmSettings>; connection?: Partial<LlmConnection>; apiKey?: string } & Partial<ClientOptions> = {},
): LlmClient {
  const { settings, connection, apiKey, ...rest } = options;
  return createLlmClient(connectionFor(server.url, kind, connection), testSettings(settings), {
    fetcher: guarded(server.url),
    apiKey,
    ...rest,
  });
}

// Keyword topics of the fake model: English, Egyptian Arabic and Arabizi words of the synthetic archive.
export const TOPICS: Record<string, string[]> = {
  Football: ["match", "goal", "league", "ماتش", "الماتش", "الأهلي", "الزمالك", "جون", "موسم", "el match", "kora"],
  "AI and coding": [
    "llm", "model", "rag", "code", "bug", "deploy", "attention", "tests", "refactor", "webassembly", "rust",
    "python", "الكود", "ريفاكتور", "الموديلات", "التيستات", "فيتشر",
  ],
  Faith: ["اللهم", "ربنا", "الله", "دعاء", "صلاة", "الفجر", "rabena", "prayer", "ramadan", "رمضان"],
  "University life": ["exam", "uni", "lecture", "امتحان", "الامتحان", "المحاضرة", "الكلية", "mid", "final"],
  Food: ["ملوخية", "بسبوسة", "كبدة", "اكل", "food", "koshary", "كشري", "دايت"],
};

export function topicOf(text: string): string | null {
  const lowered = text.toLowerCase();
  let best: string | null = null;
  let bestScore = 0;
  for (const [topic, words] of Object.entries(TOPICS)) {
    const score = words.filter((w) => lowered.includes(w)).length;
    if (score > bestScore) {
      best = topic;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Answers like an Ollama model: naming, taxonomy and classification requests by keywords. `drop` lists texts it
 * always leaves out of classification replies, `dropOnce` only on their first appearance.
 */
export class KeywordModel {
  private readonly drop: readonly string[];
  private readonly dropOnce: Set<string>;

  constructor(drop: readonly string[] = [], dropOnce: readonly string[] = []) {
    this.drop = drop;
    this.dropOnce = new Set(dropOnce);
  }

  handler: Handler = (request) => {
    if (request.path === "/api/tags") return { body: { models: [{ name: "qwen3:14b" }] } };
    const properties = request.body.format.properties as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const user = request.body.messages.at(-1).content as string;
    if ("coherent" in properties) return ollamaReply(this.name(user));
    if ("categories" in properties) return ollamaReply(this.taxonomy(user));
    return ollamaReply(this.labels(user, properties["items"].items));
  };

  private name(user: string): unknown {
    const topic = topicOf(user);
    const name = topic ?? "Daily life and humor";
    return { name, description: `Posts about ${name.toLowerCase()}.`, coherent: topic !== null };
  }

  private taxonomy(user: string): unknown {
    const byName = new Map<string, number[]>();
    for (const line of user.split("\n").slice(1)) {
      const [gid, rest] = [line.slice(0, line.indexOf(": ")), line.slice(line.indexOf(": ") + 2)];
      const name = rest.split(" (")[0]!;
      byName.set(name, [...(byName.get(name) ?? []), Number(gid)]);
    }
    return {
      categories: [...byName].map(([name, ids]) => ({ name, description: `Posts about ${name.toLowerCase()}.`, group_ids: ids })),
    };
  }

  private labels(user: string, itemSchema: any): unknown { // eslint-disable-line @typescript-eslint/no-explicit-any
    const names = itemSchema.properties.categories.items.enum as string[];
    const withRelevance = "relevance" in itemSchema.properties;
    const items: unknown[] = [];
    for (const post of JSON.parse(user) as Array<{ n: number; text: string }>) {
      if (this.drop.some((d) => post.text.includes(d))) continue;
      const once = [...this.dropOnce].find((d) => post.text.includes(d));
      if (once !== undefined) {
        this.dropOnce.delete(once);
        continue;
      }
      let topic = topicOf(post.text);
      if (topic === null || !names.includes(topic)) topic = names.includes("Daily life and humor") ? "Daily life and humor" : null;
      const item: Record<string, unknown> = {
        id: post.n,
        has_topic: topic !== null,
        categories: [topic ?? "No topic"],
        confidence: topicOf(post.text) !== null ? "high" : "low",
      };
      if (withRelevance) item["relevance"] = topic === "AI and coding" ? "keep" : "off_topic";
      items.push(item);
    }
    return { items };
  }
}
