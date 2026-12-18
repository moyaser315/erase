import { useEffect, useMemo } from "react";
import type { Post } from "@erase/core";
import { useApp, useServices } from "../../state/index.ts";
import { usesAi } from "../cleanup/plan.ts";
import { buildClusterQueue, buildQueue, type ReviewItem } from "./queue.ts";

export interface ReviewData {
  /** Every post that needs a look, in order, decided or not. */
  queue: ReviewItem[];
  postsById: ReadonlyMap<string, Post>;
  /** Where the queue comes from: AI topics, or the embedding topics before AI is set up. */
  mode: "ai" | "clusters";
  /** Queue items without a decision yet (skipped ones included). */
  pending: ReviewItem[];
}

/** The review queue for the open project. Empty until topics exist and posts are loaded. */
export function useReviewData(): ReviewData {
  const analysis = useApp((s) => s.analysis);
  const taxonomy = useApp((s) => s.project?.taxonomy ?? null);
  const labels = useApp((s) => s.project?.labels);
  const categoryMarks = useApp((s) => s.project?.llm_category_marks);
  const project = useApp((s) => s.project);
  const clusterInputs = [project?.category_marks, project?.merges, project?.rejected, project?.renames, project?.tau] as const;
  const mode = project && usesAi(project) ? "ai" : "clusters";
  const postMarks = useApp((s) => s.project?.post_marks);
  const posts = analysis?.archive.posts;
  const postsById = useMemo(() => new Map((posts ?? []).map((p) => [p.id, p])), [posts]);
  const queue = useMemo(() => {
    if (mode === "ai") return posts && labels && categoryMarks ? buildQueue(posts, { taxonomy, labels, llm_category_marks: categoryMarks }) : [];
    const [category_marks, merges, rejected, renames, tau] = clusterInputs;
    if (!analysis || !category_marks || !merges || !rejected || !renames || tau === undefined) return [];
    return buildClusterQueue(analysis, { category_marks, merges, rejected, renames, tau });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, analysis, posts, taxonomy, labels, categoryMarks, ...clusterInputs]);
  const pending = useMemo(() => queue.filter((item) => !(postMarks && Object.hasOwn(postMarks, item.id))), [queue, postMarks]);
  return { queue, postsById, pending, mode };
}

/** Keeps the sidebar count for Review up to date. Call it once from somewhere that is always mounted. */
export function useReviewBadge(): void {
  const { shell } = useServices();
  const { pending } = useReviewData();
  const count = pending.length;
  useEffect(() => {
    shell.getState().setBadge("review", count);
  }, [shell, count]);
}
