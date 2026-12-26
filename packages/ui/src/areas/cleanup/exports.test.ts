import { nullRecord, type Analysis, type Mark, type Post, type SourceArchive } from "@erase/core";
import { exportBackup, exportFilteredArchive, type XArchive } from "@erase/source-x";
import { beforeAll, describe, expect, it } from "vitest";
import { buildExports } from "./exports.ts";
import { buildPlan, type CleanupPlan } from "./plan.ts";
import { freshProject, syntheticAnalysis, withAiLabels } from "./test-data.ts";

/** Like the file on disk: keeps the BOM that `utf8Decode` drops. */
const utf8Decode = (bytes: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

let analysis: Analysis;
let plan: CleanupPlan;
beforeAll(async () => {
  analysis = await syntheticAnalysis();
  const project = withAiLabels(freshProject(analysis), analysis);
  project.llm_category_marks = Object.assign(nullRecord<Mark>(), { Football: "delete" as const });
  plan = buildPlan(analysis, project);
});

const post = (id: string, text: string, overrides: Partial<Post> = {}): Post => ({
  id, created_at: "2024-03-01T10:00:00Z", kind: "post", text, clean_text: text, x_lang: "en", lang_class: "latin",
  reply_to_id: null, reply_to_handle: null, repost_of_handle: null, likes: 0, reposts: 0, urls: [], mentions: [], hashtags: [], has_media: false,
  ...overrides,
});

/** A source without its own formats: only the CSV and Markdown every source gets. */
function plainArchive(posts: Post[]): { archive: SourceArchive; plan: CleanupPlan } {
  const archive: SourceArchive = { sourceId: "other", account: { id: "1", handle: "erase_test" }, posts, likes: [], deleted: [], warnings: [] };
  const decisions = new Map<string, Mark>(posts.map((p, i) => [p.id, i === 0 ? "delete" : "keep"]));
  const plan: CleanupPlan = {
    mode: "ai", decisions, deleteIds: [posts[0]!.id], keepIds: posts.slice(1).map((p) => p.id), total: posts.length,
    removedByKind: { post: 1, reply: 0, repost: 0, total: 1 }, keptByKind: { post: posts.length - 1, reply: 0, repost: 0, total: posts.length - 1 },
    topics: [], csvPrimary: new Int32Array(posts.length).fill(-1), csvLabels: [],
  };
  return { archive, plan };
}

describe("buildExports on the synthetic archive", () => {
  it("writes the source's own formats: the kept posts as a filtered archive, the removed ones as a backup", () => {
    const files = buildExports(analysis.archive, plan, "erase_test");
    const archive = files.find((f) => f.id === "filtered-archive")!;
    const x = analysis.archive as XArchive;
    expect(utf8Decode(archive.bytes)).toBe(exportFilteredArchive(x, plan.keepIds));
    expect(archive.count).toBe(plan.keepIds.length);
    expect(archive.filename).toBe("posts-that-stay.js");

    const backup = files.find((f) => f.id === "backup")!;
    expect(Array.from(backup.bytes.slice(0, 2))).toEqual([0x50, 0x4b]); // a zip
    expect(Math.abs(backup.bytes.length - exportBackup(x, { ids: plan.deleteIds }).length)).toBeLessThan(8);
    expect(backup.count).toBe(plan.deleteIds.length);
  });

  it("the CSV has one row per post with its decision and a post link", () => {
    const csv = utf8Decode(buildExports(analysis.archive, plan, "erase_test").find((f) => f.id === "csv")!.bytes);
    expect(csv.startsWith("\uFEFFid,created_at,kind,primary_category,label,text,url,delete")).toBe(true);
    expect(csv.trimEnd().split("\r\n")).toHaveLength(analysis.archive.posts.length + 1);
    expect(csv.split(",true\r\n").length - 1).toBe(plan.deleteIds.length);
    expect(csv).toContain("https://x.com/erase_test/status/");
  });
});

describe("text that must survive and stay safe", () => {
  const arabic = "مرحبا بالعالم، هذا اختبار";
  const arabizi = "ana ba7ebak ya sa7bi, 3amel eh?";
  const mixed = "Today في القاهرة we shipped 🚀 يا جماعة";

  it("keeps Arabic, Arabizi and mixed text in the CSV and the Markdown", () => {
    const { archive, plan: p } = plainArchive([post("1", "removed"), post("2", arabic), post("3", arabizi), post("4", mixed)]);
    const files = buildExports(archive, p, "erase_test");
    expect(files.map((f) => f.id)).toEqual(["csv", "markdown"]);
    const csv = utf8Decode(files[0]!.bytes);
    const md = utf8Decode(files[1]!.bytes);
    for (const text of [arabic, arabizi, mixed]) {
      expect(csv).toContain(text.includes(",") ? `"${text}"` : text);
      expect(md).toContain(text);
    }
    expect(md).not.toContain("removed");
    expect(Array.from(files[0]!.bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]); // BOM so Excel shows Arabic
  });

  it("guards the CSV against spreadsheet formulas, including replies that start with @", () => {
    const { archive, plan: p } = plainArchive([
      post("1", "x"),
      post("2", '=HYPERLINK("http://evil","click")'),
      post("3", "@friend شكرا", { kind: "reply" }),
      post("4", "+1 ana ma3ak"),
      post("5", "-cmd|' /C calc'!A0"),
      post("6", "  =SUM(A1)"),
    ]);
    const csv = utf8Decode(buildExports(archive, p, "erase_test").find((f) => f.id === "csv")!.bytes);
    expect(csv).toContain(`,"'=HYPERLINK(`);
    expect(csv).toContain(",'@friend شكرا,");
    expect(csv).toContain(",'+1 ana ma3ak,");
    expect(csv).toContain(",'-cmd|");
    expect(csv).toContain(",'  =SUM(A1),");
    expect(csv).not.toMatch(/,"?=HYPERLINK|,@friend|,\+1 |,-cmd/);
  });

  it("escapes Markdown so post text shows as written", () => {
    const { archive, plan: p } = plainArchive([post("1", "x"), post("2", "# not a heading [link](http://evil) <b>"), post("3", "مرحبا *نجمة*")]);
    const md = utf8Decode(buildExports(archive, p, "erase_test").find((f) => f.id === "markdown")!.bytes);
    expect(md).toContain("\\# not a heading \\[link\\](http://evil) \\<b\\>");
    expect(md).toContain("مرحبا \\*نجمة\\*");
    expect(md).not.toMatch(/(?<!\\)\]\(http/);
  });
});
