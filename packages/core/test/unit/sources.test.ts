import { describe, expect, it } from "vitest";
import { archivePaths } from "../../src/sources/files.ts";
import { SourceRegistry } from "../../src/sources/registry.ts";
import type { SourceDefinition } from "../../src/sources/types.ts";
import { exportCsv, exportMarkdown } from "../../src/export.ts";
import { makePost } from "../helpers.ts";

function fake(id: string, marker: string): SourceDefinition {
  return {
    id,
    name: id.toUpperCase(),
    hosts: [`${id}.example`],
    importer: {
      detect: (paths) => paths.some((p) => p.endsWith(marker)),
      parse: (_input, _limits) => ({ sourceId: id, account: { id: "1", handle: "me" }, posts: [], likes: [], deleted: [], warnings: [] }),
      guide: { title: "t", url: null, steps: [], waitTime: "", fileHint: "" },
    },
    ids: { isItemId: () => true, isHandle: () => true },
    links: { itemUrl: (post) => `https://${id}.example/${post.id}`, profileUrl: () => null },
    kinds: { post: "post", reply: "reply", repost: "boost" },
    cleanup: [],
    exports: [],
  };
}

describe("SourceRegistry", () => {
  const registry = new SourceRegistry([fake("a", "a.json"), fake("b", "b.json")]);

  it("lists, gets and refuses duplicates and unknown ids", () => {
    expect(registry.list().map((s) => s.id)).toEqual(["a", "b"]);
    expect(registry.get("a").name).toBe("A");
    expect(() => registry.get("zz")).toThrowError(expect.objectContaining({ code: "source_unknown" }));
    expect(() => registry.register(fake("a", "x"))).toThrowError(expect.objectContaining({ code: "source_unknown" }));
    expect(registry.hosts()).toEqual(["a.example", "b.example"]);
  });

  it("detects by file names, for maps, records and zips", async () => {
    const files = new Map([["export/b.json", "{}"]]);
    expect(registry.detectInput(files).id).toBe("b");
    expect(archivePaths({ "x/a.json": "" })).toEqual(["x/a.json"]);
    expect((await registry.parse(files)).sourceId).toBe("b");
    expect((await registry.parse(files, { sourceId: "a" })).sourceId).toBe("a");
  });

  it("says when nothing or several sources match", () => {
    expect(() => registry.detectInput({ "readme.txt": "" })).toThrowError(expect.objectContaining({ code: "archive_unrecognized" }));
    const both = new SourceRegistry([fake("a", ".json"), fake("b", ".json")]);
    expect(() => both.detectInput({ "x.json": "" })).toThrowError(expect.objectContaining({ code: "archive_unrecognized" }));
  });
});

describe("neutral exports", () => {
  const posts = [makePost({ id: "7", text: "مرحبا ana hena" })];
  it("takes links from the source, and writes none without one", () => {
    expect(exportCsv(posts, { primary: [0], itemUrl: (p) => `https://a.example/${p.id}` })).toContain(",https://a.example/7,false");
    expect(exportCsv(posts, { primary: [0] })).toContain(",,false");
    expect(exportMarkdown(posts, { itemUrl: (p) => `https://a.example/${p.id}` })).toContain("[View original](https://a.example/7)");
  });
});
