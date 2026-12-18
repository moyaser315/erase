// A fake Ollama + keyword model with no imports, so tests, the dev harness and Playwright can all use it.

export interface Recorded {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface Reply {
  status?: number;
  body?: unknown;
  /** Raw NDJSON lines, sent one by one (Ollama pull). */
  lines?: string[];
  lineDelayMs?: number;
  delayMs?: number;
}

export type Handler = (request: Recorded, index: number) => Reply | Promise<Reply>;

/** The categories the fake model knows, with names a user might see (English, Arabic, Arabizi). */
export const FAKE_TOPICS: Record<string, string[]> = {
  "كرة القدم": ["match", "goal", "league", "ماتش", "الماتش", "الأهلي", "الزمالك", "جون", "موسم", "el match", "kora"],
  "AI and coding": ["llm", "model", "rag", "code", "bug", "deploy", "tests", "refactor", "rust", "python", "الكود", "الموديلات"],
  "Ramadan w el doa3a2": ["اللهم", "ربنا", "الله", "دعاء", "صلاة", "الفجر", "rabena", "prayer", "ramadan", "رمضان"],
  "University life": ["exam", "uni", "lecture", "امتحان", "الامتحان", "المحاضرة", "الكلية", "mid", "final"],
};

function topicOf(text: string): string | null {
  const lowered = text.toLowerCase();
  let best: string | null = null;
  let score = 0;
  for (const [topic, words] of Object.entries(FAKE_TOPICS)) {
    const s = words.filter((w) => lowered.includes(w)).length;
    if (s > score) {
      best = topic;
      score = s;
    }
  }
  return best;
}

const ollamaReply = (answer: unknown): Reply => ({ body: { model: "m", message: { role: "assistant", content: JSON.stringify(answer) }, done: true } });

export interface FakeOllamaOptions {
  models?: string[];
  /** Called on every classify request (to cancel mid-run, count calls). */
  onClassify?: (texts: string[]) => void;
  /** Pull stream lines, when a pull is requested. */
  pull?: string[];
  pullDelayMs?: number;
}

/** Ollama's API and a keyword model answering naming, taxonomy and classification requests. */
export function fakeOllama(options: FakeOllamaOptions = {}): Handler {
  const models = options.models ?? ["qwen3:14b"];
  return (request) => {
    if (request.path === "/api/tags") return { body: { models: models.map((name) => ({ name })) } };
    if (request.path === "/api/pull") return { lines: options.pull ?? ['{"status":"success"}'], lineDelayMs: options.pullDelayMs ?? 0 };
    if (request.path !== "/api/chat") return { status: 404, body: {} };
    const body = request.body as { format: { properties: Record<string, any> }; messages: Array<{ content: string }> }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const properties = body.format.properties;
    const user = body.messages.at(-1)!.content;
    if ("coherent" in properties) {
      const topic = topicOf(user);
      const name = topic ?? "Daily life";
      return ollamaReply({ name, description: `Posts about ${name}.`, coherent: topic !== null });
    }
    if ("categories" in properties && !("items" in properties)) {
      const byName = new Map<string, number[]>();
      for (const line of user.split("\n").slice(1)) {
        const at = line.indexOf(": ");
        if (at < 0) continue;
        const name = line.slice(at + 2).split(" (")[0]!;
        byName.set(name, [...(byName.get(name) ?? []), Number(line.slice(0, at))]);
      }
      // The core wants 8 to 14 categories: fold extras together and split groups apart to land inside.
      while (byName.size > 14) {
        const [a, b] = [...byName.keys()].slice(-2) as [string, string];
        byName.set(a, [...byName.get(a)!, ...byName.get(b)!]);
        byName.delete(b);
      }
      while (byName.size < 8) {
        const biggest = [...byName].sort((x, y) => y[1].length - x[1].length)[0];
        if (biggest === undefined || biggest[1].length < 2) break;
        const gid = biggest[1].pop()!;
        byName.set(`${biggest[0]} ${gid}`, [gid]);
      }
      for (let i = 1; byName.size < 8; i++) byName.set(`Other topic ${i}`, []);
      return ollamaReply({ categories: [...byName].map(([name, ids]) => ({ name, description: `Posts about ${name}.`, group_ids: ids })) });
    }
    const itemSchema = properties["items"].items;
    const names = itemSchema.properties.categories.items.enum as string[];
    const posts = JSON.parse(user) as Array<{ n: number; text: string }>;
    options.onClassify?.(posts.map((p) => p.text));
    const withRelevance = "relevance" in itemSchema.properties;
    return ollamaReply({
      items: posts.map((post) => {
        const found = topicOf(post.text);
        const topic = names.find((n) => n === found) ?? names.find((n) => found !== null && n.startsWith(found)) ?? names.find((n) => n.startsWith("Daily life")) ?? null;
        const item: Record<string, unknown> = { id: post.n, has_topic: topic !== null, categories: [topic ?? "No topic"], confidence: "high" };
        if (withRelevance) item["relevance"] = topic?.startsWith("AI and coding") ? "keep" : "off_topic";
        return item;
      }),
    });
  };
}

