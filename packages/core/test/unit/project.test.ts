import { describe, expect, it } from "vitest";
import {
  applyMerges,
  archiveFingerprint,
  loadProject,
  newProject,
  projectMatches,
  saveProject,
  selectedForDeletion,
} from "../../src/project.ts";
import { makePost } from "../helpers.ts";

const posts = ["3", "10", "2"].map((id) => makePost({ id }));

describe("archiveFingerprint", () => {
  it("is stable and independent of post order", () => {
    const fp = archiveFingerprint(posts);
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(archiveFingerprint([...posts].reverse())).toBe(fp);
    expect(archiveFingerprint(posts.slice(1))).not.toBe(fp);
  });
});

describe("save and load", () => {
  const state = newProject(
    {
      archive: { fingerprint: archiveFingerprint(posts), post_count: 3, account_id: "42", username: "me_user" },
      k: 12,
      tau: 0.82,
      delta: 0.03,
      rejected: [4],
      merged: [[1, 5]],
      names: { "0": "Rust", "2": "قهوة" },
      category_decisions: { "0": "keep", "2": "delete" },
      post_decisions: { "10": "keep" },
      brand: { description: "tech + faith" },
    },
    new Date("2026-12-01T00:00:00Z"),
  );

  it("round-trips", () => {
    const json = saveProject(state, new Date("2026-12-13T00:00:00Z"));
    const loaded = loadProject(json);
    expect(loaded).toEqual({ ...state, updated_at: "2026-12-13T00:00:00Z" });
    expect(loaded.created_at).toBe("2026-12-01T00:00:00Z");
    expect(projectMatches(loaded, posts)).toBe(true);
    expect(projectMatches(loaded, posts.slice(1))).toBe(false);
  });

  it("rejects invalid files", () => {
    expect(() => loadProject("nope")).toThrow(/not JSON/);
    expect(() => loadProject(JSON.stringify({ ...state, version: 2 }))).toThrow(/version/);
    expect(() => loadProject(JSON.stringify({ ...state, category_decisions: { "0": "maybe" } }))).toThrow(
      /category_decisions/,
    );
    expect(() => loadProject(JSON.stringify({ ...state, rejected: ["1"] }))).toThrow(/rejected/);
  });

  it("refuses inherited-looking keys, non-finite numbers and malformed ids", () => {
    const json = saveProject(state);
    const bad = (from: string, to: string) => () => loadProject(json.replace(from, to));
    expect(bad('"0": "Rust"', '"__proto__": "Rust"')).toThrow(/names/);
    expect(bad('"10": "keep"', '"constructor": "keep"')).toThrow(/post_decisions/);
    expect(bad('"tau": 0.82', '"tau": 1e400')).toThrow(/k\/tau\/delta/);
    expect(bad('"k": 12', '"k": -1')).toThrow(/k\/tau\/delta/);
    expect(bad('"account_id": "42"', '"account_id": "../42"')).toThrow(/account_id/);
    expect(bad('"username": "me_user"', '"username": "![x](https://a.example/p.gif)"')).toThrow(/username/);
    expect(() => loadProject('{"__proto__": {"version": 1}}')).toThrow(expect.objectContaining({ code: "project_invalid" }));
  });

  it("ignores unknown fields", () => {
    const loaded = loadProject(JSON.stringify({ ...state, extra: "x" }));
    expect("extra" in loaded).toBe(false);
  });
});

describe("decisions", () => {
  it("applies merges", () => {
    expect(Array.from(applyMerges([0, 1, 5, 2, -1, 5], [[1, 5]]))).toEqual([0, 1, 1, 2, -1, 1]);
  });

  it("combines category decisions with per-post overrides", () => {
    const ps = ["a", "b", "c", "d"].map((id) => makePost({ id }));
    const del = selectedForDeletion(ps, [0, 0, 1, -1], {
      category_decisions: { "0": "delete", "-1": "delete" },
      post_decisions: { b: "keep", c: "delete" },
    });
    expect(del).toEqual(["a", "c", "d"]);
  });
});
