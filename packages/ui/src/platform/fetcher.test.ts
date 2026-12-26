import type { Fetcher } from "@erase/core";
import { describe, expect, it } from "vitest";
import { makeFetcher } from "./fetcher.ts";

function response(status: number, headers: Record<string, string> = {}) {
  return { status, headers, text: async () => "body" };
}

describe("makeFetcher", () => {
  it("never follows a redirect by default", async () => {
    const raw: Fetcher = async () => response(302, { location: "https://a.test/b" });
    await expect(makeFetcher(raw, ["https://a.test"])({ url: "https://a.test/a", method: "GET" })).rejects.toMatchObject({
      code: "network_redirect",
    });
  });

  it("follows allowed redirects (relative and absolute) when asked", async () => {
    const seen: string[] = [];
    const raw: Fetcher = async (req) => {
      seen.push(req.url);
      if (req.url === "https://hf.test/a") return response(302, { location: "/b" });
      if (req.url === "https://hf.test/b") return response(302, { location: "https://cdn.test/c" });
      return response(200);
    };
    const f = makeFetcher(raw, ["https://hf.test", "https://cdn.test"], { followRedirects: 3 });
    expect((await f({ url: "https://hf.test/a", method: "GET" })).status).toBe(200);
    expect(seen).toEqual(["https://hf.test/a", "https://hf.test/b", "https://cdn.test/c"]);
  });

  it("refuses a redirect to a host outside the allowlist before sending anything to it", async () => {
    const seen: string[] = [];
    const raw: Fetcher = async (req) => {
      seen.push(req.url);
      return response(302, { location: "https://evil.test/x" });
    };
    const f = makeFetcher(raw, ["https://hf.test"], { followRedirects: 3 });
    await expect(f({ url: "https://hf.test/a", method: "GET" })).rejects.toMatchObject({ code: "network_host_not_allowed" });
    expect(seen).toEqual(["https://hf.test/a"]);
  });

  it("stops after too many redirects and never follows a POST", async () => {
    const loop: Fetcher = async () => response(302, { location: "https://a.test/again" });
    const f = makeFetcher(loop, ["https://a.test"], { followRedirects: 2 });
    await expect(f({ url: "https://a.test/a", method: "GET" })).rejects.toMatchObject({ code: "network_redirect" });
    await expect(f({ url: "https://a.test/a", method: "POST", body: "x" })).rejects.toMatchObject({ code: "network_redirect" });
  });
});
