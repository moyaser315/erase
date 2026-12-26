import { describe, expect, it } from "vitest";
import { newProject } from "../../src/project.ts";
import type { PostLabel, ProjectState } from "../../src/project.ts";
import {
  applyLabels,
  borderline,
  categorySummaries,
  decide,
  decideClusters,
  dropCategory,
  hasCategoryEdits,
  mergeCategories,
  mergeClusters,
  renameCategory,
  resetCategories,
  reviewQueue,
  selectedForDeletion,
  setTaxonomy,
  unclassified,
} from "../../src/review.ts";
import type { ScoreList } from "../../src/types.ts";

/** The Python test_llm_services state: five categories, six posts. */
function aiState(): ProjectState {
  const s = newProject({ k: 12 }, new Date(0));
  const cat = (name: string, description: string, builtin = false) => ({ name, description, group_ids: [] as number[], builtin });
  s.taxonomy = {
    categories: [
      cat("AI and coding", "LLMs, code, bugs and tools"),
      cat("Football", "Matches, clubs and players"),
      cat("Faith", "Prayers and religious reminders"),
      cat("Daily life and humor", "Food, family, jokes and everyday moments"),
      cat("No topic", "Reactions", true),
    ],
    groups: [],
    provider: "",
    model: "",
  };
  const llm = (categories: string[], relevance: PostLabel["relevance"], confidence: PostLabel["confidence"]): PostLabel => ({
    categories,
    has_topic: true,
    relevance,
    confidence,
    source: "llm",
    error: null,
  });
  s.labels["1"] = llm(["AI and coding"], null, "high");
  s.labels["2"] = llm(["Football", "Daily life and humor"], "off_topic", "low");
  s.labels["3"] = llm(["Daily life and humor"], "off_topic", "medium");
  s.labels["4"] = { categories: ["No topic"], has_topic: false, relevance: null, confidence: null, source: "rule", error: null };
  s.labels["5"] = { categories: [], has_topic: true, relevance: null, confidence: null, source: "unclassified", error: "llm_post_missing" };
  s.labels["6"] = llm(["Faith"], "off_topic", "high");
  return s;
}
const names = (s: ProjectState) => s.taxonomy!.categories.map((c) => c.name);

describe("decisions", () => {
  it("the post mark beats the category mark beats the relevance mark", () => {
    const s = aiState();
    Object.assign(s.llm_category_marks, { "Daily life and humor": "delete", "No topic": "delete", Faith: "keep" });
    s.relevance_marks.off_topic = "delete";
    s.post_marks["3"] = "keep";
    const ids = ["1", "2", "3", "4", "5", "6", "7"];
    const decided = decide(ids, s);
    expect(Object.fromEntries(decided)).toEqual({ "1": "keep", "2": "delete", "3": "keep", "4": "delete", "5": "keep", "6": "keep", "7": "keep" });
    expect(selectedForDeletion(ids, decided)).toEqual(["2", "4"]);
    expect(selectedForDeletion(["4", "2"], decided)).toEqual(["4", "2"]);
  });

  it("falls back to the relevance mark when the category has none", () => {
    const s = aiState();
    s.relevance_marks.off_topic = "delete";
    expect(selectedForDeletion(["1", "2", "6"], decide(["1", "2", "6"], s))).toEqual(["2", "6"]);
  });
});

describe("rename, merge and hide", () => {
  it("renames everywhere with an Arabic and mixed name", () => {
    const s = aiState();
    s.llm_category_marks["Football"] = "delete";
    renameCategory(s, "Football", "كورة / Football");
    expect(s.labels["2"]!.categories).toEqual(["كورة / Football", "Daily life and humor"]);
    expect({ ...s.llm_category_marks }).toEqual({ "كورة / Football": "delete" });
    expect(names(s)).toContain("كورة / Football");
  });

  it("refuses empty, taken (any case) and built-in names", () => {
    const s = aiState();
    for (const bad of ["", "faith", "No topic", "  FAITH "]) {
      expect(() => renameCategory(s, "AI and coding", bad)).toThrow(expect.objectContaining({ code: "category_name_invalid" }));
    }
    expect(() => renameCategory(s, "Faith", "Faith")).not.toThrow(); // the same name is a no-op
  });

  it("gives typed names the checks of model names", () => {
    const s = aiState();
    for (const bad of ["![x](https://e/p.gif)", "[click](https://phish)", "<b>كورة</b>", "x".repeat(61)]) {
      expect(() => renameCategory(s, "Faith", bad)).toThrow(expect.objectContaining({ code: "category_name_format" }));
    }
    expect(names(s)).toContain("Faith");
    renameCategory(s, "Faith", "صلاة\nand  prayer, mesh 3aref");
    expect(names(s)).toContain("صلاة and prayer, mesh 3aref");
  });

  it("leaves the built-in category and unknown names alone", () => {
    const s = aiState();
    renameCategory(s, "No topic", "Other");
    renameCategory(s, "Missing", "Other");
    expect(names(s)).toContain("No topic");
    expect(dropCategory(s, "No topic")).toEqual([]);
    mergeCategories(s, "No topic", "Faith");
    expect(names(s)).toContain("No topic");
  });

  it("merges, moves the mark and keeps No topic out of mixed labels", () => {
    const s = aiState();
    s.llm_category_marks["Daily life and humor"] = "delete";
    mergeCategories(s, "Daily life and humor", "Football");
    expect(s.labels["2"]!.categories).toEqual(["Football"]);
    expect(s.labels["3"]!.categories).toEqual(["Football"]);
    expect(names(s)).not.toContain("Daily life and humor");
    expect({ ...s.llm_category_marks }).toEqual({ Football: "delete" });
    s.llm_category_marks["Faith"] = "keep";
    mergeCategories(s, "Faith", "Football");
    expect(s.llm_category_marks["Football"]).toBe("delete"); // the target keeps its own mark
    mergeCategories(s, "AI and coding", "No topic");
    expect(s.labels["1"]).toMatchObject({ categories: ["No topic"], has_topic: false });
  });

  it("joins the discovery groups of merged categories", () => {
    const s = aiState();
    s.taxonomy!.categories[0]!.group_ids = [5, 1];
    s.taxonomy!.categories[1]!.group_ids = [3, 1];
    mergeCategories(s, "AI and coding", "Football");
    expect(s.taxonomy!.categories[0]!.group_ids).toEqual([1, 3, 5]);
  });

  it("hides a category: posts left without one lose their label", () => {
    const s = aiState();
    s.llm_category_marks["Faith"] = "delete";
    expect(dropCategory(s, "Faith")).toEqual(["6"]);
    expect(s.labels["6"]).toBeUndefined();
    expect(unclassified(["1", "5", "6"], s)).toEqual(["5", "6"]);
    expect(dropCategory(s, "Football")).toEqual([]); // post 2 keeps its second category
    expect(s.labels["2"]!.categories).toEqual(["Daily life and humor"]);
    expect(s.llm_category_marks["Faith"]).toBeUndefined();
  });

  it("needs a taxonomy", () => {
    const s = newProject({ k: 5 });
    expect(() => renameCategory(s, "a", "b")).toThrow(expect.objectContaining({ code: "taxonomy_missing" }));
    expect(() => mergeCategories(s, "a", "b")).toThrow(expect.objectContaining({ code: "taxonomy_missing" }));
    expect(() => dropCategory(s, "a")).toThrow(expect.objectContaining({ code: "taxonomy_missing" }));
  });

  it("replaces the taxonomy and forgets its labels and marks", () => {
    const s = aiState();
    s.llm_category_marks["Faith"] = "delete";
    const fresh = structuredClone(s.taxonomy!);
    setTaxonomy(s, fresh);
    expect(Object.keys(s.labels)).toEqual([]);
    expect(Object.keys(s.llm_category_marks)).toEqual([]);
    applyLabels(s, { "9": aiState().labels["1"]! });
    expect(Object.keys(s.labels)).toEqual(["9"]);
  });
});

describe("summaries and the review queue", () => {
  it("counts, shares, relevance and low confidence per category", () => {
    const s = aiState();
    const summaries = categorySummaries(s, 2);
    expect(summaries.map((x) => x.count)).toEqual([1, 1, 1, 1, 1]);
    expect(summaries.find((x) => x.name === "Football")!.low_confidence).toBe(1);
    expect(summaries.find((x) => x.name === "Faith")!.relevance.off_topic).toBe(1);
    const noTopic = summaries.find((x) => x.name === "No topic")!;
    expect(noTopic.builtin).toBe(true);
    expect(noTopic.share).toBeCloseTo(0.2);
    expect(noTopic.sample_ids).toEqual(["4"]);
  });

  it("ranks samples by confidence, then by id", () => {
    const s = aiState();
    for (const id of ["12", "11", "10"]) s.labels[id] = { ...s.labels["1"]!, confidence: id === "11" ? "low" : "high" };
    expect(categorySummaries(s, 4)[0]!.sample_ids).toEqual(["1", "10", "12", "11"]);
  });

  it("lists low-confidence and unclassified posts not yet marked", () => {
    const s = aiState();
    expect(reviewQueue(["1", "2", "3", "4", "5"], s)).toEqual(["2", "5"]);
    s.post_marks["2"] = "keep";
    expect(reviewQueue(["1", "2", "3", "4", "5"], s)).toEqual(["5"]);
  });
});

describe("cluster mode", () => {
  it("merge moves the mark and clears the source", () => {
    const s = newProject({ k: 12 });
    s.category_marks["3"] = "delete";
    s.renames["3"] = "x";
    s.rejected.push(3);
    mergeClusters(s, 3, 1);
    expect({ ...s.merges }).toEqual({ "3": 1 });
    expect({ ...s.category_marks }).toEqual({ "1": "delete" });
    expect(Object.keys(s.renames)).toEqual([]);
    expect(s.rejected).toEqual([]);
    mergeClusters(s, 1, 1);
    expect({ ...s.merges }).toEqual({ "3": 1 });
    expect(hasCategoryEdits(s)).toBe(true);
    resetCategories(s);
    expect(hasCategoryEdits(s)).toBe(false);
  });

  it("decides by post mark, then primary category (-1 for no text)", () => {
    const s = newProject({ k: 12 });
    Object.assign(s.category_marks, { "0": "delete", "1": "keep", "-1": "delete" });
    s.post_marks["13"] = "keep";
    const cats = new Map([["11", [0]], ["12", [1, 0]], ["13", [0]], ["14", [-1]], ["15", [2]], ["16", []]]);
    expect(Object.fromEntries(decideClusters([...cats.keys()], cats, s))).toEqual({ "11": "delete", "12": "keep", "13": "keep", "14": "delete", "15": "keep", "16": "delete" });
  });

  it("finds posts with conflicting marks or a weak fit for a delete mark", () => {
    const s = newProject({ k: 12 });
    Object.assign(s.category_marks, { "0": "delete", "1": "keep" });
    s.post_marks["13"] = "keep";
    const scores = new Map<string, ScoreList>([
      ["11", [[0, 0.9]]],
      ["12", [[1, 0.9], [0, 0.88]]],
      ["13", [[0, 0.5]]],
      ["16", [[0, 0.7]]],
    ]);
    expect(borderline(["11", "12", "13", "16", "17"], scores, s, 0.82)).toEqual(["12", "16"]);
  });
});
