// Review: the user's AI categories (rename, merge, hide), marks and the decision for each post.
// Port of `services/taxonomy_service.py` and `services/review_service.py`.
import { CoreError } from "./errors.ts";
import type { Confidence, Mark, PostLabel, ProjectState, Relevance, Taxonomy } from "./project.ts";
import { NO_TOPIC, RELEVANCES } from "./project.ts";
import { collapseWhitespace } from "./text.ts";
import type { ScoreList } from "./types.ts";
import { compareIds } from "./util.ts";
import { casefold } from "./browse.ts";
import { labelName } from "./validation.ts";

const CONFIDENCE_ORDER: Record<Confidence | "none", number> = { high: 0, medium: 1, low: 2, none: 3 };

const has = <T>(rec: Readonly<Record<string, T>>, key: string): boolean => Object.hasOwn(rec, key);

function taxonomyOf(state: Pick<ProjectState, "taxonomy">): Taxonomy {
  if (state.taxonomy === null) throw new CoreError("taxonomy_missing", "Discover AI categories first.");
  return state.taxonomy;
}

/** Python `str.casefold` for category names: what two names must not share. */
const nameKey = casefold;

/** Replace the taxonomy. Labels and category marks belonged to the old one, so they go. */
export function setTaxonomy(state: ProjectState, taxonomy: Taxonomy): void {
  state.taxonomy = taxonomy;
  for (const k of Object.keys(state.labels)) delete state.labels[k];
  for (const k of Object.keys(state.llm_category_marks)) delete state.llm_category_marks[k];
}

/** Store a run's labels in the project. */
export function applyLabels(state: ProjectState, labels: Readonly<Record<string, PostLabel>>): void {
  for (const [id, label] of Object.entries(labels)) state.labels[id] = label;
}

/** Posts without a label or that the model never labeled, to send again. */
export function unclassified(postIds: readonly string[], state: Pick<ProjectState, "labels">): string[] {
  return postIds.filter((id) => !has(state.labels, id) || state.labels[id]!.source === "unclassified");
}

/**
 * Rename a category everywhere: taxonomy, labels and marks. No posts are re-sent. The new name
 * gets the same checks as a name the model wrote, since it is shown and sent in prompts the
 * same way. Throws `category_name_invalid` for an empty or taken name and `category_name_format`
 * for a character or length a name may not have. The built-in category and an unknown name are
 * left alone.
 */
export function renameCategory(state: ProjectState, oldName: string, newName: string): void {
  const taxonomy = taxonomyOf(state);
  const category = taxonomy.categories.find((c) => c.name === oldName);
  const next = collapseWhitespace(newName);
  if (category === undefined || category.builtin || next === oldName) return;
  if (next === "" || taxonomy.categories.some((c) => nameKey(c.name) === nameKey(next))) {
    throw new CoreError("category_name_invalid", "A category name must be non-empty, unique and not 'No topic'.");
  }
  if (labelName(next) !== next) {
    throw new CoreError("category_name_format", "A category name must be one line of at most 60 characters, without brackets, parentheses or Markdown symbols.");
  }
  category.name = next;
  for (const label of Object.values(state.labels)) label.categories = label.categories.map((c) => (c === oldName ? next : c));
  if (has(state.llm_category_marks, oldName)) {
    state.llm_category_marks[next] = state.llm_category_marks[oldName]!;
    delete state.llm_category_marks[oldName];
  }
}

function replaceCategory(label: PostLabel, source: string, target: string): void {
  const merged: string[] = [];
  for (const c of label.categories) {
    const name = c === source ? target : c;
    if (!merged.includes(name)) merged.push(name);
  }
  label.categories = merged.length > 1 ? merged.filter((c) => c !== NO_TOPIC) : merged;
  label.has_topic = !(label.categories.length === 1 && label.categories[0] === NO_TOPIC);
}

/** Move source's posts and groups into target. Target keeps its mark, or inherits source's. */
export function mergeCategories(state: ProjectState, source: string, target: string): void {
  const taxonomy = taxonomyOf(state);
  const src = taxonomy.categories.find((c) => c.name === source);
  const dst = taxonomy.categories.find((c) => c.name === target);
  if (src === undefined || dst === undefined || src.builtin || source === target) return;
  dst.group_ids = [...new Set([...dst.group_ids, ...src.group_ids])].sort((a, b) => a - b);
  taxonomy.categories.splice(taxonomy.categories.indexOf(src), 1);
  for (const label of Object.values(state.labels)) if (label.categories.includes(source)) replaceCategory(label, source, target);
  if (has(state.llm_category_marks, source)) {
    const mark = state.llm_category_marks[source]!;
    delete state.llm_category_marks[source];
    if (!has(state.llm_category_marks, target)) state.llm_category_marks[target] = mark;
  }
}

/**
 * Remove ("hide") a category. Posts left with no category lose their label and need
 * classifying again; their ids are returned. The built-in category and unknown names are left alone.
 */
export function dropCategory(state: ProjectState, name: string): string[] {
  const taxonomy = taxonomyOf(state);
  const category = taxonomy.categories.find((c) => c.name === name);
  if (category === undefined || category.builtin) return [];
  taxonomy.categories.splice(taxonomy.categories.indexOf(category), 1);
  delete state.llm_category_marks[name];
  const affected: string[] = [];
  for (const id of Object.keys(state.labels)) {
    const label = state.labels[id]!;
    if (!label.categories.includes(name)) continue;
    label.categories = label.categories.filter((c) => c !== name);
    if (label.categories.length === 0) {
      delete state.labels[id];
      affected.push(id);
    }
  }
  return affected;
}

/** One category's numbers for the review screen. */
export interface CategorySummary {
  name: string;
  description: string;
  builtin: boolean;
  /** Posts with this primary category. */
  count: number;
  /** count over all labeled posts, 0 to 1. */
  share: number;
  relevance: Record<Relevance, number>;
  /** Posts the model was unsure about. */
  low_confidence: number;
  /** Post ids to show, confident ones first (ties in ascending id order). */
  sample_ids: string[];
}

/** Count, share, relevance split, unsure posts and samples per category, in taxonomy order. */
export function categorySummaries(state: Pick<ProjectState, "taxonomy" | "labels">, samples: number): CategorySummary[] {
  const taxonomy = taxonomyOf(state);
  const byPrimary = new Map<string, string[]>(taxonomy.categories.map((c) => [c.name, []]));
  for (const id of Object.keys(state.labels).sort(compareIds)) {
    const primary = state.labels[id]!.categories[0];
    if (primary !== undefined) byPrimary.get(primary)?.push(id);
  }
  const total = [...byPrimary.values()].reduce((n, ids) => n + ids.length, 0);
  return taxonomy.categories.map((category) => {
    const ids = byPrimary.get(category.name)!;
    const labels = ids.map((id) => state.labels[id]!);
    const relevance = Object.fromEntries(RELEVANCES.map((r) => [r, 0])) as Record<Relevance, number>;
    for (const l of labels) if (l.relevance !== null) relevance[l.relevance]++;
    const ranked = [...ids].sort((a, b) => CONFIDENCE_ORDER[state.labels[a]!.confidence ?? "none"] - CONFIDENCE_ORDER[state.labels[b]!.confidence ?? "none"]);
    return {
      name: category.name,
      description: category.description,
      builtin: category.builtin,
      count: ids.length,
      share: total > 0 ? ids.length / total : 0,
      relevance,
      low_confidence: labels.filter((l) => l.confidence === "low").length,
      sample_ids: ranked.slice(0, samples),
    };
  });
}

/** Posts to check by hand: low confidence or unclassified, and not yet marked by the user. */
export function reviewQueue(postIds: readonly string[], state: Pick<ProjectState, "labels" | "post_marks">): string[] {
  return postIds.filter((id) => {
    if (!has(state.labels, id) || has(state.post_marks, id)) return false;
    const label = state.labels[id]!;
    return label.confidence === "low" || label.source === "unclassified";
  });
}

type MarkState = Pick<ProjectState, "labels" | "post_marks" | "llm_category_marks" | "relevance_marks">;

function decideOne(id: string, state: MarkState): Mark {
  if (has(state.post_marks, id)) return state.post_marks[id]!;
  if (!has(state.labels, id)) return "keep";
  const label = state.labels[id]!;
  const primary = label.categories[0];
  if (primary !== undefined && has(state.llm_category_marks, primary)) return state.llm_category_marks[primary]!;
  if (label.relevance !== null && has(state.relevance_marks, label.relevance)) return state.relevance_marks[label.relevance]!;
  return "keep";
}

/** The post's own mark wins; then its primary category's mark; then its relevance's mark; else keep. */
export function decide(postIds: readonly string[], state: MarkState): Map<string, Mark> {
  return new Map(postIds.map((id) => [id, decideOne(id, state)]));
}

/** The posts marked delete, in the order given. The only list a deletion starts from. */
export function selectedForDeletion(postIds: readonly string[], decisions: ReadonlyMap<string, Mark>): string[] {
  return postIds.filter((id) => decisions.get(id) === "delete");
}

// --- cluster mode (no AI labels) -------------------------------------------------------------

type ClusterEdits = Pick<ProjectState, "merges" | "renames" | "rejected" | "category_marks">;

/** True when merges, names, rejections or category marks exist. */
export function hasCategoryEdits(state: ClusterEdits): boolean {
  return Object.keys(state.merges).length + Object.keys(state.renames).length + state.rejected.length + Object.keys(state.category_marks).length > 0;
}

/** Clear category edits; they belong to one cut. Post marks stay. */
export function resetCategories(state: ClusterEdits): void {
  for (const rec of [state.merges, state.renames, state.category_marks]) for (const k of Object.keys(rec)) delete rec[k];
  state.rejected.length = 0;
}

/** Merge a cluster category into another. The target inherits the source's mark when it has none. */
export function mergeClusters(state: ClusterEdits, source: number, target: number): void {
  if (source === target) return;
  const s = String(source);
  const t = String(target);
  state.merges[s] = target;
  if (has(state.category_marks, s) && !has(state.category_marks, t)) state.category_marks[t] = state.category_marks[s]!;
  delete state.category_marks[s];
  delete state.renames[s];
  const i = state.rejected.indexOf(source);
  if (i >= 0) state.rejected.splice(i, 1);
}

/** Cluster mode: the post's own mark wins; otherwise its primary category's mark (-1 for no text); otherwise keep. */
export function decideClusters(
  postIds: readonly string[],
  postCategories: ReadonlyMap<string, readonly number[]>,
  state: Pick<ProjectState, "post_marks" | "category_marks">,
): Map<string, Mark> {
  return new Map(
    postIds.map((id) => {
      if (has(state.post_marks, id)) return [id, state.post_marks[id]!];
      const primary = postCategories.get(id)?.[0] ?? -1;
      return [id, has(state.category_marks, String(primary)) ? state.category_marks[String(primary)]! : "keep"];
    }),
  );
}

/**
 * Cluster mode: posts without an own mark whose categories carry conflicting marks, or whose
 * primary is marked delete with a weak fit (best similarity below tau).
 */
export function borderline(
  postIds: readonly string[],
  postScores: ReadonlyMap<string, ScoreList>,
  state: Pick<ProjectState, "post_marks" | "category_marks">,
  tau: number,
): string[] {
  const out: string[] = [];
  for (const id of postIds) {
    if (has(state.post_marks, id)) continue;
    const scores = postScores.get(id);
    if (scores === undefined || scores.length === 0) continue;
    const marks = new Set(scores.map(([c]) => (has(state.category_marks, String(c)) ? state.category_marks[String(c)] : undefined)).filter((m) => m !== undefined));
    const [primary, sim] = scores[0]!;
    const primaryMark = has(state.category_marks, String(primary)) ? state.category_marks[String(primary)] : undefined;
    if (marks.size > 1 || (primaryMark === "delete" && sim < tau)) out.push(id);
  }
  return out;
}
