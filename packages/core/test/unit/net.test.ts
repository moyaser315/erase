import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CoreError } from "../../src/errors.ts";
import { fetcherFrom, guardFetcher, originOf, type Fetcher } from "../../src/net.ts";

let server: Server;
let origin = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "https://example.com/" });
      res.end();
    } else if (req.url === "/slow") {
      setTimeout(() => res.end("late"), 2_000);
    } else {
      res.writeHead(200, { "X-Rate-Limit-Remaining": "49" });
      req.pipe(res);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof CoreError ? error.code : "other";
  }
};

describe("originOf", () => {
  it("accepts http and https and keeps the port", () => {
    expect(originOf("https://api.x.com/2/tweets/1?x=y")).toBe("https://api.x.com");
    expect(originOf("http://127.0.0.1:11434/api/chat")).toBe("http://127.0.0.1:11434");
  });

  it("rejects other schemes, credentials and junk", () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "https://user:pw@api.x.com/", "not a url"]) {
      expect(() => originOf(url)).toThrow(CoreError);
    }
  });
});

describe("guardFetcher", () => {
  const plain = (): Fetcher => fetcherFrom(fetch);

  it("passes allowed requests through with lowercased headers and the body", async () => {
    const guarded = guardFetcher(plain(), [origin]);
    const response = await guarded({ url: `${origin}/echo`, method: "POST", body: "مرحبا hi" });
    expect(response.status).toBe(200);
    expect(response.headers["x-rate-limit-remaining"]).toBe("49");
    expect(await response.text()).toBe("مرحبا hi");
  });

  it("blocks hosts outside the list before calling the transport", async () => {
    let called = false;
    const spy: Fetcher = async () => {
      called = true;
      throw new Error("should not run");
    };
    const guarded = guardFetcher(spy, ["https://api.x.com"]);
    expect(await code(guarded({ url: "https://api.x.com.evil.test/2/tweets", method: "GET" }))).toBe(
      "network_host_not_allowed",
    );
    expect(await code(guarded({ url: "http://api.x.com/2/tweets", method: "GET" }))).toBe("network_host_not_allowed");
    expect(called).toBe(false);
  });

  it("treats a redirect as an error instead of following it", async () => {
    const guarded = guardFetcher(plain(), [origin]);
    expect(await code(guarded({ url: `${origin}/redirect`, method: "GET" }))).toBe("network_redirect");
  });

  it("times out and cancels with distinct codes", async () => {
    const guarded = guardFetcher(plain(), [origin]);
    expect(await code(guarded({ url: `${origin}/slow`, method: "GET", timeoutMs: 100 }))).toBe("network_timeout");
    const controller = new AbortController();
    const pending = guarded({ url: `${origin}/slow`, method: "GET", signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    expect(await code(pending)).toBe("network_cancelled");
  });

  it("maps Tauri's cancel message and transport failures", async () => {
    const tauriCancel: Fetcher = async (request) =>
      new Promise((_, reject) => {
        request.signal?.addEventListener("abort", () => reject(new Error("Request cancelled")));
      });
    expect(await code(guardFetcher(tauriCancel, [origin])({ url: `${origin}/`, method: "GET", timeoutMs: 20 }))).toBe(
      "network_timeout",
    );
    const broken: Fetcher = async () => {
      throw new TypeError("connection refused");
    };
    expect(await code(guardFetcher(broken, [origin])({ url: `${origin}/`, method: "GET" }))).toBe("network_failed");
  });
});
