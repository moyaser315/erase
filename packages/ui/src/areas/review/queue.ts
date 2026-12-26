import { clusterMerges, clusterName } from "../topics/model.ts";
import { applyMerges, borderline, decide, DEFAULTS, type Analysis, type Mark, type Post, type ProjectState } from "@erase/core";

/** Why a post is in the review queue, most useful reason first. */
export type ReviewReason = "disagree" | "borderline" | "low" | "unclassified" | "weak";

export interface ReviewItem {
  id: string;
  reason: ReviewReason;
  /** For "disagree": the topic marked delete and the topic marked keep. */
  conflict: { deleteTopic: string; keepTopic: string } | null;
  /** Name of the post's main topic when it is known without an AI label (embedding topics). */
  topic?: string | null;
}

type QueueProject = Pick<ProjectState, "taxonomy" | "labels" | "llm_category_marks">;

const RANK: Record<ReviewReason, number> = { disagree: 0, borderline: 1, low: 2, unclassified: 3, weak: 1 };

type ScoreList = Array<[number, number]>;

const has = <T>(rec: Readonly<Record<string, T>>, key: string): boolean => Object.hasOwn(rec, key);

function markOf(project: QueueProject, topic: string): Mark {
  return has(project.llm_category_marks, topic) ? project.llm_category_marks[topic]! : "keep";
}

function compareId(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Posts worth a human look, most impactful first: topics that disagree, borderline fit with the
 * focus, low confidence, unclassified. Within a reason the posts people reacted to most come first.
 * Includes posts already decided (the screen counts them as done); empty until topics exist.
 */
export function buildQueue(posts: readonly Post[], project: QueueProject): ReviewItem[] {
  if (project.taxonomy === null) return [];
  const items: Array<ReviewItem & { engagement: number }> = [];
  for (const post of posts) {
    if (!has(project.labels, post.id)) continue;
    const label = project.labels[post.id]!;
    let reason: ReviewReason | null = null;
    let conflict: ReviewItem["conflict"] = null;
    const [first, second] = label.categories;
    if (first !== undefined && second !== undefined && markOf(project, first) !== markOf(project, second)) {
      reason = "disagree";
      const firstDeletes = markOf(project, first) === "delete";
      conflict = { deleteTopic: firstDeletes ? first : second, keepTopic: firstDeletes ? second : first };
    } else if (label.source === "unclassified") reason = "unclassified";
    else if (label.relevance === "borderline") reason = "borderline";
    else if (label.confidence === "low") reason = "low";
    if (reason !== null) items.push({ id: post.id, reason, conflict, engagement: post.likes + post.reposts });
  }
  items.sort((a, b) => RANK[a.reason] - RANK[b.reason] || b.engagement - a.engagement || compareId(a.id, b.id));
  return items.map(({ engagement: _engagement, ...item }) => item);
}

/**
 * The queue before AI topics exist: posts the embedding topics are unsure about, found with core's
 * `borderline()` (topics with opposite marks, or a delete topic with a weak fit). Decided posts stay in
 * the list so progress survives a restart; the order is the same as for AI topics.
 */
export function buildClusterQueue(
  analysis: Analysis,
  project: Pick<ProjectState, "category_marks" | "merges" | "rejected" | "renames" | "tau">,
): ReviewItem[] {
  const { posts } = analysis.archive;
  const { categorization, embeddedIndex } = analysis;
  if (categorization === undefined) return [];
  const merges = clusterMerges(categorization, project);
  const merged = applyMerges(categorization.primary, merges);
  const root = applyMerges(
    Int32Array.from({ length: categorization.count }, (_, c) => c),
    merges,
  );
  const scores = new Map<string, ScoreList>();
  embeddedIndex.forEach((postIdx, row) => {
    const list = categorization.scores[row];
    if (list === undefined) return;
    const best = new Map<number, number>();
    for (const [c, sim] of list) {
      const id = root[c] ?? c;
      best.set(id, Math.max(best.get(id) ?? -Infinity, sim));
    }
    scores.set(posts[postIdx]!.id, [...best].sort((a, b) => b[1] - a[1]));
  });
  const ids = borderline(
    posts.map((p) => p.id),
    scores,
    { post_marks: {}, category_marks: project.category_marks },
    project.tau ?? DEFAULTS.tau,
  );
  const byId = new Map(posts.map((p, i) => [p.id, { post: p, topic: merged[i] ?? -1 }]));
  const nameOf = (id: number): string => clusterName(id, project, categorization.labels[id] ?? [], categorization.topics?.[id] ?? -1);
  const markOf2 = (id: number): Mark => (has(project.category_marks, String(id)) ? project.category_marks[String(id)]! : "keep");
  const hidden = new Set(project.rejected);
  const items: Array<ReviewItem & { engagement: number }> = [];
  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry || hidden.has(entry.topic)) continue;
    const list = scores.get(id) ?? [];
    const marked = list.filter(([c]) => has(project.category_marks, String(c)));
    const del = marked.find(([c]) => markOf2(c) === "delete");
    const keep = marked.find(([c]) => markOf2(c) === "keep");
    const conflict = del && keep ? { deleteTopic: nameOf(del[0]), keepTopic: nameOf(keep[0]) } : null;
    items.push({
      id,
      reason: conflict ? "disagree" : "weak",
      conflict,
      topic: entry.topic >= 0 ? nameOf(entry.topic) : null,
      engagement: entry.post.likes + entry.post.reposts,
    });
  }
  items.sort((a, b) => RANK[a.reason] - RANK[b.reason] || b.engagement - a.engagement || compareId(a.id, b.id));
  return items.map(({ engagement: _e, ...item }) => item);
}

/** What happens to the post if the user does nothing. */
export function defaultOutcome(id: string, project: Parameters<typeof decide>[1]): Mark {
  return decide([id], project).get(id) ?? "keep";
}
