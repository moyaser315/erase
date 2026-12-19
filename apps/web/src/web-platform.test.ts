import { describe, expect, it, vi } from "vitest";
import { LOCAL_LLM_ORIGINS } from "@erase/core";
import { contentSecurityPolicy, isolationHeaders } from "./csp.ts";
import { browserFetcher, memorySecrets } from "./web-platform.ts";

describe("secrets in the browser", () => {
  it("live in memory, round-trip and delete", async () => {
    const secrets = memorySecrets();
    expect(await secrets.get("llm.openai.key")).toBeNull();
    await secrets.set("llm.openai.key", "test-value");
    expect(await secrets.get("llm.openai.key")).toBe("test-value");
    await secrets.delete("llm.openai.key");
    expect(await secrets.get("llm.openai.key")).toBeNull();
  });
  it("a new platform starts empty (nothing persisted)", async () => {
    await memorySecrets().set("llm.k", "v");
    expect(await memorySecrets().get("llm.k")).toBeNull();
  });
  it("validates names", async () => {
    await expect(memorySecrets().get("bad name!")).rejects.toMatchObject({ code: "project_invalid" });
  });
});

describe("browser fetcher", () => {
  const response = (url: string, status = 200): Response => {
    const r = new Response("ok", { status });
    Object.defineProperty(r, "url", { value: url });
    return r;
  };

  it("passes an allowed request through without credentials", async () => {
    const fetchFn = vi.fn(async (url: string, _init?: RequestInit) => response(String(url)));
    const out = await browserFetcher(["https://huggingface.co"], fetchFn as unknown as typeof fetch)({
      url: "https://huggingface.co/x",
      method: "GET",
    });
    expect(await out.text()).toBe("ok");
    expect(fetchFn.mock.calls[0]![1]).toMatchObject({ credentials: "omit", redirect: "follow" });
  });

  it("refuses an answer that ended up on another host", async () => {
    const fetchFn = async () => response("https://evil.example/x");
    await expect(
      browserFetcher(["https://huggingface.co"], fetchFn as unknown as typeof fetch)({ url: "https://huggingface.co/x", method: "GET" }),
    ).rejects.toMatchObject({ code: "network_redirect" });
  });
});

describe("content security policy", () => {
  const csp = contentSecurityPolicy();
  const directive = (name: string): string[] =>
    csp
      .split("; ")
      .find((d) => d.startsWith(`${name} `))!
      .split(" ")
      .slice(1);

  it("connect-src is self, Hugging Face hosts and local model servers only", () => {
    const connect = directive("connect-src");
    expect(connect).not.toContain("*");
    expect(connect).not.toContain("https:");
    for (const entry of connect) {
      expect(entry === "'self'" || /^https:\/\/([a-z0-9-]+\.)*(hf\.co|huggingface\.co)$/.test(entry) || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(entry)).toBe(true);
    }
    for (const origin of LOCAL_LLM_ORIGINS) expect(connect).toContain(origin);
  });
  it("starts from default-src none and allows no inline script or eval in a build", () => {
    expect(directive("default-src")).toEqual(["'none'"]);
    expect(directive("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(directive("object-src")).toEqual(["'none'"]);
    expect(directive("form-action")).toEqual(["'none'"]);
  });
  it("only dev relaxes scripts", () => {
    expect(contentSecurityPolicy({ dev: true })).toContain("'unsafe-inline'");
    expect(directive("script-src")).not.toContain("'unsafe-inline'");
  });
  it("isolation headers carry COOP and COEP", () => {
    expect(isolationHeaders()).toMatchObject({
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    });
  });
});
