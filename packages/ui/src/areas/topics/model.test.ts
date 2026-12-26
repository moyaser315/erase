import { TOPICS, filterPosts, newProject, type Analysis, type ProjectState } from "@erase/core";
import { describe, expect, it } from "vitest";
import { syntheticPost } from "../../test/factories.ts";
import { buildModel, clusterMerges, clusterTopicLens, decisionsFor, hideTopic, mergeTopics, renameProblem, renameTopic, setPostMark, setTopicMark, topicMark } from "./model.ts";
import { CLUSTERS, ID, POSTS, aiProject, clusterProject } from "./test-data.tsx";

const ai = (p: ProjectState = aiProject()) => ({ project: p, model: buildModel(POSTS, p, null)! });

describe("topic model", () => {
  it("uses AI topics when labels exist, with built-in topics last", () => {
    const { model } = ai();
    expect(model.source).toBe("ai");
    expect(model.profiles.map((p) => p.name)).toEqual(["Football", "Programming", "No topic"]);
    expect(model.colors.get("0")).not.toBe(model.colors.get("1"));
  });

  it("falls back to clusters named by their top words, or the user's name", () => {
    const p = clusterProject();
    p.renames["1"] = "Rust talk";
    const model = buildModel(POSTS, p, CLUSTERS)!;
    expect(model.source).toBe("clusters");
    expect(model.profiles.map((x) => x.name)).toEqual(["Rust talk", "الأهلي · match · exams", "No topic"]);
    expect(buildModel(POSTS, p, null)).toBeNull();
  });

  it("merges clusters by core's rule and moves the merged posts", () => {
    const p = clusterProject();
    mergeTopics(buildModel(POSTS, p, CLUSTERS)!, p, 1, 0);
    const model = buildModel(POSTS, p, CLUSTERS)!;
    expect(model.profiles.filter((x) => !x.builtin)).toHaveLength(1);
    expect(model.profiles[0]!.count).toBe(6);
  });
});

describe("marks resolution", () => {
  it("post mark beats topic mark beats relevance mark, else keep (AI)", () => {
    const p = aiProject();
    p.relevance_marks.off_topic = "delete";
    let model = buildModel(POSTS, p, null)!;
    // Relevance mark alone: the two off-topic football posts go.
    expect(model.selected).toBe(2);
    setTopicMark(model, p, 1, "delete");
    model = buildModel(POSTS, p, null)!;
    expect(model.decisions.get(ID(4))).toBe("delete");
    expect(model.selected).toBe(5);
    setTopicMark(model, p, 0, "keep");
    setPostMark(p, ID(4), "keep");
    model = buildModel(POSTS, p, null)!;
    expect(model.decisions.get(ID(1))).toBe("keep"); // topic keep beats relevance delete
    expect(model.decisions.get(ID(4))).toBe("keep"); // own mark beats topic delete
    expect(model.decisions.get(ID(5))).toBe("delete");
    setPostMark(p, ID(4), null);
    expect(buildModel(POSTS, p, null)!.decisions.get(ID(4))).toBe("delete");
  });

  it("works the same for cluster topics, including No topic", () => {
    const p = clusterProject();
    const model = buildModel(POSTS, p, CLUSTERS)!;
    setTopicMark(model, p, 1, "delete");
    setTopicMark(model, p, -1, "delete");
    setPostMark(p, ID(5), "keep");
    const d = decisionsFor(POSTS, model.lens, "clusters", p);
    expect([...d].filter(([, m]) => m === "delete").map(([id]) => id)).toEqual([ID(4), ID(6), ID(7)]);
    expect(topicMark(model, p, 1)).toBe("delete");
    expect(topicMark(model, p, 0)).toBeNull();
  });

  it("can't mark posts without an AI label", () => {
    const p = aiProject();
    delete p.labels[ID(7)];
    const model = buildModel(POSTS, p, null)!;
    expect(model.profiles.at(-1)!.name).toBe("Unlabeled");
    setTopicMark(model, p, -2, "delete");
    expect(model.source === "ai" && Object.keys(p.llm_category_marks)).toEqual([]);
  });
});

describe("edits keep the previous project untouched", () => {
  it("rename, merge and hide change a copy, so undo can restore the old objects", () => {
    const before = aiProject();
    const labelsBefore = JSON.stringify(before.labels);
    const model = buildModel(POSTS, before, null)!;
    const draft = { ...before, labels: before.labels, taxonomy: before.taxonomy } as ProjectState;
    renameTopic(model, draft, 0, "  Soccer  ");
    expect(draft.taxonomy!.categories[0]!.name).toBe("Soccer");
    expect(draft.labels[ID(1)]!.categories).toEqual(["Soccer"]);
    expect(before.taxonomy!.categories[0]!.name).toBe("Football");
    expect(JSON.stringify(before.labels)).toBe(labelsBefore);
    const other = { ...before } as ProjectState;
    mergeTopics(model, other, 0, 1);
    expect(other.taxonomy!.categories.map((c) => c.name)).toEqual(["Programming", "No topic"]);
    expect(before.taxonomy!.categories).toHaveLength(3);
    expect(before.labels[ID(1)]!.categories).toEqual(["Football"]);
    const third = { ...before } as ProjectState;
    hideTopic(model, third, 1);
    expect(third.labels[ID(4)]).toBeUndefined();
    expect(before.labels[ID(4)]).toBeDefined();
  });
});

describe("rename rule", () => {
  const { model } = ai();
  it("explains empty, taken and bad names", () => {
    expect(renameProblem(model, 0, "   ")).toBe("empty");
    expect(renameProblem(model, 0, "programming")).toBe("taken");
    expect(renameProblem(model, 0, "Football")).toBeNull();
    for (const bad of ["a [b]", "a (b)", "x*y", "a_b", "#tag", "a|b", "x".repeat(61)]) expect(renameProblem(model, 0, bad)).toBe("bad");
  });
  it("accepts Arabic, Arabizi and mixed names", () => {
    for (const ok of ["الأهلي والكورة", "7aga gdeeda", "Rust و الأمان"]) expect(renameProblem(model, 0, ok)).toBeNull();
  });
});

describe("search folds Arabic letters, case and hashtags", () => {
  const { model, project } = ai();
  const find = (query: string) => filterPosts(model.posts, model.lens, project.labels, { query }).map((p) => p.id);
  it("الاهلي finds الأهلي and #الأهلي", () => {
    expect(find("الاهلي")).toEqual([ID(1)]);
    expect(find("#الأهلي")).toEqual([ID(1)]);
  });
  it("3ARABI finds the Arabizi post", () => expect(find("3ARABI")).toEqual([ID(2)]));
  it("mixed 'exams لازم' needs both words", () => {
    expect(find("exams لازم")).toEqual([ID(3)]);
    expect(find("exams rust")).toEqual([]);
  });
});

it("project defaults are untouched by a new project", () => {
  expect(newProject({ k: 5 }).post_marks).toEqual({});
});

describe("built-in topic names for groups", () => {
  // Five groups: 0 and 3 lean to Football, 1 to Programming, 2 to Daily life (everyday), 4 has no topic.
  const FOOTBALL = TOPICS.findIndex((t) => t.id === "football");
  const PROGRAMMING = TOPICS.findIndex((t) => t.id === "programming");
  const DAILY = TOPICS.findIndex((t) => t.id === "daily-life");
  const texts = ["الاهلي كسب الماتش", "fixed the bug in my code", "صباح الخير يا جماعة", "el ahly kesb el match", "random words here"];
  const posts = texts.map((text, i) => syntheticPost({ id: String(9000 + i), text, clean_text: text }));
  const analysis = {
    archive: { posts, likes: [], account: null, deleted: [] },
    categorization: {
      count: 5,
      primary: Int32Array.from([0, 1, 2, 3, 4]),
      labels: [["الاهلي", "الماتش"], ["bug", "code"], ["صباح", "الخير"], ["ahly", "match"], ["random", "words"]],
      topics: [FOOTBALL, PROGRAMMING, DAILY, FOOTBALL, -1],
    },
  } as unknown as Analysis;
  const project = (): Pick<ProjectState, "merges" | "renames"> & { rejected: number[] } => ({ merges: {}, renames: {}, rejected: [] });

  it("names groups by their topic, merges groups with the same topic and keeps the words as the description", () => {
    const lens = clusterTopicLens(analysis, project());
    expect(lens.primary).toEqual({ "9000": 0, "9001": 1, "9002": 2, "9003": 0, "9004": 4 });
    expect(lens.names[0]).toBe("Football");
    expect(lens.names[1]).toBe("Programming and software");
    expect(lens.names[4]).toBe("random · words");
    expect(lens.descriptions[0]).toBe("Common words: الاهلي, الماتش");
    expect(lens.background).toEqual([2]);
  });

  it("keeps same-topic groups together after a rename, and a renamed everyday topic is no longer background", () => {
    const p = project();
    p.renames = { "0": "الكورة", "2": "Morning posts" };
    const lens = clusterTopicLens(analysis, p);
    expect(lens.primary["9003"]).toBe(0);
    expect(lens.names[0]).toBe("الكورة");
    expect(lens.background).toEqual([]);
  });

  it("follows the user's merges: a group merged by hand takes its topic's other groups along", () => {
    const p = project();
    p.merges = { "0": 1 };
    expect(clusterMerges(analysis.categorization, p)).toEqual({ "0": 1, "3": 1 });
    p.rejected = [0];
    p.merges = {};
    expect(clusterMerges(analysis.categorization, p)).toEqual({});
  });

  it("never makes a loop", () => {
    const p = project();
    p.merges = { "0": 2 };
    const merges = clusterMerges({ ...analysis.categorization, topics: [FOOTBALL, PROGRAMMING, FOOTBALL, PROGRAMMING, -1] }, p);
    const seen = (start: number): boolean => {
      const visited = new Set<number>();
      let c = start;
      while (Object.hasOwn(merges, String(c))) {
        if (visited.has(c)) return true;
        visited.add(c);
        c = merges[String(c)]!;
      }
      return false;
    };
    for (let id = 0; id < 5; id++) expect(seen(id)).toBe(false);
  });
});
