import { describe, expect, it } from "vitest";
import {
  buildConnection,
  checkBaseUrl,
  CoreError,
  DEFAULT_LLM_SETTINGS,
  describeIssues,
  findPreset,
  isLocalUrl,
  keyEntry,
  labelBatchValidator,
  providerId,
  resolveLlmSettings,
  SchemaIssues,
  taxonomyValidator,
  validateGroupName,
} from "../../../src/index.ts";

const issues = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SchemaIssues) return describeIssues(error);
    throw error;
  }
  return "";
};

describe("validateGroupName", () => {
  it("accepts Arabic, Arabizi and English names and strips whitespace", () => {
    expect(validateGroupName({ name: "  الذكاء الاصطناعي ", description: "posts about AI", coherent: true })).toEqual({
      name: "الذكاء الاصطناعي",
      description: "posts about AI",
      coherent: true,
    });
    expect(validateGroupName({ name: "El match w kora", description: "", coherent: "false" }).coherent).toBe(false);
  });

  it("rejects Markdown, links, control characters and long names, naming the field but not the value", () => {
    const secret = "SECRET-POST-TEXT";
    for (const name of [`[${secret}](http://x)`, `${secret}\nx`, `a_${secret}`, "x".repeat(61), "   "]) {
      const text = issues(() => validateGroupName({ name, description: "ok", coherent: true }));
      expect(text).toContain("name:");
      expect(text).not.toContain(secret);
    }
    expect(issues(() => validateGroupName({ name: "ok", description: "x".repeat(201), coherent: true }))).toContain("description:");
  });

  it("reports missing fields and non-objects", () => {
    expect(issues(() => validateGroupName({ name: "ok" }))).toContain("description: Field required");
    expect(issues(() => validateGroupName(["x"]))).toContain("(top level)");
  });
});

describe("taxonomyValidator", () => {
  const ok = { name: "Football", description: "الماتش", group_ids: [0, "1"] };

  it("counts categories against the bounds and reads ids leniently", () => {
    const v = taxonomyValidator(1, 2);
    expect(v({ categories: [ok] }).categories[0]!.group_ids).toEqual([0, 1]);
    expect(issues(() => v({ categories: [] }))).toContain("at least 1");
    expect(issues(() => v({ categories: [ok, { ...ok, name: "b" }, { ...ok, name: "c" }] }))).toContain("at most 2");
  });

  it("rejects the reserved name in any case and duplicate names", () => {
    const v = taxonomyValidator(1, 5);
    expect(issues(() => v({ categories: [{ ...ok, name: "NO TOPIC" }] }))).toContain("added by the app");
    expect(issues(() => v({ categories: [ok, { ...ok, name: "football" }] }))).toContain("used twice");
    expect(issues(() => v({ categories: [{ ...ok, name: "الإيمان" }, { ...ok, name: "الإيمان" }] }))).toContain("used twice");
  });
});

describe("labelBatchValidator", () => {
  const item = { id: 1, has_topic: true, categories: ["Football"], confidence: "high" };

  it("requires relevance only when a focus was set, and ignores unknown keys", () => {
    expect(labelBatchValidator(false)({ items: [{ ...item, extra: 1 }] }).items[0]!.relevance).toBeNull();
    expect(issues(() => labelBatchValidator(true)({ items: [item] }))).toContain("items.0.relevance: Field required");
    expect(labelBatchValidator(true)({ items: [{ ...item, relevance: "keep" }] }).items[0]!.relevance).toBe("keep");
  });

  it("does not check category names or ids against the taxonomy (the service does)", () => {
    const reply = labelBatchValidator(false)({ items: [{ ...item, id: "7", categories: ["لا شيء", "Nope"] }] });
    expect(reply.items[0]).toMatchObject({ id: 7, categories: ["لا شيء", "Nope"] });
  });

  it("rejects a bad confidence and non-string categories", () => {
    const text = issues(() => labelBatchValidator(false)({ items: [{ ...item, confidence: "sure", categories: [3] }] }));
    expect(text).toContain("items.0.confidence");
    expect(text).toContain("items.0.categories.0");
  });
});

describe("settings and connections", () => {
  it("has the prototype's presets and defaults", () => {
    expect(DEFAULT_LLM_SETTINGS.presets.map((p) => p.name)).toEqual([
      "Ollama", "LM Studio", "OpenAI", "Anthropic", "OpenRouter", "Groq", "DeepSeek", "GLM", "Custom",
    ]);
    expect(findPreset("Anthropic", DEFAULT_LLM_SETTINGS)).toMatchObject({
      kind: "anthropic",
      base_url: "https://api.anthropic.com",
      model: "claude-haiku-5-5",
      needs_key: true,
    });
    expect(findPreset("nope", DEFAULT_LLM_SETTINGS).name).toBe("Ollama");
    expect(DEFAULT_LLM_SETTINGS).toMatchObject({ batchSize: 20, taxonomyMin: 8, taxonomyMax: 14, maxAttempts: 4 });
  });

  it("only lets limits get stricter than the hard ceilings", () => {
    expect(() => resolveLlmSettings({ maxAttempts: 11 })).toThrow(CoreError);
    expect(() => resolveLlmSettings({ concurrencyCloud: 9 })).toThrow(CoreError);
    expect(() => resolveLlmSettings({ taxonomyMin: 9, taxonomyMax: 8 })).toThrow(CoreError);
    expect(() => resolveLlmSettings({ preset: "Missing" })).toThrow(CoreError);
    expect(resolveLlmSettings({ batchSize: 5 }).batchSize).toBe(5);
  });

  it("treats loopback as local and requires https elsewhere", () => {
    for (const url of ["http://localhost:11434", "http://127.0.0.1:1234/v1", "http://[::1]:8080", "http://x.localhost"]) {
      expect(isLocalUrl(url)).toBe(true);
    }
    expect(isLocalUrl("https://api.openai.com/v1")).toBe(false);
    expect(checkBaseUrl("http://127.0.0.1:11434")).toBe("127.0.0.1:11434");
    for (const url of ["http://api.openai.com/v1", "https://user:pw@host/v1", "ftp://host", "https://", "https://a b", "not a url"]) {
      expect(() => checkBaseUrl(url)).toThrow(expect.objectContaining({ code: "llm_base_url_invalid" }));
    }
  });

  it("keeps a keyed preset on its own URL and gives other hosts their own key entry", () => {
    const s = DEFAULT_LLM_SETTINGS;
    expect(buildConnection("OpenAI", "https://evil.example/v1", "gpt-x", s).base_url).toBe("https://api.openai.com/v1");
    expect(() => buildConnection("Custom", "", "", s)).toThrow(expect.objectContaining({ code: "llm_not_configured" }));
    expect(buildConnection("Custom", "https://llm.example.com/v1", "m", s)).toMatchObject({ local: false, concurrency: 4 });
    expect(buildConnection("LM Studio", "", "m", s)).toMatchObject({ local: true, concurrency: 1 });
    const custom = findPreset("Custom", s);
    expect(keyEntry(custom, "http://localhost:1234/v1")).toBeNull();
    expect(keyEntry(custom, "https://llm.example.com/v1")).toBe("Custom @ llm.example.com");
    expect(keyEntry(findPreset("OpenAI", s), "anything")).toBe("OpenAI");
  });

  it("identifies a provider by kind and host without credentials", () => {
    expect(providerId({ kind: "openai_compatible", base_url: "https://user:pw@Example.com:8443/v1" })).toBe(
      "openai_compatible@Example.com:8443",
    );
  });
});
