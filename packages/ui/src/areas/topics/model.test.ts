import { filterPosts, newProject, type ProjectState } from "@erase/core";
import { describe, expect, it } from "vitest";
import { buildModel, decisionsFor, hideTopic, mergeTopics, renameProblem, renameTopic, setPostMark, setTopicMark, topicMark } from "./model.ts";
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
