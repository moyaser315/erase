import { describe, expect, it } from "vitest";
import {
  buildContext, classifySensitive, enabledOnly, listItems, PERSONAL_CONTEXT_SCHEMA, renderJson, renderMarkdown, serializeContext, setItemEnabled, setSectionEnabled,
  estimateTokens, type ContextInput,
} from "../../src/index.ts";
import { allTexts, sharesRun, syntheticInput } from "../fixture.ts";

const second = (): ContextInput => {
  const i = syntheticInput("bluesky", "bsky-77");
  return { ...i, posts: i.posts.slice(0, 60).map((p) => ({ ...p, id: `b${p.id}`, clean_text: `${p.clean_text} (bsky)` })), lens: { ...i.lens, primary: Object.fromEntries(Object.entries(i.lens.primary).slice(0, 60).map(([k, v]) => [`b${k}`, v])) } };
};

describe("buildContext", () => {
  const ctx = buildContext([syntheticInput()], { about: "I build local-first tools.", utcOffsetHours: 2 });

  it("has every section with provenance and enabled flags", () => {
    expect(ctx.format).toBe("erase.personal-context");
    expect(ctx.version).toBe(1);
    expect(ctx.about?.text).toBe("I build local-first tools.");
    expect(ctx.about?.provenance.data).toBe("user");
    expect(ctx.focus.map((f) => f.kind).sort()).toEqual(["declared", "latest_era"]);
    expect(ctx.topics.length).toBeGreaterThan(2);
    expect(ctx.eras.map((e) => e.summary)[0]).toMatch(/^2016\u20132019: Football/);
    expect(ctx.voice.map((v) => v.facet)).toEqual(expect.arrayContaining(["languages", "length", "emoji", "kinds", "rhythm"]));
    expect(ctx.interests[0]!.topic).toBe("Programming");
    for (const { item } of listItems(ctx)) {
      expect(typeof item.enabled).toBe("boolean");
      expect(item.provenance.data).toBeTruthy();
    }
    const topic = ctx.topics.find((t) => t.name === "Programming")!;
    expect(topic.provenance.sources).toEqual(["x"]);
    expect(topic.provenance.accounts).toEqual(["x-1001"]);
    expect(topic.provenance.from).toMatch(/^2020-/);
  });

  it("computes trends from first and last thirds", () => {
    const by = Object.fromEntries(ctx.topics.map((t) => [t.name, t.trend]));
    expect(by["Programming"]).toBe("rising");
    expect(by["Football"]).toBe("fading");
  });

  it("keeps about out unless the user wrote it", () => {
    expect(buildContext([syntheticInput()]).about).toBeNull();
  });

  it("moves marked topics to moved past and strips handles from names", () => {
    expect(ctx.movedPast.map((m) => m.topic)).toEqual(["Gaming with"]);
    expect(ctx.movedPast[0]!.reason).toBe("marked_delete");
    expect(ctx.topics.some((t) => t.name.includes("Gaming"))).toBe(false);
    expect(ctx.interests.some((t) => t.topic.includes("Gaming"))).toBe(false);
  });

  it("detects off-topic topics from labels", () => {
    const input = syntheticInput();
    const labels = Object.fromEntries(input.posts.filter((p) => input.lens.primary[p.id] === 2).map((p) => [p.id, { relevance: "off_topic" }]));
    const c = buildContext([{ ...input, labels }]);
    expect(c.movedPast.find((m) => m.topic === "Programming")?.reason).toBe("off_topic");
    expect(c.topics.some((t) => t.name === "Programming")).toBe(false);
  });

  it("merges sources and lists provenance for each", () => {
    const merged = buildContext([syntheticInput(), second()]);
    expect(merged.sources.map((s) => s.sourceId)).toEqual(["bluesky", "x"]);
    const football = merged.topics.find((t) => t.name === "Football")!;
    expect(football.provenance.sources).toEqual(["bluesky", "x"]);
    expect(football.posts).toBeGreaterThan(buildContext([syntheticInput()]).topics.find((t) => t.name === "Football")!.posts);
  });

  it("voice reports Arabic, Arabizi and Latin shares", () => {
    const v = ctx.voice.find((x) => x.facet === "languages")!;
    expect(v.values["arabic"]).toBeGreaterThan(0);
    expect(v.values["arabizi"]).toBeGreaterThan(0);
    expect(v.values["latin"]).toBeGreaterThan(0);
    expect(v.summary).toMatch(/Arabic \d+%/);
  });

  it("is deterministic and independent of input order", () => {
    const a = serializeContext(buildContext([syntheticInput(), second()], { about: "x" }));
    const b = serializeContext(buildContext([second(), syntheticInput()], { about: "x" }));
    const c = serializeContext(buildContext([syntheticInput(), second()], { about: "x" }));
    expect(a).toBe(b);
    expect(a).toBe(c);
  });
});

describe("sensitive topics", () => {
  const ctx = buildContext([syntheticInput()]);

  it("are held back by default, everywhere", () => {
    expect(ctx.sensitive).toHaveLength(1);
    expect(ctx.sensitive[0]!.enabled).toBe(false);
    expect(ctx.sensitive[0]!.category).toBe("religion");
    expect(ctx.topics.some((t) => t.name.includes("Faith"))).toBe(false);
    for (const out of [renderMarkdown(ctx), renderJson(ctx)]) expect(out).not.toMatch(/Faith|Prayer/);
  });

  it("appear only when ticked by name", () => {
    const on = buildContext([syntheticInput()], { sensitiveEnabled: ["islamic faith and prayer"] });
    expect(on.sensitive[0]!.enabled).toBe(true);
    expect(renderMarkdown(on)).toMatch(/Faith: Islamic Faith and Prayer/);
    expect(renderJson(on)).toContain("Islamic Faith and Prayer");
    expect(renderMarkdown(on)).toContain("## Shared by choice");
  });

  it("keep sensitive topics out of eras, interests and focus", () => {
    const input = syntheticInput();
    const c = buildContext([{ ...input, eras: [...input.eras!, { start: "2025Q1", end: "2025Q4", category: 3, share: 0.9 }], project: { llm_focus: "Islamic studies and Arabic poetry" } }]);
    expect(JSON.stringify(c.eras)).not.toMatch(/Faith|Prayer/);
    expect(JSON.stringify(c.interests)).not.toMatch(/Faith|Prayer/);
    const declared = c.focus.find((f) => f.kind === "declared")!;
    expect(declared.sensitive).toBe("religion");
    expect(declared.enabled).toBe(false);
    expect(renderMarkdown(c)).not.toMatch(/Islamic/);
  });

  it("classifier flags English, Arabic and Arabizi names and leaves neutral ones", () => {
    const flagged: Array<[string, string]> = [
      ["Islamic Faith and Prayer", "religion"], ["Religion", "religion"], ["Church and Bible study", "religion"], ["الدين والصلاة", "religion"], ["الإسلام والقرآن", "religion"], ["دعاء وأذكار", "religion"], ["ramadan routines", "religion"],
      ["Political and Social Issues", "politics"], ["Elections 2024", "politics"], ["السياسة المصرية", "politics"], ["الانتخابات", "politics"], ["seyasa", "politics"], ["الثورة والمعارضة", "politics"],
      ["Mental Health", "health"], ["Cancer treatment", "health"], ["الصحة النفسية", "health"], ["العلاج الطبي", "health"], ["اكتئاب", "health"], ["Diabetes tips", "health"],
      ["LGBTQ rights", "sexuality"], ["Dating and romance", "sexuality"], ["Sex education", "sexuality"], ["الجنس والعلاقات", "sexuality"],
    ];
    for (const [name, cat] of flagged) expect(classifySensitive(name), name).toBe(cat);
    const neutral = ["Football", "Programming", "Gaming", "Travel and food", "كرة القدم", "البرمجة", "السفر والطعام", "Transport planning", "Photography", "ana ba7eb el kora", "Startup funding", "الطبيعة والتصوير"];
    for (const name of neutral) expect(classifySensitive(name), name).toBeNull();
  });

  it("sensitiveNames forces a category for a custom topic", () => {
    const c = buildContext([syntheticInput()], { sensitiveNames: { Programming: "health" } });
    expect(c.sensitive.some((s) => s.topic === "Programming")).toBe(true);
    expect(c.topics.some((t) => t.name === "Programming")).toBe(false);
  });
});

describe("review toggles", () => {
  const ctx = buildContext([syntheticInput()], { about: "About me line for review." });

  it("disabled items never reach Markdown or JSON", () => {
    const t = ctx.topics[0]!;
    const off = setItemEnabled(ctx, t.id, false);
    expect(renderMarkdown(off)).not.toContain(`- ${t.name}: `);
    expect(renderJson(off)).not.toContain(t.id);
    const noAbout = setItemEnabled(ctx, "about", false);
    expect(renderMarkdown(noAbout)).not.toContain("About me line");
    expect(renderJson(noAbout)).toContain('"about": null');
  });

  it("section toggle disables every item of the section", () => {
    const off = setSectionEnabled(ctx, "voice", false);
    expect(off.voice.every((v) => !v.enabled)).toBe(true);
    expect(renderMarkdown(off)).not.toContain("## Voice");
    expect(enabledOnly(off).voice).toEqual([]);
  });

  it("disabledIds option starts items switched off", () => {
    const id = ctx.topics[1]!.id;
    const c = buildContext([syntheticInput()], { disabledIds: [id] });
    expect(c.topics.find((t) => t.id === id)!.enabled).toBe(false);
  });

  it("toggling does not mutate the original", () => {
    const before = serializeContext(ctx);
    setItemEnabled(ctx, ctx.topics[0]!.id, false);
    expect(serializeContext(ctx)).toBe(before);
  });
});

describe("renderers", () => {
  const ctx = buildContext([syntheticInput()], { about: "I build local-first tools." });

  it("Markdown is concise, ordered and isolates Arabic names", () => {
    const md = renderMarkdown(ctx);
    expect(md.startsWith("# Personal context")).toBe(true);
    expect(md.indexOf("## About me")).toBeLessThan(md.indexOf("## Topics"));
    expect(md).toContain("\u2068كرة القدم والتشجيع\u2069");
    expect(renderMarkdown(ctx, { bidi: false })).not.toContain("\u2068");
    expect(md).toMatch(/- Programming: \d+% of posts, 2020\u20132024/);
  });

  it("respects the token budget and keeps the most important lines", () => {
    const full = renderMarkdown(ctx);
    const small = renderMarkdown(ctx, { tokenBudget: 120 });
    expect(estimateTokens(small)).toBeLessThanOrEqual(120);
    expect(small.length).toBeLessThan(full.length);
    expect(small).toContain("I build local-first tools.");
    expect(small).toContain("## Current focus");
    expect(renderMarkdown(ctx, { tokenBudget: 10_000 })).toBe(full);
  });

  it("JSON twin has version and format and matches the schema", () => {
    const parsed = JSON.parse(renderJson(ctx));
    expect(parsed.format).toBe("erase.personal-context");
    expect(parsed.version).toBe(1);
    expect(validate(PERSONAL_CONTEXT_SCHEMA, parsed, PERSONAL_CONTEXT_SCHEMA)).toEqual([]);
    expect(validate(PERSONAL_CONTEXT_SCHEMA, { ...parsed, version: 2 }, PERSONAL_CONTEXT_SCHEMA)).not.toEqual([]);
    expect(validate(PERSONAL_CONTEXT_SCHEMA, { ...parsed, extra: 1 }, PERSONAL_CONTEXT_SCHEMA)).not.toEqual([]);
  });
});

describe("hard guarantees", () => {
  const inputs = [syntheticInput(), second()];
  const variants = [
    buildContext(inputs, { about: "Writes about football and code.", sensitiveEnabled: ["Islamic Faith and Prayer"] }),
    buildContext(inputs),
  ];
  const outputs = variants.flatMap((c) => [renderMarkdown(c), renderJson(c), renderMarkdown(c, { tokenBudget: 200 })]);
  const texts = allTexts(inputs);

  it("no raw post text of 12+ characters appears in any output", () => {
    expect(texts.length).toBeGreaterThan(100);
    for (const out of outputs) for (const t of texts) expect(sharesRun(out, t), t).toBe(false);
  });

  it("no mention, handle or URL from posts appears", () => {
    for (const out of outputs) {
      expect(out).not.toMatch(/rival_fan|buddy_one/);
      expect(out).not.toMatch(/@\w/);
      expect(out).not.toMatch(/https?:\/\//);
    }
  });

  it("the review model holds no post text either", () => {
    for (const c of variants) {
      const s = serializeContext(c);
      for (const t of texts) expect(sharesRun(s, t), t).toBe(false);
    }
  });

  it("a topic name that tries to carry a handle or link is cleaned", () => {
    const input = syntheticInput();
    const names = { ...input.lens.names, "0": "Football with @someone_else https://evil.example/x" };
    const c = buildContext([{ ...input, lens: { ...input.lens, names } }]);
    const out = renderMarkdown(c) + renderJson(c);
    expect(out).not.toMatch(/someone_else|evil\.example/);
  });
});

// Minimal JSON Schema subset validator (type, const, enum, required, properties, items, anyOf, $ref, additionalProperties).
function validate(schema: unknown, value: unknown, root: unknown, path = "$"): string[] {
  const s = schema as Record<string, unknown>;
  if (typeof s["$ref"] === "string") {
    const target = (s["$ref"] as string).slice(2).split("/").reduce((o, k) => (o as Record<string, unknown>)[k], root);
    return validate(target, value, root, path);
  }
  if (s["anyOf"]) {
    const alts = s["anyOf"] as unknown[];
    return alts.some((a) => validate(a, value, root, path).length === 0) ? [] : [`${path}: no alternative matches`];
  }
  const errs: string[] = [];
  if ("const" in s && value !== s["const"]) errs.push(`${path}: const`);
  if (s["enum"] && !(s["enum"] as unknown[]).includes(value)) errs.push(`${path}: enum`);
  if (s["type"]) {
    const types = Array.isArray(s["type"]) ? (s["type"] as string[]) : [s["type"] as string];
    const t = value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" && Number.isInteger(value) ? "integer" : typeof value;
    if (!types.includes(t) && !(t === "integer" && types.includes("number"))) errs.push(`${path}: type ${t}`);
  }
  if (Array.isArray(value) && s["items"]) value.forEach((v, i) => errs.push(...validate(s["items"], v, root, `${path}[${i}]`)));
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    const props = (s["properties"] ?? {}) as Record<string, unknown>;
    for (const r of (s["required"] ?? []) as string[]) if (!(r in o)) errs.push(`${path}.${r}: missing`);
    for (const [k, v] of Object.entries(o)) {
      if (k in props) errs.push(...validate(props[k], v, root, `${path}.${k}`));
      else if (s["additionalProperties"] === false) errs.push(`${path}.${k}: extra`);
      else if (s["additionalProperties"] && typeof s["additionalProperties"] === "object") errs.push(...validate(s["additionalProperties"], v, root, `${path}.${k}`));
    }
  }
  return errs;
}
