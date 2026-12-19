// The topics screen's logic: which lens to show, marks, edits. All rules come from @erase/core;
// this file only chooses which core function to call and keeps edits undo-safe.
import {
  CoreError,
  NO_TOPIC,
  UNLABELED,
  aiLens,
  applyMerges,
  categoryProfiles,
  clusterLens,
  decide,
  decideClusters,
  dropCategory,
  labelName,
  mergeCategories,
  mergeClusters,
  nullRecord,
  renameCategory,
  selectedForDeletion,
  TOPICS,
  type Analysis,
  type Categorization,
  type CategoryLens,
  type CategoryProfile,
  type Mark,
  type PostLabel,
  type ProjectState,
  type Post,
} from "@erase/core";
import { assignColors } from "../../theme/colors.ts";
import { strings } from "./strings.ts";

export type TopicSource = "ai" | "clusters";

/** Everything the topics screens read, computed once per (posts, project edits). */
export interface TopicModel {
  source: TopicSource;
  lens: CategoryLens;
  profiles: CategoryProfile[];
  /** One color per topic id (as a string), distinct in display order; built-ins are gray. */
  colors: Map<string, string>;
  posts: readonly Post[];
  byId: Map<string, Post>;
  /** The decision for every post (post mark, then topic mark, then relevance mark, else keep). */
  decisions: Map<string, Mark>;
  /** Number of posts marked for deletion. */
  selected: number;
}

/** True when the project has an AI taxonomy with at least one label. */
export function hasAiTopics(project: ProjectState): boolean {
  return project.taxonomy !== null && Object.keys(project.labels).length > 0;
}

/** Display name of a cluster topic: the user's name, else its built-in topic, else its top words. */
export function clusterName(id: number, project: Pick<ProjectState, "renames">, terms: readonly string[], topic = -1): string {
  if (id === -1) return NO_TOPIC;
  if (Object.hasOwn(project.renames, id)) return project.renames[id]!;
  if (topic >= 0 && topic < TOPICS.length) return TOPICS[topic]!.name;
  return terms.length > 0 ? terms.slice(0, 3).join(" · ") : `Topic ${id + 1}`;
}

type Naming = Pick<Categorization, "count" | "labels"> & { topics?: readonly number[] };

function rootOf(merges: Readonly<Record<string, number>>, id: number): number {
  let current = id;
  for (let i = 0; i < 100; i++) {
    const next = Object.hasOwn(merges, String(current)) ? merges[String(current)] : undefined;
    if (next === undefined || next === current) return current;
    current = next;
  }
  return current;
}

/**
 * The user's merges plus automatic ones: groups with the same built-in topic (or, without one, the same name) are
 * one topic, merged into the lowest id. Every screen applies these, so a mark on "Football" covers every Football group, in Clean up too.
 * Hidden (rejected) groups are left alone.
 */
export function clusterMerges(
  categorization: Naming,
  project: Pick<ProjectState, "merges" | "renames"> & { rejected?: readonly number[] },
): Record<string, number> {
  const merges: Record<string, number> = { ...project.merges };
  const hidden = new Set(project.rejected ?? []);
  const destination = new Map<string, number>();
  for (let id = 0; id < categorization.count; id++) {
    if (hidden.has(id)) continue;
    // Keyed by built-in topic, so renaming "Football" to "Soccer" keeps every Football group together.
    const topic = categorization.topics?.[id] ?? -1;
    const key = topic >= 0 ? `topic:${topic}` : `name:${clusterName(id, project, categorization.labels[id] ?? [])}`;
    const target = destination.get(key);
    if (target === undefined) destination.set(key, rootOf(merges, id));
    else if (rootOf(project.merges, id) === id && target !== id && rootOf(merges, target) !== id) merges[String(id)] = target;
  }
  return merges;
}

/**
 * The embedding groups as a lens: merges (the user's and same-name ones) applied, hidden groups as No topic,
 * built-in topic names unless renamed, the top words as the description, everyday topics as background.
 */
export function clusterTopicLens(
  analysis: Pick<Analysis, "archive" | "categorization">,
  project: Pick<ProjectState, "merges" | "renames"> & { rejected?: readonly number[] },
): CategoryLens {
  const { categorization } = analysis;
  const merged = applyMerges(categorization.primary, clusterMerges(categorization, project));
  const hidden = new Set(project.rejected ?? []);
  const primary: Record<string, number> = {};
  const used = new Set<number>();
  const archivePosts = analysis.archive.posts;
  for (let i = 0; i < archivePosts.length; i++) {
    let id = merged[i] ?? -1;
    if (hidden.has(id)) id = -1;
    primary[archivePosts[i]!.id] = id;
    used.add(id);
  }
  const names: Record<string, string> = {};
  const descriptions: Record<string, string> = {};
  const background: number[] = [];
  const terms = categorization.labels;
  for (const id of [...used].sort((a, b) => a - b)) {
    const topic = id >= 0 ? (categorization.topics?.[id] ?? -1) : -1;
    names[id] = clusterName(id, project, terms[id] ?? [], topic);
    if (id !== -1 && (terms[id]?.length ?? 0) > 0) descriptions[id] = strings.commonWords(terms[id]!.slice(0, 6));
    if (id !== -1 && !Object.hasOwn(project.renames, id) && topic >= 0 && TOPICS[topic]?.everyday) background.push(id);
  }
  const lens = clusterLens(primary, names, background);
  lens.descriptions = descriptions;
  return lens;
}

/** The lens to show: AI topics when labels exist, else the embedding clusters, else null (not analyzed yet). */
export function buildLens(posts: readonly Post[], project: ProjectState, analysis: Analysis | null): CategoryLens | null {
  if (hasAiTopics(project)) return aiLens(posts, project);
  if (analysis === null) return null;
  return clusterTopicLens(analysis, project);
}

/** The key a topic's mark is stored under: its name for AI topics, its id for clusters. Null when it can't be marked. */
export function markKey(model: Pick<TopicModel, "source" | "lens">, id: number): string | null {
  if (model.source === "ai") return id === UNLABELED ? null : (model.lens.names[id] ?? null);
  return String(id);
}

/** The mark stored for a topic ("delete", "keep") or null when none was set. */
export function topicMark(model: Pick<TopicModel, "source" | "lens">, project: ProjectState, id: number): Mark | null {
  const key = markKey(model, id);
  if (key === null) return null;
  const marks = model.source === "ai" ? project.llm_category_marks : project.category_marks;
  return Object.hasOwn(marks, key) ? marks[key]! : null;
}

/** Decisions for every post, with core's rules. */
export function decisionsFor(posts: readonly Post[], lens: CategoryLens, source: TopicSource, project: ProjectState): Map<string, Mark> {
  const ids = posts.map((p) => p.id);
  if (source === "ai") return decide(ids, project);
  const cats = new Map<string, readonly number[]>(ids.map((id) => [id, [lens.primary[id] ?? -1]]));
  return decideClusters(ids, cats, project);
}

export function buildModel(posts: readonly Post[], project: ProjectState, analysis: Analysis | null): TopicModel | null {
  const lens = buildLens(posts, project, analysis);
  if (lens === null) return null;
  const source: TopicSource = lens.source;
  const profiles = categoryProfiles(posts, lens, project.labels);
  const colors = assignColors(profiles.map((p) => (p.builtin ? "-1" : p.id)));
  // Built-in topics are gray; give each real topic its own hue.
  for (const p of profiles) if (p.builtin) colors.set(String(p.id), colors.get("-1")!);
  const decisions = decisionsFor(posts, lens, source, project);
  const selected = selectedForDeletion(
    posts.map((p) => p.id),
    decisions,
  ).length;
  return { source, lens, profiles, colors, posts, byId: new Map(posts.map((p) => [p.id, p])), decisions, selected };
}

/** What each topic's switch and status line say. */
export interface TopicStatus {
  total: number;
  deleting: number;
  /** Posts whose own mark differs from what the topic would say. */
  own: number;
}

export function topicStatuses(model: TopicModel, project: ProjectState): Map<number, TopicStatus> {
  const out = new Map<number, TopicStatus>();
  for (const p of model.posts) {
    const id = model.lens.primary[p.id] ?? UNLABELED;
    let s = out.get(id);
    if (s === undefined) out.set(id, (s = { total: 0, deleting: 0, own: 0 }));
    s.total++;
    if (model.decisions.get(p.id) === "delete") s.deleting++;
    if (Object.hasOwn(project.post_marks, p.id)) s.own++;
  }
  return out;
}

// --- edits ---------------------------------------------------------------------------------------------

/**
 * Core's rename, merge and drop change labels and taxonomy entries in place. The store hands over
 * shallow copies, so copy those entries first or "undo" would see the edited objects.
 */
export function cloneForEdit(draft: ProjectState): void {
  if (draft.taxonomy !== null) {
    draft.taxonomy = {
      ...draft.taxonomy,
      categories: draft.taxonomy.categories.map((c) => ({ ...c, group_ids: [...c.group_ids] })),
    };
  }
  const labels = nullRecord<PostLabel>();
  for (const [id, label] of Object.entries(draft.labels)) labels[id] = { ...label, categories: [...label.categories] };
  draft.labels = labels;
}

/** Sets the mark of a whole topic. */
export function setTopicMark(model: Pick<TopicModel, "source" | "lens">, draft: ProjectState, id: number, mark: Mark): void {
  const key = markKey(model, id);
  if (key === null) return;
  if (model.source === "ai") draft.llm_category_marks[key] = mark;
  else draft.category_marks[key] = mark;
}

/** Sets a post's own mark, or clears it with `null` so it follows its topic again. */
export function setPostMark(draft: ProjectState, postId: string, mark: Mark | null): void {
  if (mark === null) delete draft.post_marks[postId];
  else draft.post_marks[postId] = mark;
}

export type RenameProblem = "empty" | "taken" | "bad";

/** Why a new topic name can't be used, in the same words as the form shows; null when it's fine. */
export function renameProblem(model: TopicModel, id: number, text: string): RenameProblem | null {
  const name = text.replace(/\s+/gu, " ").trim();
  if (name === "") return "empty";
  if (labelName(name) === null) return "bad";
  const key = name.toLocaleLowerCase();
  for (const [other, existing] of Object.entries(model.lens.names)) {
    if (Number(other) !== id && existing.toLocaleLowerCase() === key) return "taken";
  }
  return null;
}

export function problemText(problem: RenameProblem): string {
  return problem === "empty" ? strings.edit.nameEmpty : problem === "taken" ? strings.edit.nameTaken : strings.edit.nameBad;
}

/** Renames a topic. Returns the new name; throws `CoreError` when core refuses it. */
export function renameTopic(model: TopicModel, draft: ProjectState, id: number, text: string): string {
  const name = text.replace(/\s+/gu, " ").trim();
  if (model.source === "ai") {
    cloneForEdit(draft);
    renameCategory(draft, model.lens.names[id]!, name);
  } else {
    if (labelName(name) === null) throw new CoreError("category_name_format", strings.edit.nameBad);
    draft.renames[id] = name;
  }
  return name;
}

/** Merges topic `source` into `target`. Posts of `source` end up in `target`. */
export function mergeTopics(model: TopicModel, draft: ProjectState, source: number, target: number): void {
  if (model.source === "ai") {
    cloneForEdit(draft);
    mergeCategories(draft, model.lens.names[source]!, model.lens.names[target]!);
  } else {
    mergeClusters(draft, source, target);
  }
}

/** Hides a topic; its posts fall back to "Unlabeled" (AI) or "No topic" (clusters). */
export function hideTopic(model: TopicModel, draft: ProjectState, id: number): void {
  if (model.source === "ai") {
    cloneForEdit(draft);
    dropCategory(draft, model.lens.names[id]!);
  } else if (!draft.rejected.includes(id)) {
    draft.rejected = [...draft.rejected, id];
  }
}

/** Topics that can be merged into: every real topic but the one itself. */
export function mergeTargets(model: TopicModel, id: number): CategoryProfile[] {
  return model.profiles.filter((p) => !p.builtin && p.id !== id);
}
