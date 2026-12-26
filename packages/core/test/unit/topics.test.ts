import { describe, expect, it } from "vitest";
import { analyze, FakeEmbedder } from "../../src/index.ts";
import { categoryTopics, topicLines, topicVectors, TOPICS, type BuiltinTopic } from "../../src/topics.ts";
import type { SourceArchive } from "../../src/sources/types.ts";
import type { LangClass } from "../../src/types.ts";
import { makePost } from "../helpers.ts";

const ARABIC = /[\u0600-\u06FF]/;

describe("the built-in topic list", () => {
  it("has unique ids and names, and lines in English, Arabic and Arabizi for every topic", () => {
    expect(TOPICS.length).toBeGreaterThanOrEqual(50);
    expect(new Set(TOPICS.map((t) => t.id)).size).toBe(TOPICS.length);
    expect(new Set(TOPICS.map((t) => t.name)).size).toBe(TOPICS.length);
    for (const t of TOPICS) {
      expect(t.en.length, t.id).toBeGreaterThan(0);
      expect(t.ar.length, t.id).toBeGreaterThan(0);
      expect(t.arabizi.length, t.id).toBeGreaterThan(0);
      for (const line of t.ar) expect(ARABIC.test(line), `${t.id}: ${line}`).toBe(true);
      for (const line of [...t.en, ...t.arabizi]) expect(ARABIC.test(line), `${t.id}: ${line}`).toBe(false);
    }
  });

  it("marks the everyday chatter topics", () => {
    expect(TOPICS.filter((t) => t.everyday).map((t) => t.id)).toEqual(["daily-life", "feelings", "greetings", "advice", "complaints"]);
  });
});

const tiny: BuiltinTopic[] = [
  { id: "a", name: "A", everyday: false, en: ["a1", "a2"], ar: ["أ"], arabizi: ["a"] },
  { id: "b", name: "B", everyday: true, en: ["b1"], ar: ["ب"], arabizi: ["b"] },
];

describe("topicLines", () => {
  it("lists each topic's English, then Arabic, then Arabizi lines, with the owning topic", () => {
    expect(topicLines(tiny)).toEqual({ texts: ["a1", "a2", "أ", "a", "b1", "ب", "b"], owner: [0, 0, 0, 0, 1, 1, 1] });
  });
});

describe("topicVectors", () => {
  it("sums each topic's lines and normalizes", () => {
    const lines = Float32Array.from([1, 0, 1, 0, 0, 2]); // three 2-d lines: topic 0 gets rows 0 and 1, topic 1 row 2
    const v = topicVectors(lines, 2, [0, 0, 1], 2);
    expect(Array.from(v)).toEqual([1, 0, 0, 1]);
  });
});

describe("categoryTopics", () => {
  // Topic 0 points along x, topic 1 along y, topic 2 along z.
  const topics = Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]);

  it("names each category by the topic its posts lean to, summed over the posts", () => {
    const raw = Float32Array.from([
      0.9, 0.1, 0, // category 0: x
      0.2, 0.8, 0, // category 0: y, but less than the x post leans to x... summed below
      0, 0.1, 0.9, // category 1: z
    ]);
    // category 0 relative sums: x: (0.9-1/3)+(0.2-1/3), y: (0.1-1/3)+(0.8-1/3) → x 0.433, y 0.233
    expect(categoryTopics(raw, 3, [0, 0, 1], topics)).toEqual([0, 2]);
  });

  it("breaks ties toward the lower topic, gives -1 to an empty category and skips negative ids", () => {
    const raw = Float32Array.from([0.5, 0.5, 0, 0, 0, 1]);
    expect(categoryTopics(raw, 3, [0, -1], topics)).toEqual([0]);
    expect(categoryTopics(raw, 3, [1, -1], topics)).toEqual([-1, 0]);
  });

  it("returns -1 for every category when there are no topic vectors", () => {
    expect(categoryTopics(Float32Array.from([1, 0]), 2, [0], new Float64Array(0))).toEqual([-1]);
  });
});

describe("analyze names every category", () => {
  it("gives one built-in topic per category, for Arabic, Arabizi and mixed posts", async () => {
    const texts = [
      "الاهلي كسب الماتش النهارده جون عالمي",
      "el ahly kesb el match el naharda",
      "great goal in the match tonight",
      "صليت الفجر الحمد لله",
      "el emte7anat bokra w mazakertsh",
      "fixed a bug in my python code",
      "الكود ده فيه bug غريب",
      "studying for exams all night",
    ];
    const lang = (t: string): LangClass => (ARABIC.test(t) ? "arabic" : /\d/.test(t) || /^el /.test(t) ? "arabizi" : "latin");
    const posts = texts.map((text, i) =>
      makePost({ id: String(1000 + i), text, clean_text: text, lang_class: lang(text), created_at: `2024-0${i + 1}-01T10:00:00Z` }),
    );
    const archive: SourceArchive = { sourceId: "x", account: null, posts, likes: [], deleted: [], warnings: [] };
    const analysis = await analyze(archive, { embedder: new FakeEmbedder(), k: 3 });
    const { topics, count } = analysis.categorization;
    expect(topics).toHaveLength(count);
    for (const t of topics) expect(t).toBeGreaterThanOrEqual(0);
    for (const t of topics) expect(t).toBeLessThan(TOPICS.length);
    expect(analysis.topicVectors).toHaveLength(TOPICS.length * analysis.dim);
  });
});
