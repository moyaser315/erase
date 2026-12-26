import { describe, expect, it } from "vitest";
import { newProject, nullRecord, type PostLabel } from "@erase/core";
import { syntheticPost } from "../../test/factories.ts";
import { buildQueue } from "./queue.ts";

const taxonomy = {
  categories: [
    { name: "Tech", description: "", group_ids: [], builtin: false },
    { name: "Football", description: "", group_ids: [], builtin: false },
  ],
  groups: [],
  provider: "x",
  model: "m",
};

function label(over: Partial<PostLabel> = {}): PostLabel {
  return { categories: ["Tech"], has_topic: true, relevance: "keep", confidence: "high", source: "llm", error: null, ...over };
}

function project(labels: Record<string, PostLabel>, marks: Record<string, "keep" | "delete"> = {}) {
  const p = newProject({ k: 5 });
  p.taxonomy = taxonomy;
  p.labels = Object.assign(nullRecord<PostLabel>(), labels);
  p.llm_category_marks = Object.assign(nullRecord<"keep" | "delete">(), marks);
  return p;
}

describe("buildQueue", () => {
  it("is empty before topics exist", () => {
    const p = newProject({ k: 5 });
    expect(buildQueue([syntheticPost()], p)).toEqual([]);
  });

  it("orders by reason, then by how much people reacted", () => {
    const posts = [
      syntheticPost({ id: "1", likes: 1 }),
      syntheticPost({ id: "2", likes: 50 }),
      syntheticPost({ id: "3", likes: 5 }),
      syntheticPost({ id: "4", likes: 9 }),
      syntheticPost({ id: "5", likes: 2 }),
      syntheticPost({ id: "6", likes: 0 }),
    ];
    const p = project(
      {
        "1": label({ relevance: "borderline" }),
        "2": label({ confidence: "low" }),
        "3": label({ categories: ["Tech", "Football"] }),
        "4": label({ source: "unclassified", categories: [], confidence: null, relevance: null }),
        "5": label({ relevance: "borderline" }),
        "6": label(),
      },
      { Tech: "keep", Football: "delete" },
    );
    const q = buildQueue(posts, p);
    expect(q.map((i) => [i.id, i.reason])).toEqual([
      ["3", "disagree"],
      ["5", "borderline"],
      ["1", "borderline"],
      ["2", "low"],
      ["4", "unclassified"],
    ]);
    expect(q[0]!.conflict).toEqual({ deleteTopic: "Football", keepTopic: "Tech" });
  });

  it("does not flag two topics that agree", () => {
    const p = project({ "1": label({ categories: ["Tech", "Football"] }) }, { Tech: "delete", Football: "delete" });
    expect(buildQueue([syntheticPost({ id: "1" })], p)).toEqual([]);
  });

  it("includes posts that were already decided, so progress can count them", () => {
    const p = project({ "1": label({ relevance: "borderline" }) });
    p.post_marks = Object.assign(nullRecord<"keep" | "delete">(), { "1": "keep" as const });
    expect(buildQueue([syntheticPost({ id: "1" })], p)).toHaveLength(1);
  });
});
