import { DEFAULTS } from "./resources.ts";
import { cleanText, labelTokens, langClass } from "./text.ts";
import type { LangClass, Like, Post } from "./types.ts";
import { compareCodePoints, quarterOf, round6 } from "./util.ts";

export interface Era {
  start: string;
  end: string;
  category: number;
  /** The category's share of the era's posts, rounded to 6 decimals. */
  share: number;
}

export interface EraOptions {
  /** Quarters with fewer counted posts never qualify. Default `era_min_posts`. */
  minPosts?: number;
  /** Share of a quarter's counted posts its leading category needs. Default `era_min_share`. */
  minShare?: number;
  /** Non-qualifying quarters an era may bridge. Default `era_max_gap`. */
  maxGap?: number;
  /** Fewest calendar quarters an era spans. Default `era_min_quarters`. */
  minQuarters?: number;
  /** Count posts without text (category -1) too. Default false. */
  includeNoText?: boolean;
}

/** "2021Q3" → a running quarter number, and back. */
function quarterIndex(q: string): number {
  return Number(q.slice(0, 4)) * 4 + Number(q.slice(5)) - 1;
}
function quarterLabel(i: number): string {
  return `${Math.floor(i / 4)}Q${(i % 4) + 1}`;
}

/**
 * Eras (spec §7): runs of calendar quarters where one category clearly led. A quarter qualifies when it has
 * `minPosts` counted posts and its leading category (ties → lower id) has `minShare` of them. A run continues
 * through qualifying quarters with the same leader, bridging up to `maxGap` quarters that don't qualify (empty
 * ones included); a different clear leader starts a new run. Runs shorter than `minQuarters` are dropped.
 *
 * @param primary category per post (same order as `posts`); -1 is not counted
 */
export function computeEras(posts: readonly Post[], primary: ArrayLike<number>, options: EraOptions = {}): Era[] {
  const minPosts = options.minPosts ?? DEFAULTS.era_min_posts;
  const minShare = options.minShare ?? DEFAULTS.era_min_share;
  const maxGap = options.maxGap ?? DEFAULTS.era_max_gap;
  const minQuarters = options.minQuarters ?? DEFAULTS.era_min_quarters;
  const byQuarter = new Map<number, Map<number, number>>();
  posts.forEach((p, i) => {
    const c = primary[i]!;
    if (c < 0 && !options.includeNoText) return;
    const q = quarterIndex(quarterOf(p.created_at));
    let counts = byQuarter.get(q);
    if (!counts) byQuarter.set(q, (counts = new Map()));
    counts.set(c, (counts.get(c) ?? 0) + 1);
  });
  if (byQuarter.size === 0) return [];
  const quarters = [...byQuarter.keys()];
  const first = Math.min(...quarters);
  const last = Math.max(...quarters);
  const runs: Array<{ start: number; end: number; category: number }> = [];
  let run: { start: number; end: number; category: number } | null = null;
  let gap = 0;
  for (let q = first; q <= last; q++) {
    const counts = byQuarter.get(q);
    let total = 0;
    let lead = 0;
    let best = -1;
    for (const [c, count] of counts ?? []) {
      total += count;
      if (count > best || (count === best && c < lead)) {
        best = count;
        lead = c;
      }
    }
    const qualifies = total >= minPosts && total > 0 && best / total >= minShare;
    if (qualifies && run !== null && run.category === lead && gap <= maxGap) {
      run.end = q;
      gap = 0;
    } else if (qualifies) {
      if (run !== null) runs.push(run);
      run = { start: q, end: q, category: lead };
      gap = 0;
    } else {
      gap++;
      if (run !== null && gap > maxGap) {
        runs.push(run);
        run = null;
      }
    }
  }
  if (run !== null) runs.push(run);
  const eras: Era[] = [];
  for (const r of runs) {
    if (r.end - r.start + 1 < minQuarters) continue;
    let total = 0;
    let own = 0;
    for (let q = r.start; q <= r.end; q++) {
      for (const [c, count] of byQuarter.get(q) ?? []) {
        total += count;
        if (c === r.category) own += count;
      }
    }
    eras.push({ start: quarterLabel(r.start), end: quarterLabel(r.end), category: r.category, share: round6(own / total) });
  }
  return eras;
}

export type LanguageCounts = Record<LangClass, number>;

export interface QuarterLanguageMix extends LanguageCounts {
  quarter: string;
}

/** Count of each lang_class per quarter, oldest first. */
export function languageMix(posts: readonly Post[]): QuarterLanguageMix[] {
  const map = new Map<string, QuarterLanguageMix>();
  for (const p of posts) {
    const q = quarterOf(p.created_at);
    let row = map.get(q);
    if (!row) map.set(q, (row = { quarter: q, arabic: 0, arabizi: 0, latin: 0, none: 0 }));
    row[p.lang_class]++;
  }
  return [...map.values()].sort((a, b) => (a.quarter < b.quarter ? -1 : 1));
}

export interface Rhythm {
  /** Posts per UTC hour, 0–23. */
  hours: number[];
  /** Posts per UTC weekday, Monday = 0. */
  weekdays: number[];
  /** Longest run of consecutive UTC days with at least one post. */
  longestStreak: { days: number; start: string | null; end: string | null };
}

export function rhythm(posts: readonly Post[]): Rhythm {
  const hours = new Array<number>(24).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  const days = new Set<string>();
  for (const p of posts) {
    const d = new Date(p.created_at);
    if (Number.isNaN(d.getTime())) continue;
    hours[d.getUTCHours()]!++;
    weekdays[(d.getUTCDay() + 6) % 7]!++;
    days.add(p.created_at.slice(0, 10));
  }
  const sorted = [...days].sort();
  const dayNumber = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86_400_000;
  let best = { days: 0, start: null as string | null, end: null as string | null };
  let runStart = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && dayNumber(sorted[i]!) - dayNumber(sorted[i - 1]!) !== 1) runStart = i;
    const len = i - runStart + 1;
    if (len > best.days) best = { days: len, start: sorted[runStart]!, end: sorted[i]! };
  }
  return { hours, weekdays, longestStreak: best };
}

export interface WordShift {
  word: string;
  /** Relative frequency in the first year (6 decimals). */
  first: number;
  /** Relative frequency in the last year (6 decimals). */
  last: number;
  /** last - first, rounded to 6 decimals (sorting uses this value). */
  change: number;
}

export interface VocabularyDrift {
  firstYear: number | null;
  lastYear: number | null;
  rising: WordShift[];
  falling: WordShift[];
}

/**
 * Vocabulary drift (spec §7): label-tokenized words, relative frequency in the first vs the
 * last calendar year with posts; words with at least `minCount` occurrences overall.
 */
export function vocabularyDrift(
  posts: readonly Post[],
  options: { top?: number; minCount?: number } = {},
): VocabularyDrift {
  const top = options.top ?? 20;
  const minCount = options.minCount ?? 3;
  const years = posts.map((p) => Number(p.created_at.slice(0, 4))).filter((y) => Number.isFinite(y));
  if (years.length === 0) return { firstYear: null, lastYear: null, rising: [], falling: [] };
  const firstYear = Math.min(...years);
  const lastYear = Math.max(...years);
  if (firstYear === lastYear) return { firstYear, lastYear, rising: [], falling: [] };
  const overall = new Map<string, number>();
  const first = new Map<string, number>();
  const last = new Map<string, number>();
  let firstTotal = 0;
  let lastTotal = 0;
  for (const p of posts) {
    const year = Number(p.created_at.slice(0, 4));
    for (const tok of labelTokens(p.clean_text)) {
      overall.set(tok, (overall.get(tok) ?? 0) + 1);
      if (year === firstYear) {
        first.set(tok, (first.get(tok) ?? 0) + 1);
        firstTotal++;
      } else if (year === lastYear) {
        last.set(tok, (last.get(tok) ?? 0) + 1);
        lastTotal++;
      }
    }
  }
  const shifts: WordShift[] = [];
  for (const [word, count] of overall) {
    if (count < minCount) continue;
    const f = (first.get(word) ?? 0) / Math.max(firstTotal, 1);
    const l = (last.get(word) ?? 0) / Math.max(lastTotal, 1);
    shifts.push({ word, first: round6(f), last: round6(l), change: round6(l - f) });
  }
  const rising = shifts
    .filter((s) => s.change > 0)
    .sort((a, b) => b.change - a.change || compareCodePoints(a.word, b.word))
    .slice(0, top);
  const falling = shifts
    .filter((s) => s.change < 0)
    .sort((a, b) => a.change - b.change || compareCodePoints(a.word, b.word))
    .slice(0, top);
  return { firstYear, lastYear, rising, falling };
}

/**
 * Likes with usable text, cleaned like a post (kind "post"), for embedding with "passage: ".
 * Likes without text or with lang_class "none" are left out.
 */
export function embeddableLikes(likes: readonly Like[]): { indices: number[]; texts: string[]; langClasses: LangClass[] } {
  const indices: number[] = [];
  const texts: string[] = [];
  const langClasses: LangClass[] = [];
  likes.forEach((like, i) => {
    if (!like.full_text) return;
    const clean = cleanText(like.full_text, "post");
    const lc = langClass(clean);
    if (lc === "none") return;
    indices.push(i);
    texts.push(clean);
    langClasses.push(lc);
  });
  return { indices, texts, langClasses };
}

export interface CategoryShare {
  category: number;
  posts: number;
  likes: number;
  postShare: number;
  likeShare: number;
}

/**
 * Likes vs posts (spec §7): share of posts (by primary category) vs share of likes (each like
 * assigned to its nearest centroid, see `nearestCategory`) per category. Entries of -1 are ignored.
 */
export function likesVsPosts(postPrimary: ArrayLike<number>, likeCategories: ArrayLike<number>): CategoryShare[] {
  const posts = new Map<number, number>();
  const likes = new Map<number, number>();
  let postTotal = 0;
  let likeTotal = 0;
  for (let i = 0; i < postPrimary.length; i++) {
    const c = postPrimary[i]!;
    if (c < 0) continue;
    posts.set(c, (posts.get(c) ?? 0) + 1);
    postTotal++;
  }
  for (let i = 0; i < likeCategories.length; i++) {
    const c = likeCategories[i]!;
    if (c < 0) continue;
    likes.set(c, (likes.get(c) ?? 0) + 1);
    likeTotal++;
  }
  const ids = [...new Set([...posts.keys(), ...likes.keys()])].sort((a, b) => a - b);
  return ids.map((category) => {
    const p = posts.get(category) ?? 0;
    const l = likes.get(category) ?? 0;
    return {
      category,
      posts: p,
      likes: l,
      postShare: postTotal > 0 ? p / postTotal : 0,
      likeShare: likeTotal > 0 ? l / likeTotal : 0,
    };
  });
}
