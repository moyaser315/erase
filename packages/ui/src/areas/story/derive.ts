import { clusterName } from "../topics/model.ts";
import {
  UNLABELED,
  aiLens,
  clusterLens,
  computeEras,
  eraTopPost,
  hourWeekday,
  highlights,
  languageMix,
  topicIds,
  vocabularyDrift,
  DEFAULTS,
  type Analysis,
  type CategoryLens,
  type Era,
  type Post,
  type ProjectState,
  type QuarterLanguageMix,
  type Relevance,
  type StoryHighlights,
  type VocabularyDrift,
} from "@erase/core";
import { MUTED, assignColors } from "../../theme/index.ts";

/** What the story needs from the project; the rest of it changes without changing the story. */
export type StoryProject = Pick<ProjectState, "taxonomy" | "labels" | "merges" | "renames" | "llm_focus">;

export interface TopicCount {
  id: number;
  name: string;
  count: number;
  share: number;
  builtin: boolean;
  color: string;
}

export interface Chapter {
  era: Era;
  quarters: number;
  post: Post | null;
}

export interface StoryData {
  source: CategoryLens["source"];
  lens: CategoryLens;
  eras: Era[];
  highlights: StoryHighlights;
  /** Color per category id (built-in categories are gray). */
  colors: Record<number, string>;
  /** Every category with posts, most posts first, built-in ones last. */
  topics: TopicCount[];
  years: number[];
  /** Posts per year for each topic, in `topics` order. */
  perYear: Array<{ topic: TopicCount; counts: number[] }>;
  /** 7 weekdays (Monday first) of 24 hours, local time. */
  heat: number[][];
  languages: QuarterLanguageMix[];
  drift: VocabularyDrift;
  /** Fit with the focus, only when AI labels carry a relevance. */
  focus: Record<Relevance, number> | null;
  /** Up to 12 longest eras, in time order, each with its most liked post. */
  chapters: Chapter[];
  mostLiked: Post[];
  /** Category of each post; -1 for built-in ones. */
  topicOf: Record<string, number>;
  /** Category name and color for any post (cards). */
  categoryOf(post: Post): { name: string; color: string } | null;
}

const MAX_CHAPTERS = 12;
const quarterIndex = (q: string): number => Number(q.slice(0, 4)) * 4 + Number(q.slice(5));
export const eraQuarters = (e: Pick<Era, "start" | "end">): number => quarterIndex(e.end) - quarterIndex(e.start) + 1;

/** True when the AI categories can be used: a taxonomy and at least one label. */
export function hasAiTopics(project: Pick<StoryProject, "taxonomy" | "labels"> | null): boolean {
  return project !== null && project.taxonomy !== null && Object.keys(project.labels).length > 0;
}

function resolveMerge(merges: Readonly<Record<string, number>>, id: number): number {
  let current = id;
  for (let i = 0; i < 100; i++) {
    const next = Object.hasOwn(merges, String(current)) ? merges[String(current)] : undefined;
    if (next === undefined || next === current) return current;
    current = next;
  }
  return current;
}

/** The embedding clusters as a lens: merges applied, the user's names or the top words as names. */
export function clusterLensFor(analysis: Pick<Analysis, "archive" | "categorization">, project: Pick<StoryProject, "merges" | "renames"> | null): CategoryLens {
  const { posts } = analysis.archive;
  const { primary, labels } = analysis.categorization;
  const merges = project?.merges ?? {};
  const renames = project?.renames ?? {};
  const byPost: Record<string, number> = {};
  const names: Record<string, string> = {};
  posts.forEach((p, i) => {
    const raw = primary[i] ?? -1;
    const id = raw < 0 ? -1 : resolveMerge(merges, raw);
    byPost[p.id] = id;
    if (names[id] === undefined) {
      if (id === -1) names[id] = "No text";
      else {
        names[id] = clusterName(id, { renames }, labels[id] ?? []);
      }
    }
  });
  return clusterLens(byPost, names);
}

/** The AI lens once posts are labeled, else the clusters. */
export function storyLens(analysis: Pick<Analysis, "archive" | "categorization">, project: StoryProject | null): CategoryLens {
  if (project !== null && hasAiTopics(project)) return aiLens(analysis.archive.posts, project);
  return clusterLensFor(analysis, project);
}

/** The user's UTC offset in hours from the OS (can be fractional), and the zone name. */
export function localZone(): { offsetHours: number; name: string } {
  const offsetHours = -new Date().getTimezoneOffset() / 60;
  let name = "";
  try {
    name = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    name = "";
  }
  return { offsetHours, name: name || `UTC${offsetHours >= 0 ? "+" : "-"}${Math.abs(offsetHours)}` };
}

/** Everything the screen shows, from the posts and a lens. Pure; the screen memoizes it. */
export function deriveStory(posts: readonly Post[], lens: CategoryLens, project: Pick<StoryProject, "labels" | "llm_focus"> | null, offsetHours: number): StoryData {
  const ids = topicIds(lens);
  const builtin = new Set(lens.builtin);
  const eras = computeEras(posts, posts.map((p) => ids[p.id] ?? -1), { minPosts: DEFAULTS.era_min_posts });
  const h = highlights(posts, ids, eras, offsetHours);

  const counts = new Map<number, number>();
  for (const p of posts) {
    const c = lens.primary[p.id] ?? UNLABELED;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const order = [...counts.keys()].sort((a, b) => Number(builtin.has(a)) - Number(builtin.has(b)) || counts.get(b)! - counts.get(a)! || a - b);
  const real = order.filter((c) => !builtin.has(c));
  const palette = assignColors(real);
  const colors: Record<number, string> = {};
  for (const c of order) colors[c] = builtin.has(c) ? MUTED : (palette.get(String(c)) ?? MUTED);
  const total = posts.length || 1;
  const topics: TopicCount[] = order.map((id) => ({
    id,
    name: lens.names[id] ?? "Unlabeled",
    count: counts.get(id)!,
    share: counts.get(id)! / total,
    builtin: builtin.has(id),
    color: colors[id]!,
  }));

  const years: number[] = [];
  if (h.first_year !== null && h.last_year !== null) for (let y = h.first_year; y <= h.last_year; y++) years.push(y);
  const yearIndex = new Map(years.map((y, i) => [y, i]));
  const perYear = topics.map((topic) => ({ topic, counts: new Array<number>(years.length).fill(0) }));
  const rowOf = new Map(topics.map((t, i) => [t.id, perYear[i]!]));
  for (const p of posts) {
    const row = rowOf.get(lens.primary[p.id] ?? UNLABELED);
    const i = yearIndex.get(Number(p.created_at.slice(0, 4)));
    if (row && i !== undefined) row.counts[i]!++;
  }

  let focus: Record<Relevance, number> | null = null;
  if (lens.source === "ai" && project) {
    const f: Record<Relevance, number> = { keep: 0, borderline: 0, off_topic: 0 };
    let any = false;
    for (const label of Object.values(project.labels)) {
      if (label.relevance !== null) {
        f[label.relevance]++;
        any = true;
      }
    }
    if (any) focus = f;
  }

  const longest = [...eras].sort((a, b) => eraQuarters(b) - eraQuarters(a) || (a.start < b.start ? -1 : 1)).slice(0, MAX_CHAPTERS);
  longest.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const chapters: Chapter[] = longest.map((era) => ({ era, quarters: eraQuarters(era), post: eraTopPost(posts, ids, era) }));

  const byId = new Map(posts.map((p) => [p.id, p]));
  const mostLiked = h.most_liked.map((id) => byId.get(id)).filter((p): p is Post => p !== undefined);

  return {
    source: lens.source,
    lens,
    eras,
    highlights: h,
    colors,
    topics,
    years,
    perYear,
    heat: hourWeekday(posts, offsetHours),
    languages: languageMix(posts),
    drift: vocabularyDrift(posts, { top: 10 }),
    focus,
    chapters,
    mostLiked,
    topicOf: ids,
    categoryOf(post) {
      const c = lens.primary[post.id];
      if (c === undefined || builtin.has(c)) return null;
      return { name: lens.names[c] ?? "", color: colors[c] ?? MUTED };
    },
  };
}
