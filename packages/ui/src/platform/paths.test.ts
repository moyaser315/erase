import { describe, expect, it } from "vitest";
import { sourceHosts } from "../sources/registry.ts";
import { isAllowedExternalUrl } from "./external.ts";
import { memoryPlatform } from "./memory.ts";
import { accountDir, accountFile, accountKey, validateDataPath, validateSecretName } from "./paths.ts";

describe("validateDataPath", () => {
  it("accepts relative paths inside the data folder", () => {
    expect(validateDataPath("accounts/123/project.json")).toBe("accounts/123/project.json");
    expect(validateDataPath("models/Xenova/multilingual-e5-small/onnx/model_quantized.onnx")).toBeTruthy();
  });
  it.each([
    "",
    "/etc/passwd",
    "../secret",
    "accounts/../../x",
    "a//b",
    "a/./b",
    "a\\b",
    "C:/x",
    "~/x",
    ".hidden/x",
    "a/b\0c",
    "a/ b ",
    "a/b.",
    "x".repeat(500),
    "accounts/123/نص.json",
  ])("rejects %j", (path) => {
    expect(() => validateDataPath(path)).toThrow();
  });
  it("builds account paths and rejects odd account ids", () => {
    expect(accountKey("x", "12345")).toBe("x-12345");
    expect(accountDir("x-12345")).toBe("accounts/x-12345");
    expect(accountFile("instagram-9_a", "project.json")).toBe("accounts/instagram-9_a/project.json");
    for (const key of ["", "../x", "a/b", "x-a b", "12345", "x-" + "y".repeat(60)]) expect(() => accountDir(key)).toThrow();
    expect(() => accountKey("X", "1")).toThrow();
    expect(() => accountKey("x", "../1")).toThrow();
  });
  it("validates secret names", () => {
    expect(validateSecretName("llm.openai.key")).toBe("llm.openai.key");
    expect(() => validateSecretName("")).toThrow();
  });
  it("maps the app's own preset names to a safe key, with no collisions", () => {
    expect(validateSecretName("LM Studio")).toBe("LM~20Studio");
    expect(validateSecretName("Custom @ api.example.com")).toBe("Custom~20~40~20api.example.com");
    expect(validateSecretName("Custom @ localhost:1234")).toBe("Custom~20~40~20localhost:1234");
    expect(validateSecretName("Custom @ [::1]:8080")).toBe("Custom~20~40~20~5b::1~5d:8080");
    const keys = ["a b", "a@b", "a_b", "a-b", "a b ", "Custom @ x.io", "Custom @ x.com"].flatMap((n) => {
      try {
        return [validateSecretName(n)];
      } catch {
        return [];
      }
    });
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[A-Za-z0-9._:~-]+$/);
    // a name that already holds `~` is never produced by the mapping, so it cannot impersonate a mapped one
    expect(() => validateSecretName("LM~20Studio ")).toThrow();
    expect(() => validateSecretName("a~b c")).toThrow();
  });
  it.each([
    "a/b",
    "..\\x",
    "a\nb",
    "a\0b",
    "a\tb",
    " leading",
    "trailing ",
    "a..b c",
    "Custom @ ../../etc",
    "ما اسمك",
    "Custom @ ana ba7ebak ya sa7by نص",
    "x".repeat(201),
  ])("rejects %j as a secret name", (name) => {
    expect(() => validateSecretName(name)).toThrow();
  });
});

describe("memory platform files", () => {
  it("refuses bad paths for every operation", async () => {
    const { files } = memoryPlatform();
    await expect(files.readText("../x")).rejects.toThrow();
    await expect(files.writeText("/abs", "x")).rejects.toThrow();
    await expect(files.remove("a/../b")).rejects.toThrow();
    await expect(files.rename("a", "../b")).rejects.toThrow();
    await expect(files.list("..")).rejects.toThrow();
  });
  it("writes atomically, appends, lists and removes", async () => {
    const platform = memoryPlatform();
    const { files, memory } = platform;
    await files.writeText("accounts/1/project.json", "{}", { atomic: true });
    expect(memory.files.has("accounts/1/project.json.tmp")).toBe(false);
    await files.appendBytes("models/m.bin", new Uint8Array([1, 2]));
    await files.appendBytes("models/m.bin", new Uint8Array([3]));
    expect([...(await files.readBytes("models/m.bin"))!]).toEqual([1, 2, 3]);
    expect(await files.list("accounts")).toEqual([{ name: "1", isDir: true }]);
    await files.remove("accounts", { recursive: true });
    expect(await files.readText("accounts/1/project.json")).toBeNull();
  });
});

describe("openExternal", () => {
  it.each(["https://x.com/a/status/1", "https://ollama.com/download"])("allows %s", (url) => {
    expect(isAllowedExternalUrl(url)).toBe(true);
  });
  it.each([
    "http://x.com/a",
    "https://x.com.evil.com/a",
    "https://evil.com/?https://x.com",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://user:pw@x.com/",
    "https://x.com:8443/",
    "not a url",
  ])("refuses %s", (url) => {
    expect(isAllowedExternalUrl(url)).toBe(false);
  });
  it("memory platform refuses and records", async () => {
    const p = memoryPlatform();
    await p.openExternal("https://x.com/a/status/1");
    await expect(p.openExternal("https://evil.com")).rejects.toThrow();
    expect(p.memory.opened).toEqual(["https://x.com/a/status/1"]);
  });
});

describe("source registry", () => {
  it("takes the open-able hosts from the enabled sources", () => {
    expect(sourceHosts()).toContain("x.com");
    expect(isAllowedExternalUrl("https://help.x.com/en")).toBe(true);
    expect(isAllowedExternalUrl("https://instagram.com/a")).toBe(false); // coming soon: not enabled, no hosts
  });
});

describe("memory platform fetcher", () => {
  it("reaches only localhost origins", async () => {
    const calls: string[] = [];
    const p = memoryPlatform({
      fetch: (async (url: string) => {
        calls.push(url);
        return new Response("ok");
      }) as unknown as typeof fetch,
    });
    const f = p.fetcher(["https://api.x.com", "http://localhost:11434"]);
    expect((await f({ url: "http://localhost:11434/api/tags", method: "GET" })).status).toBe(200);
    await expect(f({ url: "https://api.x.com/2/users/me", method: "GET" })).rejects.toMatchObject({ code: "network_host_not_allowed" });
    await expect(f({ url: "http://localhost:1234/x", method: "GET" })).rejects.toMatchObject({ code: "network_host_not_allowed" });
    expect(calls).toEqual(["http://localhost:11434/api/tags"]);
  });
});
