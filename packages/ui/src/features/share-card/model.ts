import {
  aiLens,
  applyMerges,
  clusterLens,
  computeEras,
  highlights,
  hourWeekday,
  topicIds,
  type Analysis,
  type CategoryLens,
  type Post,
  type ProjectState,
} from "@erase/core";
import { categoryColor, MUTED } from "../../theme/index.ts";

/**
 * The share card's data. It is built only from counts, shares, years and topic names; it has no
 * field that can hold a post, a post id or another person's handle.
 */
export interface ShareData {
  /** The user's own handle, only when they chose to show it. */
  handle: string | null;
  postCount: number;
  firstYear: number | null;
  lastYear: number | null;
  yearsActive: number;
  eras: ShareEra[];
  topics: ShareTopic[];
  languages: { arabic: number; arabizi: number; latin: number };
  rhythm: { hours: number[]; peakHour: number | null; busiestDay: number | null; days: number[] };
  longestEra: { name: string; color: string; years: string } | null;
  rising: ShareTrend | null;
  leftBehind: ShareTrend | null;
  /** Top topics of the oldest and the newest third of the posts. */
  then: { year: number | null; topics: ShareTopic[] };
  now: { year: number | null; topics: ShareTopic[] };
}

export interface ShareEra {
  name: string;
  color: string;
  startYear: number;
  endYear: number;
  /** First and last quarter, like "2021Q1"; used to size the timeline. */
  start: string;
  end: string;
  quarters: number;
}

export interface ShareTopic {
  name: string;
  color: string;
  /** Share among posts that have a topic, 0 to 1. */
  share: number;
}

export interface ShareTrend {
  name: string;
  color: string;
  from: number;
  to: number;
}

/** What the card is made from: aggregates and names only, taken from the open project and analysis. */
export interface ShareInput {
  posts: readonly Post[];
  lens: CategoryLens;
  handle: string;
  /** UTC offset of the user's clock, in hours. */
  offsetHours: number;
}

const MAX_NAME_CHARS = 32;

/** Keeps a topic name to plain words: no handles, links, hashtags or long digit runs (ids). */
export function safeTopicName(name: string): string {
  const words = name
    .normalize("NFKC")
    .split(/\s+/)
    .filter((w) => w !== "" && !/^[@#]/.test(w) && !/^https?:/i.test(w) && !/\d{6,}/.test(w) && !w.includes("/"))
    .map((w) => w.replace(/[@#]/g, ""));
  const text = words.join(" ").trim();
  if (text === "") return "Other";
  return text.length > MAX_NAME_CHARS ? `${text.slice(0, MAX_NAME_CHARS - 1).trimEnd()}…` : text;
}

function byTime(posts: readonly Post[]): Post[] {
  return [...posts].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
}

function topTopics(posts: readonly Post[], lens: CategoryLens, limit: number): ShareTopic[] {
  const real = new Set(lens.builtin);
  const counts = new Map<number, number>();
  let total = 0;
  for (const p of posts) {
    const c = lens.primary[p.id];
    if (c === undefined || real.has(c)) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
    total++;
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([c, n]) => {
      const name = safeTopicName(lens.names[c] ?? "");
      return { name, color: categoryColor(name), share: total > 0 ? n / total : 0 };
    });
}

/** Builds the card's data. */
export function buildShareData(input: ShareInput): ShareData {
  const posts = byTime(input.posts);
  const { lens } = input;
  const nameOf = (c: number): string => safeTopicName(lens.names[c] ?? "");
  const colorOf = (c: number): string => (lens.builtin.includes(c) ? MUTED : categoryColor(nameOf(c)));
  const ids = topicIds(lens);
  const primary = posts.map((p) => ids[p.id] ?? -1);
  const eras = computeEras(posts, primary);
  const h = highlights(posts, ids, eras, input.offsetHours);

  const grid = hourWeekday(posts, input.offsetHours);
  const hours = new Array<number>(24).fill(0);
  const days = new Array<number>(7).fill(0);
  grid.forEach((row, d) =>
    row.forEach((n, hr) => {
      hours[hr]! += n;
      days[d]! += n;
    }),
  );
  const maxDay = Math.max(...days);

  let arabic = 0;
  let arabizi = 0;
  let latin = 0;
  for (const p of posts) {
    if (p.lang_class === "arabic") arabic++;
    else if (p.lang_class === "arabizi") arabizi++;
    else if (p.lang_class === "latin") latin++;
  }
  const withText = arabic + arabizi + latin || 1;

  const third = Math.floor(posts.length / 3);
  const early = third > 0 ? posts.slice(0, third) : posts;
  const late = third > 0 ? posts.slice(-third) : posts;
  const trend = (t: { category: number; early: number; late: number } | null): ShareTrend | null =>
    t === null ? null : { name: nameOf(t.category), color: colorOf(t.category), from: t.early, to: t.late };

  const shareEras: ShareEra[] = eras.map((e) => ({
    name: nameOf(e.category),
    color: colorOf(e.category),
    startYear: Number(e.start.slice(0, 4)),
    endYear: Number(e.end.slice(0, 4)),
    start: e.start,
    end: e.end,
    quarters: (Number(e.end.slice(0, 4)) - Number(e.start.slice(0, 4))) * 4 + Number(e.end.slice(5)) - Number(e.start.slice(5)) + 1,
  }));
  const longest = h.longest_era;
  const handle = input.handle.trim().replace(/^@/, "");

  return {
    handle: handle === "" ? null : handle,
    postCount: posts.length,
    firstYear: h.first_year,
    lastYear: h.last_year,
    yearsActive: h.years_active,
    eras: shareEras,
    topics: topTopics(posts, lens, 6),
    languages: { arabic: arabic / withText, arabizi: arabizi / withText, latin: latin / withText },
    rhythm: {
      hours,
      days,
      peakHour: h.peak_hour,
      busiestDay: posts.length > 0 && maxDay > 0 ? days.indexOf(maxDay) : null,
    },
    longestEra:
      longest === null
        ? null
        : {
            name: nameOf(longest.category),
            color: colorOf(longest.category),
            years:
              longest.start.slice(0, 4) === longest.end.slice(0, 4)
                ? longest.start.slice(0, 4)
                : `${longest.start.slice(0, 4)}–${longest.end.slice(0, 4)}`,
          },
    rising: trend(h.rising),
    leftBehind: trend(h.faded),
    then: { year: early.length > 0 ? Number(early[0]!.created_at.slice(0, 4)) : null, topics: topTopics(early, lens, 3) },
    now: { year: late.length > 0 ? Number(late[late.length - 1]!.created_at.slice(0, 4)) : null, topics: topTopics(late, lens, 3) },
  };
}

/** The user's clock offset in hours. */
export function localOffsetHours(date: Date = new Date()): number {
  return -date.getTimezoneOffset() / 60;
}

/**
 * Puts the open project and analysis into card input: the AI categories when posts are labeled,
 * else the topic groups with the user's merges and renames. `null` before the analysis ran.
 */
export function shareInputFromState(project: ProjectState | null, analysis: Analysis | null): ShareInput | null {
  if (project === null || analysis === null) return null;
  const posts = analysis.archive.posts;
  let lens: CategoryLens;
  if (project.taxonomy !== null && Object.keys(project.labels).length > 0) {
    lens = aiLens(posts, project);
  } else {
    const cat = analysis.categorization;
    const merged = applyMerges(cat.primary, project.merges);
    const primary: Record<string, number> = {};
    posts.forEach((p, i) => {
      primary[p.id] = merged[i]!;
    });
    const names: Record<string, string> = {};
    cat.labels.forEach((terms, c) => {
      names[c] = project.renames[c] ?? (terms.slice(0, 2).join(" ") || `Topic ${c + 1}`);
    });
    lens = clusterLens(primary, names);
  }
  return { posts, lens, handle: "", offsetHours: localOffsetHours() };
}
