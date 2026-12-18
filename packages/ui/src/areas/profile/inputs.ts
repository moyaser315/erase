import { computeEras, DEFAULTS, topicIds, type Analysis, type ProjectState } from "@erase/core";
import type { ContextInput } from "@erase/context";
import { storyLens } from "../story/derive.ts";

/** One account's reviewed data in the shape `buildContext` reads. Pure; the screen memoizes it. */
export function contextInput(
  analysis: Pick<Analysis, "archive" | "categorization">,
  project: ProjectState | null,
  sourceId: string,
  accountKey: string,
): ContextInput {
  const posts = analysis.archive.posts;
  const lens = storyLens(analysis, project);
  const ids = topicIds(lens);
  const eras = computeEras(posts, posts.map((p) => ids[p.id] ?? -1), { minPosts: DEFAULTS.era_min_posts });
  return {
    sourceId,
    accountKey,
    posts,
    lens,
    eras,
    ...(project
      ? {
          project: { llm_focus: project.llm_focus, llm_category_marks: project.llm_category_marks },
          labels: project.labels,
        }
      : {}),
  };
}
