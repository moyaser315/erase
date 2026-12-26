import { describe, expect, it } from "vitest";
import { clusterLensFor, deriveStory, hasAiTopics, storyLens } from "./derive.ts";
import { buildTiles, summaryTiles } from "./tiles.ts";
import { erasChart, heatmapChart, languagesChart, perYearChart, quarterTime, topicBars } from "./options.ts";
import { LIGHT_THEME } from "./options.ts";
import { buildLens } from "../topics/model.ts";
import { FAKE_TOPICS, fakeAnalysis, fakePosts, fakeProject } from "./test-data.ts";

const posts = fakePosts();

describe("story lens", () => {
  it("uses clusters before AI labels exist", () => {
    const project = fakeProject(posts, { labeled: false });
    expect(hasAiTopics(project)).toBe(false);
    const lens = storyLens(fakeAnalysis(posts), project);
    expect(lens.source).toBe("clusters");
    expect(lens.names[0]).toBe("react · api");
    expect(lens.names[-1]).toBe("No text");
  });

  it("names cluster topics exactly like the Topics screen, renames and merges included", () => {
    const project = fakeProject(posts, { labeled: false });
    project.merges = { "1": 0 };
    project.renames = { "2": "My name" };
    const analysis = fakeAnalysis(posts);
    const story = storyLens(analysis, project);
    const topics = buildLens(posts, project, analysis)!;
    for (const id of Object.keys(story.names)) {
      if (id === "-1") continue;
      expect(story.names[id]).toBe(topics.names[id]);
    }
    expect(Object.values(story.names)).toContain("My name");
    expect(Object.values(story.names).some((n) => n.startsWith("#"))).toBe(false);
  });

  it("uses the AI topics once posts are labeled, and applies renames and merges to clusters", () => {
    const lens = storyLens(fakeAnalysis(posts), fakeProject(posts));
    expect(lens.source).toBe("ai");
    expect(Object.values(lens.names)).toContain("مصر والحياة");
    const project = fakeProject(posts, { labeled: false });
    project.merges = { "1": 0 };
    project.renames = { "0": "Mixed bag" };
    const clusters = clusterLensFor(fakeAnalysis(posts), project);
    expect(clusters.names[0]).toBe("Mixed bag");
    expect(Object.values(clusters.primary)).not.toContain(1);
  });
});

describe("deriveStory", () => {
  const project = fakeProject(posts, { focus: true });
  const data = deriveStory(posts, storyLens(fakeAnalysis(posts), project), project, 2);

  it("counts every post once in the topic list, built-ins last, with distinct colors", () => {
    expect(data.topics.reduce((n, t) => n + t.count, 0)).toBe(posts.length);
    expect(data.topics[data.topics.length - 1]!.builtin).toBe(true);
    const real = data.topics.filter((t) => !t.builtin);
    expect(new Set(real.map((t) => t.color)).size).toBe(real.length);
    expect(real.map((t) => t.name).sort()).toEqual([...FAKE_TOPICS].sort());
  });

  it("stacks posts per year to the same total", () => {
    const total = data.perYear.flatMap((r) => r.counts).reduce((a, b) => a + b, 0);
    expect(total).toBe(posts.length);
    expect(data.years[0]).toBe(2019);
  });

  it("has a 7 x 24 heatmap in the local time zone", () => {
    expect(data.heat).toHaveLength(7);
    expect(data.heat.flat().reduce((a, b) => a + b, 0)).toBe(posts.length);
    const shifted = deriveStory(posts, data.lens, project, 5);
    expect(shifted.heat).not.toEqual(data.heat);
  });

  it("counts fit with the focus only with AI labels that have one", () => {
    expect(data.focus).not.toBeNull();
    expect(Object.values(data.focus!).reduce((a, b) => a + b, 0)).toBe(posts.length);
    const noFocus = fakeProject(posts);
    expect(deriveStory(posts, storyLens(fakeAnalysis(posts), noFocus), noFocus, 0).focus).toBeNull();
    const clusters = deriveStory(posts, clusterLensFor(fakeAnalysis(posts), null), null, 0);
    expect(clusters.focus).toBeNull();
  });

  it("builds at most 12 chapters in time order, each with an own post of its era's topic", () => {
    expect(data.chapters.length).toBeGreaterThan(0);
    expect(data.chapters.length).toBeLessThanOrEqual(12);
    const starts = data.chapters.map((c) => c.era.start);
    expect(starts).toEqual([...starts].sort());
    for (const c of data.chapters) {
      if (c.post) {
        expect(c.post.kind).not.toBe("repost");
        expect(data.topicOf[c.post.id]).toBe(c.era.category);
      }
    }
  });

  it("carries Arabic, Arabizi and mixed posts into the chapters", () => {
    const langs = new Set(data.chapters.flatMap((c) => (c.post ? [c.post.lang_class] : [])));
    expect(langs.size).toBeGreaterThan(0);
    expect(data.categoryOf(posts[1]!)).toEqual(expect.objectContaining({ name: expect.any(String) }));
  });

  it("lists the most liked own posts, most liked first", () => {
    const likes = data.mostLiked.map((p) => p.likes);
    expect(likes).toEqual([...likes].sort((a, b) => b - a));
    expect(data.mostLiked.every((p) => p.kind !== "repost")).toBe(true);
  });
});

describe("tiles", () => {
  const project = fakeProject(posts, { focus: true });
  const data = deriveStory(posts, storyLens(fakeAnalysis(posts), project), project, 0);

  it("shows the headline tiles, with topic names as values", () => {
    const tiles = buildTiles(data);
    const ids = tiles.map((t) => t.id);
    for (const id of ["years", "posts", "busiest", "top", "night", "arabic", "streak", "fit"]) expect(ids).toContain(id);
    expect(tiles.find((t) => t.id === "posts")!.value).toBe(String(posts.length));
    expect(tiles.find((t) => t.id === "arabic")!.value).toMatch(/%.*→.*%/);
  });

  it("leaves out the focus tile without AI labels and still has summary-only tiles", () => {
    const clusters = deriveStory(posts, clusterLensFor(fakeAnalysis(posts), null), null, 0);
    expect(buildTiles(clusters).map((t) => t.id)).not.toContain("fit");
    const tiles = summaryTiles({
      sourceId: "x", accountId: "1", handle: "tester", displayName: null, createdAt: null, postCount: 10, originalCount: 6, replyCount: 3, repostCount: 1,
      likeCount: 0, firstYear: 2020, lastYear: 2022, years: [2020, 2021, 2022], postsPerYear: { "2020": 2, "2021": 7, "2022": 1 }, fingerprint: "f",
    });
    expect(tiles.map((t) => t.id)).toEqual(["years", "posts", "busiest"]);
    expect(tiles[2]!.value).toBe("2021");
  });
});

describe("chart options", () => {
  const project = fakeProject(posts, { focus: true });
  const data = deriveStory(posts, storyLens(fakeAnalysis(posts), project), project, 0);

  it("gives every chart a one-sentence summary", () => {
    const specs = [topicBars(data, LIGHT_THEME), perYearChart(data, LIGHT_THEME), heatmapChart(data, LIGHT_THEME), languagesChart(data, LIGHT_THEME), erasChart(data, LIGHT_THEME)];
    for (const spec of specs) {
      expect(spec).not.toBeNull();
      expect(spec!.summary).toMatch(/\w/);
      expect(spec!.summary.split(". ").length).toBeLessThanOrEqual(3);
    }
  });

  it("puts one lane per topic on the timeline and the eras on quarter boundaries", () => {
    const spec = erasChart(data, LIGHT_THEME)!;
    const option = spec.option as { yAxis: { data: string[] }; series: Array<{ data: Array<{ value: number[] }> }> };
    expect(option.yAxis.data.length).toBe(new Set(data.eras.map((e) => e.category)).size);
    expect(option.series[0]!.data).toHaveLength(data.eras.length);
    expect(quarterTime("2021Q1")).toBe(Date.UTC(2021, 0, 1));
    expect(quarterTime("2021Q4", true)).toBe(Date.UTC(2022, 0, 1));
  });

  it("shows language shares as percentages that add to 100", () => {
    const option = languagesChart(data, LIGHT_THEME)!.option as { series: Array<{ data: number[] }> };
    const sums = option.series[0]!.data.map((_, i) => option.series.reduce((n, s) => n + s.data[i]!, 0));
    for (const s of sums) expect(Math.abs(s - 100)).toBeLessThan(0.5);
  });

  it("has no chart for a single empty lens", () => {
    const empty = deriveStory([], clusterLensFor({ archive: { posts: [] }, categorization: { primary: new Int32Array(), labels: [] } } as never, null), null, 0);
    expect(topicBars(empty, LIGHT_THEME)).toBeNull();
    expect(erasChart(empty, LIGHT_THEME)).toBeNull();
    expect(perYearChart(empty, LIGHT_THEME)).toBeNull();
  });
});
