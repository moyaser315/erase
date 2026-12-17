import { SourceRegistry } from "@erase/core";
import { describe, expect, it } from "vitest";
import { xSource } from "../../src/index.ts";
import { basicArchiveFiles } from "../testing.ts";

describe("xSource", () => {
  const registry = new SourceRegistry([xSource]);

  it("recognizes an X archive by file names, also under a folder", () => {
    expect(registry.detect([...basicArchiveFiles("twitter-2026/").keys()]).map((s) => s.id)).toEqual(["x"]);
    expect(registry.detect(["posts_1.json", "profile/info.html"])).toEqual([]);
  });

  it("parses to a neutral archive with the account mapped", async () => {
    const archive = await registry.parse(basicArchiveFiles());
    expect(archive.sourceId).toBe("x");
    expect(archive.account).toMatchObject({ id: "42", handle: "me_user", name: "Me" });
    expect(archive.posts.length).toBeGreaterThan(0);
  });

  it("builds links only from valid handles and ids", () => {
    expect(xSource.links.itemUrl({ id: "12" }, { handle: "me_user" })).toBe("https://x.com/me_user/status/12");
    expect(xSource.links.itemUrl({ id: "12" }, { handle: "a/b" })).toBeNull();
    expect(xSource.links.itemUrl({ id: "12" }, null)).toBeNull();
    expect(xSource.links.profileUrl("me_user")).toBe("https://x.com/me_user");
    expect(xSource.links.profileUrl("a b")).toBeNull();
  });

  it("offers its exports and the API cleanup", async () => {
    const archive = await registry.parse(basicArchiveFiles());
    const filtered = xSource.exports.find((e) => e.id === "filtered-archive")!;
    expect(String(filtered.build(archive, ["999"]))).toMatch(/^window\.YTD\.tweets\.part0 = /);
    expect(xSource.cleanup.map((m) => m.kind)).toEqual(["api"]);
    expect(xSource.hosts).toContain("x.com");
    expect(xSource.importer.guide.steps.length).toBeGreaterThan(0);
  });
});
