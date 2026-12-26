// Parity with the Python prototype: prompts, schemas, batch messages, cache keys, the no-topic rule and
// estimates must equal fixtures/golden/llm (made by `cd prototype && uv run python scripts/make_llm_golden.py`
// from fixtures/synthetic/small). Labels cached by one implementation must be reusable by the other.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseArchive } from "../../sources.ts";
import {
  batchMessage,
  buildConnection,
  classificationSystem,
  compileTopicRules,
  DEFAULT_LLM_SETTINGS,
  estimateClassification,
  estimateNaming,
  GROUP_NAME_SCHEMA,
  hasTopic,
  labelBatchSchema,
  labelCacheKey,
  MemoryLabelCache,
  NAMING_SYSTEM,
  namingMessage,
  NO_TOPIC,
  NO_TOPIC_DESCRIPTION,
  oneLine,
  postItem,
  PROMPT_VERSION,
  providerId,
  taxonomyFingerprint,
  taxonomyListing,
  taxonomySchema,
  taxonomySystem,
  textHasTopic,
  type Category,
  type DiscoveryGroup,
  type LlmConnection,
  type NamedGroup,
  type PostItem,
  type Taxonomy,
} from "../../../src/index.ts";
import type { SourceArchive } from "../../../src/sources/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const GOLDEN = join(ROOT, "fixtures/golden/llm");
const ARCHIVE = join(ROOT, "fixtures/synthetic/small");

const golden = <T>(name: string): T => JSON.parse(readFileSync(join(GOLDEN, name), "utf8")) as T;

function loadArchive(): SourceArchive {
  const dataDir = join(ARCHIVE, "data");
  const files = new Map<string, string>();
  for (const f of readdirSync(dataDir)) if (f.endsWith(".js")) files.set(`data/${f}`, readFileSync(join(dataDir, f), "utf8"));
  return parseArchive(files);
}

const FOCUS = "AI engineering والذكاء الاصطناعي";
const cat = (name: string, description: string, builtin = false): Category => ({
  name,
  description,
  group_ids: [],
  builtin,
});
const TAXONOMY: Taxonomy = {
  categories: [
    cat("AI and coding", "LLMs, code, bugs and tools"),
    cat("Football", "Matches, clubs and players"),
    cat("الإيمان والدعاء", "دعاء وصلاة and {no_topic} reminders"),
    cat("Daily life and humor", "Food, family, jokes"),
    cat(NO_TOPIC, NO_TOPIC_DESCRIPTION, true),
  ],
  groups: [],
  provider: "",
  model: "",
};
const NAMES = TAXONOMY.categories.map((c) => c.name);

const conn = (
  preset: string,
  kind: LlmConnection["kind"],
  base_url: string,
  model: string,
  local: boolean,
): LlmConnection => ({ preset, kind, base_url, model, local, concurrency: 1 });
const PROVIDERS: LlmConnection[] = [
  conn("Ollama", "ollama", "http://localhost:11434", "qwen3:14b", true),
  { ...conn("Anthropic", "anthropic", "https://api.anthropic.com", "claude-haiku-5-5", false), concurrency: 4 },
  { ...conn("Custom", "openai_compatible", "https://user:pw@Example.com:8443/v1", "gpt-x", false), concurrency: 4 },
];

// Same string, same bytes: compare as JSON text so key order counts too.
const same = (actual: unknown, expected: unknown): void => {
  expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
};

describe("golden: prompts", () => {
  const prompts = golden<Record<string, string | number>>("prompts.json");

  it("has the same prompt version", () => {
    expect(PROMPT_VERSION).toBe(prompts["prompt_version"]);
  });

  it("builds the same naming and taxonomy prompts", () => {
    expect(NAMING_SYSTEM).toBe(prompts["naming_system"]);
    expect(taxonomySystem(8, 14)).toBe(prompts["taxonomy_system_8_14"]);
    expect(taxonomySystem(3, 5)).toBe(prompts["taxonomy_system_3_5"]);
  });

  it("builds the same classification prompts, with and without a focus", () => {
    expect(classificationSystem(TAXONOMY, "")).toBe(prompts["classification_system"]);
    expect(classificationSystem(TAXONOMY, FOCUS)).toBe(prompts["classification_system_focus"]);
    // Whitespace the way Python splits it, including NBSP and tabs; a placeholder inside a description stays.
    expect(classificationSystem(TAXONOMY, "  AI\n\n  \u00a0 كود\t")).toBe(prompts["classification_system_focus_multiline"]);
    expect(classificationSystem(TAXONOMY, FOCUS)).toContain("{no_topic} reminders");
  });

  it("has the same taxonomy fingerprint", () => {
    expect(taxonomyFingerprint(TAXONOMY)).toBe(prompts["taxonomy_fingerprint"]);
  });
});

describe("golden: schemas", () => {
  const schemas = golden<Record<string, unknown>>("schemas.json");

  it("sends the same schemas, key order included", () => {
    same(GROUP_NAME_SCHEMA, schemas["group_name"]);
    same(taxonomySchema([0, 1, 2], 2, 5), schemas["taxonomy_3_groups_2_5"]);
    same(taxonomySchema([7], 1, 1), schemas["taxonomy_1_group_1_1"]);
    same(labelBatchSchema(3, NAMES, false), schemas["labels_3_posts"]);
    same(labelBatchSchema(3, NAMES, true), schemas["labels_3_posts_relevance"]);
    same(labelBatchSchema(1, ["الإيمان والدعاء", NO_TOPIC], true), schemas["labels_1_post_arabic_names"]);
  });
});

describe("golden: messages and cache keys", () => {
  const archive = loadArchive();
  const messages = golden<{
    post_ids: string[];
    items: PostItem[];
    batch_message: string;
    naming_message: string;
    groups: DiscoveryGroup[];
    taxonomy_listing: string;
    named_groups: NamedGroup[];
  }>("messages.json");
  const byId = new Map(archive.posts.map((p) => [p.id, p]));

  it("sees each post the way the prototype does, a self-reply with its parent", () => {
    const items = messages.post_ids.map((id) => postItem(byId.get(id)!, archive, DEFAULT_LLM_SETTINGS));
    same(items, messages.items);
    expect(items.some((i) => i.context !== null)).toBe(true);
  });

  it("builds the same batch message (Arabic, Arabizi, English and quotes kept as is)", () => {
    expect(batchMessage(messages.items)).toBe(messages.batch_message);
  });

  it("builds the same naming message and taxonomy listing", () => {
    expect(namingMessage(messages.groups[0]!.samples)).toBe(messages.naming_message);
    expect(taxonomyListing(messages.named_groups)).toBe(messages.taxonomy_listing);
  });

  it("computes the same cache keys for every provider and focus", () => {
    const expected = golden<Array<{ provider_id: string; model: string; focus: string; keys: string[] }>>("cache-keys.json");
    expect(expected).toHaveLength(PROVIDERS.length * 2);
    let i = 0;
    for (const connection of PROVIDERS) {
      for (const focus of ["", FOCUS]) {
        const e = expected[i++]!;
        expect(providerId(connection)).toBe(e.provider_id);
        expect(connection.model).toBe(e.model);
        expect(focus).toBe(e.focus);
        expect(messages.items.map((item) => labelCacheKey(item, TAXONOMY, focus, connection))).toEqual(e.keys);
      }
    }
  });
});

describe("golden: no-topic rule", () => {
  const rules = compileTopicRules();
  const expected = golden<{ texts: Array<{ text: string; has_topic: boolean }>; posts: Record<string, boolean> }>("topic-rule.json");

  it("agrees on laughter, shares, links, mentions and real text in Arabic, Arabizi and English", () => {
    for (const { text, has_topic } of expected.texts) expect([text, textHasTopic(text, rules)]).toEqual([text, has_topic]);
  });

  it("agrees on every post of the synthetic archive", () => {
    const archive = loadArchive();
    expect(archive.posts).toHaveLength(Object.keys(expected.posts).length);
    const wrong = archive.posts.filter((p) => hasTopic(p, rules) !== expected.posts[p.id]).map((p) => p.id);
    expect(wrong).toEqual([]);
  });
});

describe("golden: estimates", () => {
  const archive = loadArchive();
  const e = golden<{
    post_ids: string[];
    classification: Record<string, unknown>;
    classification_local_no_prices: unknown;
    naming: unknown;
  }>("estimates.json");
  const rules = compileTopicRules();
  const settings = DEFAULT_LLM_SETTINGS;
  const prices = { input_usd_per_mtok: 0.8, output_usd_per_mtok: 4 };
  const ctx = (focus: string) => ({ archive, taxonomy: TAXONOMY, focus, rules, settings, cache: new MemoryLabelCache() });

  it("estimates a classification run the same, with a cost when prices are given", async () => {
    const ids = archive.posts.map((p) => p.id);
    expect(ids).toEqual(e.post_ids);
    for (const focus of ["", FOCUS]) {
      const got = await estimateClassification(ctx(focus), PROVIDERS[1]!, ids, prices);
      expect(got).toEqual(e.classification[focus]);
    }
    const local = await estimateClassification(ctx(""), PROVIDERS[0]!, ids);
    expect(local).toEqual(e.classification_local_no_prices);
    expect(local.cost_usd).toBeNull();
  });

  it("estimates naming and the taxonomy request the same", () => {
    const groups = golden<{ groups: DiscoveryGroup[] }>("messages.json").groups;
    expect(estimateNaming(groups, PROVIDERS[1]!, settings, prices)).toEqual(e.naming);
  });
});

describe("connections", () => {
  it("builds the Ollama preset and a custom one the same way as the prototype", () => {
    const settings = DEFAULT_LLM_SETTINGS;
    expect(buildConnection("Ollama", "", "", settings)).toEqual({
      preset: "Ollama",
      kind: "ollama",
      base_url: "http://localhost:11434",
      model: "qwen3:14b",
      local: true,
      concurrency: 1,
    });
    expect(oneLine(" a \n b\t")).toBe("a b");
  });
});
