import type { Page, Route } from "@playwright/test";
import { fakeOllama, type Handler, type Recorded, type Reply } from "../../src/features/ai/testing/fake-ollama.ts";

// Test doubles for the e2e suite, installed with `page.route`: a fake Ollama on localhost:11434 and a fake X API on
// api.x.com. Every other request that is not the app itself is aborted, so nothing in a test can leave the machine.
// All data here is made up (the synthetic archive's account).

export const ACCOUNT_ID = "841716226211205197";
export const HANDLE = "synthetic_user";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

export interface Fakes {
  /** Every request the fake Ollama saw. */
  ollama: Recorded[];
  /** Every request the fake X API saw, as "METHOD /path". */
  x: string[];
  /** Ids the fake X API deleted. */
  deleted: string[];
  /** Source post ids the fake X API removed reposts of. */
  unreposted: string[];
  /** Whether Ollama is "running" (flip to false to simulate it stopping). */
  ollamaUp: boolean;
  /** Models Ollama reports. */
  models: string[];
  /** Anything else the page tried to reach (always aborted). */
  blocked: string[];
}

export async function installFakes(page: Page, options: { appOrigins: string[]; handler?: Handler; unsure?: boolean } = { appOrigins: [] }): Promise<Fakes> {
  const fakes: Fakes = { ollama: [], x: [], deleted: [], unreposted: [], ollamaUp: true, models: ["qwen3:14b"], blocked: [] };
  const handler: Handler = options.handler ?? (options.unsure === true ? unsureOllama(fakes) : (r, i) => fakeOllama({ models: fakes.models })(r, i));
  const json = (route: Route, status: number, body: unknown, headers: Record<string, string> = {}): Promise<void> =>
    route.fulfill({ status, headers: { ...CORS, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (options.appOrigins.includes(url.origin) || url.protocol === "data:" || url.protocol === "blob:") return route.fallback();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });

    if (url.origin === "http://localhost:11434") {
      if (!fakes.ollamaUp) return route.abort("connectionrefused");
      const body = request.postData();
      const recorded: Recorded = { method: request.method(), path: url.pathname, headers: {}, body: body ? JSON.parse(body) : null };
      fakes.ollama.push(recorded);
      const reply = await handler(recorded, fakes.ollama.length - 1);
      if (reply.lines) return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/x-ndjson" }, body: reply.lines.join("\n") + "\n" });
      return json(route, reply.status ?? 200, reply.body ?? {});
    }

    if (url.origin === "https://api.x.com") {
      fakes.x.push(`${request.method()} ${url.pathname}`);
      if (url.pathname === "/2/oauth2/token") return json(route, 200, { access_token: "access-demo", refresh_token: "refresh-demo", expires_in: 7200 });
      if (url.pathname === "/2/oauth2/revoke") return json(route, 200, { revoked: true });
      if (url.pathname === "/2/users/me") return json(route, 200, { data: { id: ACCOUNT_ID, username: HANDLE } });
      const tweet = /^\/2\/tweets\/(\d+)$/.exec(url.pathname);
      if (request.method() === "DELETE" && tweet !== null) {
        fakes.deleted.push(tweet[1]!);
        return json(route, 200, { data: { deleted: true } });
      }
      if (request.method() === "GET" && url.pathname === "/2/tweets") {
        // Each repost points to a made-up source post.
        const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => id !== "");
        return json(route, 200, { data: ids.map((id) => ({ id, referenced_tweets: [{ type: "retweeted", id: `7${id}` }] })) });
      }
      const unrepost = /^\/2\/users\/\d+\/retweets\/(\d+)$/.exec(url.pathname);
      if (request.method() === "DELETE" && unrepost !== null) {
        fakes.unreposted.push(unrepost[1]!);
        return json(route, 200, { data: { retweeted: false } });
      }
      return json(route, 404, {});
    }

    fakes.blocked.push(request.url());
    return route.abort("blockedbyclient");
  });
  return fakes;
}

/**
 * The keyword model, but unsure about some posts (every third one is low confidence), so the review screen has
 * something to ask about. Everything else is the plain fake.
 */
export function unsureOllama(fakes: { models: string[] }): Handler {
  return (request, index) => {
    const reply = fakeOllama({ models: fakes.models })(request, index) as Reply;
    const content = (reply.body as { message?: { content?: string } } | undefined)?.message?.content;
    if (content === undefined) return reply;
    const parsed = JSON.parse(content) as { items?: Array<{ id: number; confidence: string }> };
    if (parsed.items === undefined) return reply;
    parsed.items.forEach((item, i) => {
      if (i % 3 === 0) item.confidence = "low";
    });
    return { ...reply, body: { ...(reply.body as object), message: { role: "assistant", content: JSON.stringify(parsed) } } };
  };
}
