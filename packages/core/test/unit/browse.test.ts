import { describe, expect, it } from "vitest";
import { UNLABELED, aiLens, casefold, categoryProfiles, clusterLens, filterPosts, foldForSearch, topicIds } from "../../src/browse.ts";
import { newProject } from "../../src/project.ts";
import { POSTS, post, state } from "../helpers-app.ts";

const ids = (ps: readonly { id: string }[]) => ps.map((p) => p.id);

describe("ai lens", () => {
  it("puts each post in its best category and unlabeled posts apart", () => {
    const s = state();
    delete s.labels["5"];
    const lens = aiLens(POSTS, s);
    expect(lens.source).toBe("ai");
    expect([lens.primary["1"], lens.primary["4"], lens.primary["7"]]).toEqual([0, 1, 2]);
    expect(lens.primary["5"]).toBe(UNLABELED);
    expect(lens.names[UNLABELED]).toBe("Unlabeled");
    expect(new Set(lens.builtin)).toEqual(new Set([2, UNLABELED]));
    const topics = topicIds(lens);
    expect([topics["7"], topics["5"], topics["1"]]).toEqual([-1, -1, 0]);
  });

  it("has no Unlabeled category when every post has a label", () => {
    const lens = aiLens(POSTS, state());
    expect(lens.builtin).toEqual([2]);
    expect(lens.names[UNLABELED]).toBeUndefined();
  });

  it("needs a taxonomy", () => {
    expect(() => aiLens(POSTS, newProject({ k: 5 }))).toThrow(expect.objectContaining({ code: "taxonomy_missing" }));
  });

  it("is a lens of clusters with -1 built in", () => {
    const lens = clusterLens({ "1": 0, "2": -1 }, { "0": "Group 0", "-1": "No text" });
    expect(lens.source).toBe("clusters");
    expect(topicIds(lens)).toEqual({ "1": 0, "2": -1 });
  });
});

describe("search", () => {
  const lens = aiLens(POSTS, state());
  const find = (query: string) => ids(filterPosts(POSTS, lens, {}, { query, sort: "oldest" }));

  it("folds Arabic letters and matches Arabizi, English and mixed words", () => {
    expect(find("الاهلي")).toEqual(["1"]); // أ folded to ا
    expect(find("#الأهلي")).toEqual(["1"]);
    expect(find("3ARABI")).toEqual(["2"]);
    expect(find("exams لازم")).toEqual(["3"]);
    expect(find("rust")).toEqual(["4", "5"]);
    expect(find("& it works")).toEqual(["4"]); // entities decoded before matching
    expect(find("@techwriter")).toEqual(["6"]);
  });

  it("needs every word, ignores extra spaces and matches nothing for unknown words", () => {
    expect(find("  rust   clicked ")).toEqual(["5"]);
    expect(find("rust كورة")).toEqual([]);
    expect(find("")).toHaveLength(POSTS.length);
    expect(find("   ")).toHaveLength(POSTS.length);
  });

  it("folds case like Python casefold", () => {
    expect(casefold("Straße ſ ς Σ")).toBe("strasse s σ σ");
    expect(foldForSearch("&lt;#ٱلأهلي&gt;")).toBe("<الاهلي>");
    expect(find("STRASSE")).toEqual([]);
  });
});

describe("filters", () => {
  const s = state();
  const lens = aiLens(POSTS, s);

  it("filters by category and sorts", () => {
    expect(ids(filterPosts(POSTS, lens, s.labels, { category: 1, sort: "most liked" }))).toEqual(["6", "4", "5"]);
    expect(ids(filterPosts(POSTS, lens, s.labels, { category: 1 }))).toEqual(["6", "5", "4"]);
    expect(ids(filterPosts(POSTS, lens, s.labels, { category: 0, sort: "oldest" }))).toEqual(["1", "2", "3"]);
  });

  it("filters by kind and relevance", () => {
    expect(ids(filterPosts(POSTS, lens, s.labels, { category: 1, kinds: ["post"] }))).toEqual(["5", "4"]);
    expect(ids(filterPosts(POSTS, lens, s.labels, { relevance: ["borderline"] }))).toEqual(["3"]);
    expect(ids(filterPosts(POSTS, lens, {}, { relevance: ["keep"] }))).toEqual([]); // no labels, no relevance
  });

  it("breaks ties by id and keeps the input untouched", () => {
    const same = [post("10", "2024-01-01T00:00:00Z", "a", "latin", "post", 2), post("9", "2024-01-01T00:00:00Z", "b", "latin", "post", 2)];
    const l = clusterLens({ "10": 0, "9": 0 }, { "0": "x" });
    expect(ids(filterPosts(same, l, {}, { sort: "oldest" }))).toEqual(["9", "10"]);
    expect(ids(filterPosts(same, l, {}, { sort: "newest" }))).toEqual(["10", "9"]);
    expect(ids(same)).toEqual(["10", "9"]);
  });
});

describe("profiles", () => {
  it("counts years, likes, relevance and languages, and puts built-ins last", () => {
    const s = state();
    const prof = categoryProfiles(POSTS, aiLens(POSTS, s), s.labels);
    expect(prof.map((p) => p.name)).toEqual(["Football", "Programming", "No topic"]);
    const football = prof[0]!;
    expect(football).toMatchObject({ count: 3, per_year: { "2019": 3 }, peak_year: 2019, likes: 44, first: "2019-01-05", last: "2019-03-01" });
    expect(football.relevance).toEqual({ keep: 0, borderline: 1, off_topic: 2 });
    expect(football.languages).toEqual({ arabic: 2, arabizi: 1, latin: 0, none: 0 });
    expect(football.share).toBe(0.428571);
    expect(prof[2]!.builtin).toBe(true);
    expect(prof[1]!.peak_year).toBe(2024);
  });

  it("names a category the lens does not know Unlabeled", () => {
    const lens = clusterLens({ "1": 5 }, {});
    expect(categoryProfiles([POSTS[0]!], lens, {})[0]!.name).toBe("Unlabeled");
  });
});
