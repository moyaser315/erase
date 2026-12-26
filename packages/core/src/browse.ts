// Browse: categories as one lens over the posts, and the posts and numbers of each category.
// Port of `services/browse_service.py` (contracts: "Browse, story and review").
import { CoreError } from "./errors.ts";
import type { PostLabel, ProjectState, Relevance } from "./project.ts";
import { RELEVANCES } from "./project.ts";
import { collapseWhitespace, normalizeArabic, unescapeEntities } from "./text.ts";
import type { LangClass, Post, PostKind } from "./types.ts";
import { compareCodePoints, compareIds, round6 } from "./util.ts";

/** Category id of posts without an AI label. */
export const UNLABELED = -2;
const UNLABELED_NAME = "Unlabeled";
const LANG_CLASSES: readonly LangClass[] = ["arabic", "arabizi", "latin", "none"];

/** Where the categories shown on Browse, Eras and Insights come from. */
export type LensSource = "ai" | "clusters";
/** Order of posts on the Browse screen. */
export type PostSort = "newest" | "oldest" | "most liked";

/** One way of putting every post in one category: the AI categories once posts are labeled, else the clusters. */
export interface CategoryLens {
  source: LensSource;
  /** Category id per post id. */
  primary: Record<string, number>;
  /** Display name per category id, in display order. */
  names: Record<string, string>;
  /** One line per category id, when known. */
  descriptions: Record<string, string>;
  /** Ids of categories with no real topic (No topic, No text). */
  builtin: number[];
  /** Real topics that are everyday chatter (Daily life, Feelings...): shown and markable, never an era or a trend. */
  background: number[];
}

/** What the Browse screen shows. Every field is optional. */
export interface PostFilter {
  /** Category id; undefined or null for every category. */
  category?: number | null;
  /** Relevance levels to show; empty for all. Only AI labels have one. */
  relevance?: readonly Relevance[];
  /** Post kinds to show; empty for all. */
  kinds?: readonly PostKind[];
  /** Words that must all appear, Arabic letters folded. */
  query?: string;
  sort?: PostSort;
}

/** One category's numbers for its tile and page. */
export interface CategoryProfile {
  id: number;
  name: string;
  description: string;
  /** True for No topic, No text and Unlabeled. */
  builtin: boolean;
  count: number;
  /** count over all posts, 0 to 1, 6 decimals. */
  share: number;
  /** Date of the first post, YYYY-MM-DD. */
  first: string;
  last: string;
  /** Posts per calendar year, oldest first. */
  per_year: Record<string, number>;
  /** Year with the most posts, earliest on ties. */
  peak_year: number;
  likes: number;
  relevance: Record<Relevance, number>;
  languages: Record<LangClass, number>;
}

/**
 * The AI categories: each post in its best category. Posts without a label go to Unlabeled.
 * Throws `taxonomy_missing` without a taxonomy.
 */
export function aiLens(posts: readonly Post[], state: Pick<ProjectState, "taxonomy" | "labels">): CategoryLens {
  const taxonomy = state.taxonomy;
  if (taxonomy === null) throw new CoreError("taxonomy_missing", "Discover AI categories first.");
  const cats = taxonomy.categories;
  const index = new Map(cats.map((c, i) => [c.name, i]));
  const primary: Record<string, number> = {};
  let anyUnlabeled = false;
  for (const p of posts) {
    const label = Object.hasOwn(state.labels, p.id) ? state.labels[p.id] : undefined;
    const best = label?.categories[0];
    const id = best === undefined ? UNLABELED : (index.get(best) ?? UNLABELED);
    primary[p.id] = id;
    if (id === UNLABELED) anyUnlabeled = true;
  }
  const names: Record<string, string> = {};
  const descriptions: Record<string, string> = {};
  const builtin: number[] = [];
  cats.forEach((c, i) => {
    names[i] = c.name;
    descriptions[i] = c.description;
    if (c.builtin) builtin.push(i);
  });
  if (anyUnlabeled) {
    names[UNLABELED] = UNLABELED_NAME;
    builtin.push(UNLABELED);
  }
  return { source: "ai", primary, names, descriptions, builtin, background: [] };
}

/** The embedding clusters; -1 (no text) is built in. `background`: everyday topics (see `CategoryLens.background`). */
export function clusterLens(
  primary: Readonly<Record<string, number>>,
  names: Readonly<Record<string, string>>,
  background: readonly number[] = [],
): CategoryLens {
  return { source: "clusters", primary: { ...primary }, names: { ...names }, descriptions: {}, builtin: [-1], background: [...background] };
}

/** Category per post, with built-in and everyday categories as -1 so eras and trends skip them. */
export function topicIds(lens: CategoryLens): Record<string, number> {
  const skip = new Set([...lens.builtin, ...(lens.background ?? [])]);
  const out: Record<string, number> = {};
  for (const [pid, cid] of Object.entries(lens.primary)) out[pid] = skip.has(cid) ? -1 : cid;
  return out;
}

// Python `str.casefold` differs from `toLowerCase` for these; the rest of the full table is
// for scripts the archive text does not use.
const CASEFOLD: Record<string, string> = {
  "ß": "ss",
  "ẞ": "ss",
  "ſ": "s",
  "ς": "σ",
  "µ": "μ",
  "ŉ": "ʼn",
  "ﬀ": "ff",
  "ﬁ": "fi",
  "ﬂ": "fl",
  "ﬃ": "ffi",
  "ﬄ": "ffl",
  "ﬅ": "st",
  "ﬆ": "st",
};
const CASEFOLD_RE = new RegExp(`[${Object.keys(CASEFOLD).join("")}]`, "gu");

/** Python `str.casefold` for the letters the archives use (see the table above). */
export function casefold(s: string): string {
  return s.toLowerCase().replace(CASEFOLD_RE, (c) => CASEFOLD[c]!);
}

/** Text for search: entities decoded, Arabic letters folded, case folded, `#` dropped. */
export function foldForSearch(text: string): string {
  return casefold(normalizeArabic(unescapeEntities(text))).replaceAll("#", "");
}

/** Search words: folded, `@` dropped, split on whitespace. */
function searchTerms(query: string): string[] {
  const s = collapseWhitespace(foldForSearch(query).replaceAll("@", ""));
  return s === "" ? [] : s.split(" ");
}

const byNewest = (a: Post, b: Post) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : compareIds(b.id, a.id));
const byOldest = (a: Post, b: Post) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : compareIds(a.id, b.id));

/**
 * The posts matching the filter, in its order. A query needs every word in the post (case,
 * `#`, `@`, entities and Arabic letter forms ignored). Relevance filters only apply to AI labels.
 */
export function filterPosts(
  posts: readonly Post[],
  lens: CategoryLens,
  labels: Readonly<Record<string, PostLabel>>,
  f: PostFilter = {},
): Post[] {
  const terms = searchTerms(f.query ?? "");
  const wantedRelevance = new Set(f.relevance ?? []);
  const wantedKinds = new Set(f.kinds ?? []);
  const category = f.category ?? null;
  const out: Post[] = [];
  for (const p of posts) {
    if (category !== null && lens.primary[p.id] !== category) continue;
    if (wantedKinds.size > 0 && !wantedKinds.has(p.kind)) continue;
    if (wantedRelevance.size > 0) {
      const label = Object.hasOwn(labels, p.id) ? labels[p.id] : undefined;
      if (label === undefined || label.relevance === null || !wantedRelevance.has(label.relevance)) continue;
    }
    if (terms.length > 0) {
      const folded = foldForSearch(p.text).replaceAll("@", "");
      if (!terms.every((t) => folded.includes(t))) continue;
    }
    out.push(p);
  }
  if (f.sort === "oldest") return out.sort(byOldest);
  if (f.sort === "most liked") {
    return out.sort((a, b) => b.likes - a.likes || b.reposts - a.reposts || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  }
  return out.sort(byNewest);
}

/** One profile per category that has posts: most posts first, built-ins last. */
export function categoryProfiles(
  posts: readonly Post[],
  lens: CategoryLens,
  labels: Readonly<Record<string, PostLabel>>,
): CategoryProfile[] {
  const byCat = new Map<number, Post[]>();
  for (const p of posts) {
    const cid = lens.primary[p.id] ?? UNLABELED;
    const list = byCat.get(cid);
    if (list) list.push(p);
    else byCat.set(cid, [p]);
  }
  const total = posts.length || 1;
  const builtin = new Set(lens.builtin);
  const out: CategoryProfile[] = [];
  for (const [cid, ps] of byCat) {
    const perYear = new Map<number, number>();
    const relevance = Object.fromEntries(RELEVANCES.map((r) => [r, 0])) as Record<Relevance, number>;
    const languages = Object.fromEntries(LANG_CLASSES.map((l) => [l, 0])) as Record<LangClass, number>;
    let likes = 0;
    for (const p of ps) {
      const y = Number(p.created_at.slice(0, 4));
      perYear.set(y, (perYear.get(y) ?? 0) + 1);
      const label = Object.hasOwn(labels, p.id) ? labels[p.id] : undefined;
      if (label?.relevance) relevance[label.relevance]++;
      languages[p.lang_class]++;
      likes += p.likes;
    }
    const years = [...perYear.keys()].sort((a, b) => a - b);
    const peak = years.reduce((best, y) => (perYear.get(y)! > perYear.get(best)! ? y : best), years[0]!);
    const dates = ps.map((p) => p.created_at.slice(0, 10)).sort();
    out.push({
      id: cid,
      name: lens.names[cid] ?? UNLABELED_NAME,
      description: lens.descriptions[cid] ?? "",
      builtin: builtin.has(cid),
      count: ps.length,
      share: round6(ps.length / total),
      first: dates[0]!,
      last: dates[dates.length - 1]!,
      per_year: Object.fromEntries(years.map((y) => [y, perYear.get(y)!])),
      peak_year: peak,
      likes,
      relevance,
      languages,
    });
  }
  return out.sort((a, b) => Number(a.builtin) - Number(b.builtin) || b.count - a.count || compareCodePoints(a.name, b.name));
}
