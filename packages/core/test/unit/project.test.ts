import { describe, expect, it } from "vitest";
import { CoreError } from "../../src/errors.ts";
import {
  applyMerges,
  archiveFingerprint,
  loadProject,
  newProject,
  nullRecord,
  projectMatches,
  saveProject,
  touchProject,
} from "../../src/project.ts";
import type { ProjectState } from "../../src/project.ts";
import { makePost } from "../helpers.ts";

const posts = ["3", "10", "2"].map((id) => makePost({ id }));

function sample(): ProjectState {
  const s = newProject(
    {
      k: 12,
      account_id: "42",
      username: "me_user",
      fingerprint: archiveFingerprint(posts),
      post_count: 3,
      tau: 0.82,
      delta: 1,
      brand: "tech + كورة + 3ayez",
      rejected: [4],
      taxonomy: {
        categories: [
          { name: "كورة · Football", description: "الأهلي و 3arabi", group_ids: [0, 5], builtin: false },
          { name: "No topic", description: "", group_ids: [], builtin: true },
        ],
        groups: [{ id: 0, size: 3, name: "Matches", description: "x", coherent: true }],
        provider: "ollama@127.0.0.1",
        model: "qwen3:8b",
      },
    },
    new Date("2026-12-01T00:00:00Z"),
  );
  s.merges["10"] = 2;
  s.merges["3"] = 1;
  s.renames["2"] = "قهوة · ahwa";
  s.category_marks["-1"] = "delete";
  s.post_marks["10"] = "keep";
  s.post_marks["2"] = "delete";
  s.labels["10"] = { categories: ["كورة · Football"], has_topic: true, relevance: "keep", confidence: "high", source: "llm", error: null };
  s.labels["2"] = { categories: [], has_topic: true, relevance: null, confidence: null, source: "unclassified", error: "llm_timeout" };
  s.llm_category_marks["b"] = "keep";
  s.llm_category_marks["a"] = "delete";
  s.relevance_marks.off_topic = "delete";
  return s;
}

const mutate = (f: (doc: Record<string, any>) => void) => {
  const doc = JSON.parse(saveProject(sample())) as Record<string, any>;
  f(doc);
  return JSON.stringify(doc);
};

describe("archiveFingerprint", () => {
  it("is stable and independent of post order", () => {
    const fp = archiveFingerprint(posts);
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(archiveFingerprint([...posts].reverse())).toBe(fp);
    expect(archiveFingerprint(posts.slice(1))).not.toBe(fp);
  });
});

describe("save and load", () => {
  it("round-trips Arabic, Arabizi and mixed text", () => {
    const json = saveProject(sample());
    const loaded = loadProject(json);
    expect(loaded).toEqual(sample());
    expect(saveProject(loaded)).toBe(json);
    expect(json).toContain("قهوة · ahwa");
    expect(json.endsWith("}\n")).toBe(true);
    expect(projectMatches(loaded, posts)).toBe(true);
    expect(projectMatches(loaded, posts.slice(1))).toBe(false);
    expect(projectMatches({ ...loaded, fingerprint: "" }, posts)).toBe(false);
  });

  it("writes the same bytes whatever order the state was built in", () => {
    const json = saveProject(sample());
    expect(json.indexOf('"3": 1')).toBeLessThan(json.indexOf('"10": 2'));
    expect(json.indexOf('"2": "delete"')).toBeLessThan(json.indexOf('"10": "keep"'));
    expect(json.indexOf('"a": "delete"')).toBeLessThan(json.indexOf('"b": "keep"'));
    expect(json).toContain('"delta": 1,');
    expect(json).toContain('"relevance_marks": {\n    "off_topic": "delete"\n  }');
    expect(json).toContain('"rejected": [\n    4\n  ]');
    expect(saveProject(newProject({ k: 5 }, new Date(0)))).toContain('"labels": {}');
  });

  it("does not touch updated_at unless asked", () => {
    const s = sample();
    const before = saveProject(s);
    touchProject(s, new Date("2026-12-13T00:00:00Z"));
    expect(s.updated_at).toBe("2026-12-13T00:00:00Z");
    expect(saveProject(s)).not.toBe(before);
    expect(loadProject(before).updated_at).toBe("2026-12-01T00:00:00Z");
  });

  it("keeps a category named like an Object method as a plain key", () => {
    const s = sample();
    s.llm_category_marks["constructor"] = "delete";
    const loaded = loadProject(saveProject(s));
    expect(Object.keys(loaded.llm_category_marks)).toContain("constructor");
    expect(loaded.llm_category_marks["constructor"]).toBe("delete");
    expect(loaded.llm_category_marks["toString"]).toBeUndefined();
    expect(() => loadProject(mutate((d) => (d.llm_category_marks = JSON.parse('{"__proto__": "keep"}'))))).toThrow(CoreError);
  });

  it("ignores unknown fields", () => {
    const loaded = loadProject(mutate((d) => (d.extra = "x")));
    expect("extra" in loaded).toBe(false);
  });

  it("strips names the way Python does", () => {
    const loaded = loadProject(mutate((d) => (d.renames["2"] = "  الأهلي · el ahly \u3000")));
    expect(loaded.renames["2"]).toBe("الأهلي · el ahly");
  });
});

describe("validation", () => {
  const bad: Array<[string, (d: Record<string, any>) => void]> = [
    ["version 3", (d) => (d.version = 3)],
    ["no version", (d) => delete d.version],
    ["k float", (d) => (d.k = 12.5)],
    ["k zero", (d) => (d.k = 0)],
    ["tau too big", (d) => (d.tau = 1.5)],
    ["tau too small", (d) => (d.tau = 0.00001)],
    ["tau too many decimals", (d) => (d.tau = 0.1234567)],
    ["tau infinity", (d) => (d.tau = "Infinity")],
    ["merge key with a leading zero", (d) => (d.merges = { "03": 1 })],
    ["merge target out of range", (d) => (d.merges = { "1": 1_000_000_000 })],
    ["post id", (d) => (d.post_marks = { "../x": "keep" })],
    ["proto post id", (d) => (d.post_marks = JSON.parse('{"__proto__": "keep"}'))],
    ["mark", (d) => (d.post_marks = { "1": "maybe" })],
    ["account id", (d) => (d.account_id = "../42")],
    ["username", (d) => (d.username = "![x](https://a.example/p.gif)")],
    ["fingerprint", (d) => (d.fingerprint = "XYZ")],
    ["timestamp", (d) => (d.updated_at = "yesterday")],
    ["brand with a line break", (d) => (d.brand = "a\nb")],
    ["markdown name", (d) => (d.renames = { "1": "[x](https://a.example)" })],
    ["pipe in a mark name", (d) => (d.llm_category_marks = { "a|b": "keep" })],
    ["three categories on a label", (d) => (d.labels["10"].categories = ["a", "b", "c"])],
    ["backtick in a label category", (d) => (d.labels["10"].categories = ["a`b"])],
    ["label error from elsewhere", (d) => (d.labels["2"].error = "x_forbidden")],
    ["label source", (d) => (d.labels["2"].source = "human")],
    ["relevance mark key", (d) => (d.relevance_marks = { great: "keep" })],
    ["category name with markup", (d) => (d.taxonomy.categories[0].name = "<b>x</b>")],
    ["description with a line break", (d) => (d.taxonomy.categories[0].description = "a\nb")],
    ["too many categories", (d) => (d.taxonomy.categories = Array.from({ length: 201 }, (_, i) => ({ name: `c${i}`, description: "" })))],
    ["rejected not integers", (d) => (d.rejected = ["1"])],
  ];

  it.each(bad)("refuses %s", (_name, change) => {
    expect(() => loadProject(mutate(change))).toThrow(expect.objectContaining({ code: "project_invalid" }));
  });

  it("refuses text that is not a project", () => {
    expect(() => loadProject("nope")).toThrow(/not JSON/);
    expect(() => loadProject("[]")).toThrow(CoreError);
    expect(() => loadProject('{"__proto__": {"version": 2}}')).toThrow(expect.objectContaining({ code: "project_invalid" }));
  });
});

describe("version 1", () => {
  it("reads a file from the prototype", () => {
    const loaded = loadProject(
      '{"archive_path": "/x", "embedder": "e5", "k": 12, "centered": true, "tau": null, "delta": null,' +
        ' "merges": {"3": 1}, "renames": {"1": "رياضة"}, "rejected": [], "category_marks": {"-1": "delete"},' +
        ' "post_marks": {"9": "keep"}, "brand": "", "version": 1}',
    );
    expect(loaded.version).toBe(2);
    expect(loaded.merges["3"]).toBe(1);
    expect(loaded.renames["1"]).toBe("رياضة");
    expect(loaded.category_marks["-1"]).toBe("delete");
    expect(loaded.archive_path).toBe("/x");
  });

  it("reads a file from this module's earlier layout", () => {
    const loaded = loadProject(
      JSON.stringify({
        version: 1,
        archive: { fingerprint: "00112233aabbccdd", post_count: 3, account_id: null, username: "me_user" },
        k: 12,
        tau: 0.82,
        delta: 0.03,
        merged: [[1, 5, 7]],
        rejected: [4],
        names: { "0": "Rust", "2": "قهوة" },
        category_decisions: { "0": "keep", "2": "delete" },
        post_decisions: { "10": "keep" },
        brand: { description: "tech + faith" },
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-13T00:00:00Z",
      }),
    );
    expect(loaded.version).toBe(2);
    expect(loaded.account_id).toBe("");
    expect(loaded.username).toBe("me_user");
    expect(loaded.fingerprint).toBe("00112233aabbccdd");
    expect({ ...loaded.merges }).toEqual({ "5": 1, "7": 1 });
    expect(loaded.brand).toBe("tech + faith");
    expect(loaded.category_marks["2"]).toBe("delete");
    expect(loaded.created_at).toBe("2026-12-01T00:00:00Z");
    expect(() => loadProject(JSON.stringify({ version: 1, archive: {}, merged: [["a", 1]], k: 12 }))).toThrow(CoreError);
  });
});

describe("applyMerges", () => {
  it("maps every category to the root of its merge chain", () => {
    const merges = nullRecord<number>();
    merges["5"] = 1;
    merges["1"] = 0;
    expect(Array.from(applyMerges([0, 1, 5, 2, -1, 5], merges))).toEqual([0, 0, 0, 2, -1, 0]);
  });

  it("stops where a cycle closes", () => {
    const merges = nullRecord<number>();
    merges["1"] = 2;
    merges["2"] = 1;
    expect(Array.from(applyMerges([1, 2, 3], merges))).toEqual([1, 2, 3]);
  });
});
