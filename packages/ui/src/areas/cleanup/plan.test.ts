import { applyMerges, decide, decideClusters, nullRecord, type Analysis, type Mark, type Post } from "@erase/core";
import { clusterMerges } from "../topics/model.ts";
import { beforeAll, describe, expect, it } from "vitest";
import { buildPlan, previewPosts, usesAi } from "./plan.ts";
import { freshProject, syntheticAnalysis, withAiLabels } from "./test-data.ts";

let analysis: Analysis;
beforeAll(async () => {
  analysis = await syntheticAnalysis();
});

describe("buildPlan", () => {
  it("keeps everything when nothing is marked", () => {
    const plan = buildPlan(analysis, freshProject(analysis));
    expect(plan.deleteIds).toEqual([]);
    expect(plan.keepIds).toHaveLength(analysis.archive.posts.length);
    expect(plan.mode).toBe("clusters");
  });

  it("cluster mode: counts equal the core's decisions, split by kind and by topic", () => {
    const project = freshProject(analysis);
    const biggest = [...analysis.categorization.sizes.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    project.category_marks = Object.assign(nullRecord<Mark>(), { [String(biggest)]: "delete" as const });
    const root = clusterMerges(analysis.categorization, project);
    const firstKept = analysis.archive.posts.find((_, i) => {
      const c = analysis.categorization.primary[i]!;
      return c !== biggest && (root[String(c)] ?? c) !== biggest;
    })!;
    project.post_marks = Object.assign(nullRecord<Mark>(), { [firstKept.id]: "delete" as const });

    const plan = buildPlan(analysis, project);

    const ids = analysis.archive.posts.map((p) => p.id);
    // Groups with the same built-in topic count as one topic, here as on the Topics screen.
    const merged = applyMerges(analysis.categorization.primary, clusterMerges(analysis.categorization, project));
    const byPost = new Map(analysis.archive.posts.map((p, i) => [p.id, [merged[i]!]]));
    const expected = [...decideClusters(ids, byPost, project)].filter(([, m]) => m === "delete").map(([id]) => id);
    expect(plan.deleteIds).toEqual(expected);
    expect(plan.deleteIds.length).toBeGreaterThan(1);
    expect(plan.deleteIds).toContain(firstKept.id);
    expect(plan.deleteIds.length + plan.keepIds.length).toBe(plan.total);
    expect(plan.removedByKind.total).toBe(plan.deleteIds.length);
    expect(plan.removedByKind.post + plan.removedByKind.reply + plan.removedByKind.repost).toBe(plan.removedByKind.total);
    expect(plan.keptByKind.total).toBe(plan.keepIds.length);
    expect(plan.topics.reduce((n, t) => n + t.total, 0)).toBe(plan.total);
    expect(plan.topics.reduce((n, t) => n + t.removed, 0)).toBe(plan.deleteIds.length);
    // The topics with the most removed posts come first.
    expect(plan.topics[0]!.removed).toBeGreaterThanOrEqual(plan.topics[1]?.removed ?? 0);
  });

  it("AI mode: category marks and own marks decide, and the CSV topic ids line up with names", () => {
    const project = withAiLabels(freshProject(analysis), analysis);
    project.llm_category_marks = Object.assign(nullRecord<Mark>(), { Football: "delete" as const });
    const keepOne = analysis.archive.posts[0]!;
    project.post_marks = Object.assign(nullRecord<Mark>(), { [keepOne.id]: "keep" as const });
    expect(usesAi(project)).toBe(true);

    const plan = buildPlan(analysis, project);

    const ids = analysis.archive.posts.map((p) => p.id);
    const expected = [...decide(ids, project)].filter(([, m]) => m === "delete").map(([id]) => id);
    expect(plan.mode).toBe("ai");
    expect(plan.deleteIds).toEqual(expected);
    expect(plan.deleteIds).not.toContain(keepOne.id);
    const football = plan.topics.find((t) => t.name === "Football")!;
    expect(football.removed).toBe(football.total - 1);
    expect(plan.topics.find((t) => t.name === "Work")!.removed).toBe(0);
    expect(plan.csvLabels[plan.csvPrimary[1]!]).toBe("Work");
  });
});

describe("previewPosts", () => {
  const mk = (i: number, kind: Post["kind"], text = `post ${i}`): Post => ({
    id: String(1000 + i),
    created_at: `2024-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`,
    kind,
    text,
    clean_text: text,
    x_lang: "en",
    lang_class: "latin",
    reply_to_id: null,
    reply_to_handle: null,
    repost_of_handle: null,
    likes: 0,
    reposts: 0,
    urls: [],
    mentions: [],
    hashtags: [],
    has_media: false,
  });
  const posts = [mk(0, "post"), mk(1, "reply"), mk(2, "post"), mk(3, "repost"), mk(4, "reply"), mk(5, "post")];
  const decisions = new Map<string, Mark>(posts.map((p) => [p.id, p.id === "1005" ? "delete" : "keep"]));

  it("shows the newest posts that stay, newest first", () => {
    expect(previewPosts(posts, { decisions }, { hideReplies: false }).map((p) => p.id)).toEqual(["1004", "1003", "1002", "1001", "1000"]);
  });
  it("the recruiter view hides replies", () => {
    expect(previewPosts(posts, { decisions }, { hideReplies: true }).map((p) => p.id)).toEqual(["1003", "1002", "1000"]);
  });
  it("stops at the limit", () => {
    expect(previewPosts(posts, { decisions }, { hideReplies: false, limit: 2 })).toHaveLength(2);
  });
});
