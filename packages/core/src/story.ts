// Story: headline numbers, trends, local-time rhythm and the best post of each era.
// Port of `services/story_service.py` (contracts: "Browse, story and review").
import type { Era } from "./insights.ts";
import { rhythm } from "./insights.ts";
import type { Post } from "./types.ts";
import { quarterOf, round6 } from "./util.ts";

const TOP_LIKED = 3;
const TREND_MIN_POSTS = 5;
const HOUR_MS = 3_600_000;

/** A category's share early on vs lately. */
export interface TopicTrend {
  category: number;
  /** Share among topic posts in the oldest third, 0 to 1. */
  early: number;
  /** Share among topic posts in the newest third, 0 to 1. */
  late: number;
}

/** The longest era. */
export interface EraSpan {
  category: number;
  /** First quarter, like 2021Q1. */
  start: string;
  end: string;
  /** Quarters from start to end, inclusive. */
  quarters: number;
}

/** The headline numbers of the Insights screen. */
export interface StoryHighlights {
  posts: number;
  originals: number;
  replies: number;
  reposts: number;
  /** YYYY-MM-DD, null without posts. */
  first_post: string | null;
  last_post: string | null;
  /** Years from the first to the latest post, one decimal. */
  years_active: number;
  busiest_year: number | null;
  busiest_year_posts: number;
  /** Category with the most posts, built-ins excluded. */
  top_category: number | null;
  /** Its share among topic posts, 0 to 1. */
  top_category_share: number;
  longest_era: EraSpan | null;
  rising: TopicTrend | null;
  faded: TopicTrend | null;
  /** Share of posts from midnight to 4:59, local time. */
  night_share: number;
  /** Local hour with the most posts. */
  peak_hour: number | null;
  /** Arabic and Arabizi share of posts with text, first year. */
  arabic_first: number;
  arabic_last: number;
  first_year: number | null;
  last_year: number | null;
  /** Longest run of days with a post, UTC. */
  longest_streak_days: number;
  /** Ids of the most liked own posts, most liked first. */
  most_liked: string[];
}

/** A post's UTC time shifted by the user's offset: weekday (Monday = 0) and hour. */
export function localTime(iso: string, offsetHours: number): { weekday: number; hour: number } {
  const d = new Date(Date.parse(iso) + Math.round(offsetHours * HOUR_MS));
  return { weekday: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours() };
}

/** Posts per local weekday (Monday first) and hour: 7 rows of 24. */
export function hourWeekday(posts: readonly Post[], offsetHours: number): number[][] {
  const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const p of posts) {
    const { weekday, hour } = localTime(p.created_at, offsetHours);
    grid[weekday]![hour]!++;
  }
  return grid;
}

function count<T>(items: Iterable<T>): Map<T, number> {
  const m = new Map<T, number>();
  for (const x of items) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
}

/**
 * The category that grew most and the one that shrank most between the oldest and newest third
 * of topic posts. A category needs at least 5 posts in the larger third.
 * @param topicIds category per post id, -1 for posts with no real topic
 */
export function trends(
  posts: readonly Post[],
  topicIds: Readonly<Record<string, number>>,
): { rising: TopicTrend | null; faded: TopicTrend | null } {
  const topical = posts.filter((p) => (topicIds[p.id] ?? -1) >= 0);
  const n = Math.floor(topical.length / 3);
  if (n === 0) return { rising: null, faded: null };
  const early = count(topical.slice(0, n).map((p) => topicIds[p.id]!));
  const late = count(topical.slice(-n).map((p) => topicIds[p.id]!));
  const all = [...new Set([...early.keys(), ...late.keys()])].sort((a, b) => a - b);
  const found: TopicTrend[] = [];
  for (const c of all) {
    const e = early.get(c) ?? 0;
    const l = late.get(c) ?? 0;
    if (Math.max(e, l) >= TREND_MIN_POSTS) found.push({ category: c, early: round6(e / n), late: round6(l / n) });
  }
  let rising: TopicTrend | null = null;
  let faded: TopicTrend | null = null;
  for (const t of found) {
    if (t.late > t.early && (rising === null || t.late - t.early > rising.late - rising.early)) rising = t;
    if (t.early > t.late && (faded === null || t.early - t.late > faded.early - faded.late)) faded = t;
  }
  return { rising, faded };
}

const quarterKey = (q: string) => Number(q.slice(0, 4)) * 4 + Number(q.slice(5));

/** The most liked own post of the era's category inside the era's quarters; the first one on a tie. */
export function eraTopPost(posts: readonly Post[], topicIds: Readonly<Record<string, number>>, era: Era): Post | null {
  const start = quarterKey(era.start);
  const end = quarterKey(era.end);
  let best: Post | null = null;
  for (const p of posts) {
    if (topicIds[p.id] !== era.category || p.kind === "repost") continue;
    const q = quarterKey(quarterOf(p.created_at));
    if (q < start || q > end) continue;
    if (best === null || p.likes > best.likes) best = p;
  }
  return best;
}

function longestEra(eras: readonly Era[]): EraSpan | null {
  let best: EraSpan | null = null;
  for (const e of eras) {
    const quarters = quarterKey(e.end) - quarterKey(e.start) + 1;
    if (best === null || quarters > best.quarters) best = { category: e.category, start: e.start, end: e.end, quarters };
  }
  return best;
}

function arabicShare(posts: readonly Post[], year: number | null): number {
  if (year === null) return 0;
  let arabic = 0;
  let total = 0;
  for (const p of posts) {
    if (!p.created_at.startsWith(String(year)) || p.lang_class === "none") continue;
    total++;
    if (p.lang_class === "arabic" || p.lang_class === "arabizi") arabic++;
  }
  return total > 0 ? round6(arabic / total) : 0;
}

const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000;

/**
 * Headline numbers. `posts` are sorted by time. `topicIds` holds -1 for posts with no real topic
 * (`topicIds(lens)` in browse). `offsetHours` is the user's UTC offset, like 2 or 5.5.
 */
export function highlights(
  posts: readonly Post[],
  topicIds: Readonly<Record<string, number>>,
  eras: readonly Era[],
  offsetHours: number,
): StoryHighlights {
  const kinds = count(posts.map((p) => p.kind));
  const years = count(posts.map((p) => p.created_at.slice(0, 4)));
  let busiest: string | null = null;
  for (const [y, n] of years) if (busiest === null || n > years.get(busiest)! || (n === years.get(busiest) && y < busiest)) busiest = y;
  const topic = count(Object.values(topicIds).filter((c) => c >= 0));
  let top: number | null = null;
  for (const [c, n] of topic) if (top === null || n > topic.get(top)! || (n === topic.get(top) && c < top)) top = c;
  const nTopic = [...topic.values()].reduce((a, b) => a + b, 0);
  const { rising, faded } = trends(posts, topicIds);
  const hours = count(posts.map((p) => localTime(p.created_at, offsetHours).hour));
  let peak: number | null = null;
  for (const [h, n] of hours) if (peak === null || n > hours.get(peak)! || (n === hours.get(peak) && h < peak)) peak = h;
  const first = posts.length > 0 ? posts[0]!.created_at.slice(0, 10) : null;
  const last = posts.length > 0 ? posts[posts.length - 1]!.created_at.slice(0, 10) : null;
  const spanDays = first !== null && last !== null ? dayNumber(last) - dayNumber(first) : 0;
  const firstYear = first !== null ? Number(first.slice(0, 4)) : null;
  const lastYear = last !== null ? Number(last.slice(0, 4)) : null;
  const night = [0, 1, 2, 3, 4].reduce((sum, h) => sum + (hours.get(h) ?? 0), 0);
  const own = posts.filter((p) => p.kind !== "repost");
  const liked = [...own]
    .sort((a, b) => b.likes - a.likes || b.reposts - a.reposts || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
    .slice(0, TOP_LIKED)
    .filter((p) => p.likes > 0);
  return {
    posts: posts.length,
    originals: kinds.get("post") ?? 0,
    replies: kinds.get("reply") ?? 0,
    reposts: kinds.get("repost") ?? 0,
    first_post: first,
    last_post: last,
    years_active: Math.round((spanDays / 365.25) * 10) / 10,
    busiest_year: busiest !== null ? Number(busiest) : null,
    busiest_year_posts: busiest !== null ? years.get(busiest)! : 0,
    top_category: top,
    top_category_share: top !== null ? round6(topic.get(top)! / nTopic) : 0,
    longest_era: longestEra(eras),
    rising,
    faded,
    night_share: posts.length > 0 ? round6(night / posts.length) : 0,
    peak_hour: peak,
    arabic_first: arabicShare(posts, firstYear),
    arabic_last: arabicShare(posts, lastYear),
    first_year: firstYear,
    last_year: lastYear,
    longest_streak_days: rhythm(posts).longestStreak.days,
    most_liked: liked.map((p) => p.id),
  };
}
