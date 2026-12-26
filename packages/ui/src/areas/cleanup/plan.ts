import {
  aiLens,
  applyMerges,
  decide,
  decideClusters,
  type Analysis,
  type Mark,
  type Post,
  type PostKind,
  type ProjectState,
} from "@erase/core";
import { MUTED, categoryColor } from "../../theme/index.ts";
import { clusterMerges, clusterName as topicName } from "../topics/model.ts";

export interface KindCounts {
  post: number;
  reply: number;
  repost: number;
  total: number;
}

export interface TopicRow {
  id: string;
  name: string;
  color: string;
  total: number;
  removed: number;
  kept: number;
}

/** What the user's choices add up to. Pure data: the screen only formats it. */
export interface CleanupPlan {
  /** Where the topics come from: the AI labels once posts are labeled, else the embedding clusters. */
  mode: "ai" | "clusters";
  decisions: ReadonlyMap<string, Mark>;
  /** In archive order (oldest first). */
  deleteIds: string[];
  keepIds: string[];
  total: number;
  removedByKind: KindCounts;
  keptByKind: KindCounts;
  topics: TopicRow[];
  /** Topic per post in archive order for the CSV (-1 for none) and the name of each topic id. */
  csvPrimary: Int32Array;
  csvLabels: string[];
}

const emptyKinds = (): KindCounts => ({ post: 0, reply: 0, repost: 0, total: 0 });

function bump(counts: KindCounts, kind: PostKind): void {
  counts[kind]++;
  counts.total++;
}

/** Same rule as the prototype: AI categories once there is a taxonomy and labels, else clusters. */
export function usesAi(project: Pick<ProjectState, "taxonomy" | "labels">): boolean {
  return project.taxonomy !== null && Object.keys(project.labels).length > 0;
}

/** Same names as the Topics screen (renames, then the built-in topic, then the top words). */
function clusterName(project: ProjectState, analysis: Analysis, id: number): string {
  const { labels, topics } = analysis.categorization;
  return topicName(id < 0 ? -1 : id, project, labels[id] ?? [], id < 0 ? -1 : (topics?.[id] ?? -1));
}

/** Keep or delete for every post, the same way the Topics and Review screens decide. */
export function decisionsFor(analysis: Analysis, project: ProjectState): Map<string, Mark> {
  const ids = analysis.archive.posts.map((p) => p.id);
  if (usesAi(project)) return decide(ids, project);
  const merged = applyMerges(analysis.categorization.primary, clusterMerges(analysis.categorization, project));
  const byPost = new Map<string, number[]>(analysis.archive.posts.map((p, i) => [p.id, [merged[i] ?? -1]]));
  return decideClusters(ids, byPost, project);
}

export function buildPlan(analysis: Analysis, project: ProjectState): CleanupPlan {
  const posts = analysis.archive.posts;
  const mode = usesAi(project) ? "ai" : "clusters";
  const decisions = decisionsFor(analysis, project);

  // One topic id and name per post, for the by-topic table.
  const topicOf = new Map<string, { id: string; name: string }>();
  if (mode === "ai") {
    const lens = aiLens(posts, project);
    for (const p of posts) {
      const id = lens.primary[p.id] ?? -2;
      topicOf.set(p.id, { id: String(id), name: lens.names[id] ?? "Unlabeled" });
    }
  } else {
    const merged = applyMerges(analysis.categorization.primary, clusterMerges(analysis.categorization, project));
    posts.forEach((p, i) => {
      const id = merged[i] ?? -1;
      topicOf.set(p.id, { id: String(id), name: clusterName(project, analysis, id) });
    });
  }

  const deleteIds: string[] = [];
  const keepIds: string[] = [];
  const removedByKind = emptyKinds();
  const keptByKind = emptyKinds();
  const rows = new Map<string, TopicRow>();
  const csvPrimary = new Int32Array(posts.length).fill(-1);
  const csvLabels: string[] = [];
  for (const [i, p] of posts.entries()) {
    const gone = decisions.get(p.id) === "delete";
    (gone ? deleteIds : keepIds).push(p.id);
    bump(gone ? removedByKind : keptByKind, p.kind);
    const t = topicOf.get(p.id)!;
    const n = Number(t.id);
    if (n >= 0) {
      csvPrimary[i] = n;
      csvLabels[n] = t.name;
    }
    let row = rows.get(t.id);
    if (row === undefined) {
      row = { id: t.id, name: t.name, color: t.id === "-1" || t.id === "-2" ? MUTED : categoryColor(t.name), total: 0, removed: 0, kept: 0 };
      rows.set(t.id, row);
    }
    row.total++;
    if (gone) row.removed++;
    else row.kept++;
  }
  const topics = [...rows.values()].sort((a, b) => b.removed - a.removed || b.total - a.total || a.name.localeCompare(b.name));
  return { mode, decisions, deleteIds, keepIds, total: posts.length, removedByKind, keptByKind, topics, csvPrimary, csvLabels };
}

/** The newest `limit` posts that stay, newest first. `hideReplies` is the recruiter's view of a profile. */
export function previewPosts(posts: readonly Post[], plan: Pick<CleanupPlan, "decisions">, options: { hideReplies: boolean; limit?: number }): Post[] {
  const limit = options.limit ?? 50;
  const out: Post[] = [];
  for (let i = posts.length - 1; i >= 0 && out.length < limit; i--) {
    const p = posts[i]!;
    if (plan.decisions.get(p.id) === "delete") continue;
    if (options.hideReplies && p.kind === "reply") continue;
    out.push(p);
  }
  return out;
}
