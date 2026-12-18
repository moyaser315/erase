import { ACCENT, KEEP, LANG_COLORS, PALETTE } from "../../theme/index.ts";
import type { ArchiveSummary } from "../../state/summary.ts";
import { strings } from "./strings.ts";
import type { StoryData } from "./derive.ts";

export interface TileSpec {
  id: string;
  title: string;
  value: string;
  detail?: string;
  color: string;
}

const NIGHT = "#7856FF";
const STREAK = "#FF7A00";

/** The headline tiles from the full analysis. Tiles that don't apply (no trend, one year only) are left out. */
export function buildTiles(data: StoryData): TileSpec[] {
  const h = data.highlights;
  const t = strings.tiles;
  const name = (c: number): string => data.lens.names[c] ?? "";
  const color = (c: number): string => data.colors[c] ?? ACCENT;
  const tiles: TileSpec[] = [
    { id: "years", title: t.years, value: t.yearsValue(h.years_active), detail: t.yearsDetail(h.first_post ?? "-"), color: ACCENT },
    { id: "posts", title: t.posts, value: h.posts.toLocaleString("en-US"), detail: t.postsDetail(h.originals, h.replies, h.reposts), color: PALETTE[1] },
  ];
  if (h.busiest_year !== null) tiles.push({ id: "busiest", title: t.busiest, value: String(h.busiest_year), detail: t.busiestDetail(h.busiest_year_posts), color: PALETTE[3] });
  if (h.top_category !== null) tiles.push({ id: "top", title: t.topTopic, value: name(h.top_category), detail: t.topTopicDetail(h.top_category_share), color: color(h.top_category) });
  if (h.longest_era !== null) {
    const e = h.longest_era;
    tiles.push({ id: "era", title: t.longestEra, value: name(e.category), detail: t.longestEraDetail(e.start, e.end, e.quarters), color: color(e.category) });
  }
  if (h.rising !== null) tiles.push({ id: "rising", title: t.rising, value: name(h.rising.category), detail: t.shift(h.rising.early, h.rising.late), color: color(h.rising.category) });
  if (h.faded !== null) tiles.push({ id: "left", title: t.left, value: name(h.faded.category), detail: t.shift(h.faded.early, h.faded.late), color: color(h.faded.category) });
  tiles.push({ id: "night", title: t.night, value: `${Math.round(h.night_share * 100)}%`, detail: t.nightDetail(h.peak_hour), color: NIGHT });
  if (h.first_year !== null && h.last_year !== null && h.first_year !== h.last_year) {
    tiles.push({ id: "arabic", title: t.arabic, value: t.arabicValue(h.arabic_first, h.arabic_last), detail: t.arabicDetail(h.first_year, h.last_year), color: LANG_COLORS.arabic });
  }
  tiles.push({ id: "streak", title: t.streak, value: t.streakValue(h.longest_streak_days), detail: t.streakDetail, color: STREAK });
  if (data.focus !== null) tiles.push({ id: "fit", title: t.fit, value: data.focus.keep.toLocaleString("en-US"), detail: t.fitDetail(data.focus.borderline, data.focus.off_topic), color: KEEP });
  return tiles;
}

/** The few tiles that need no analysis, from the archive summary alone. */
export function summaryTiles(summary: ArchiveSummary): TileSpec[] {
  const t = strings.tiles;
  const tiles: TileSpec[] = [];
  if (summary.firstYear !== null && summary.lastYear !== null) {
    const years = summary.lastYear - summary.firstYear + 1;
    tiles.push({ id: "years", title: t.years, value: t.yearsValue(years), detail: t.yearsDetail(String(summary.firstYear)), color: ACCENT });
  }
  tiles.push({ id: "posts", title: t.posts, value: summary.postCount.toLocaleString("en-US"), detail: t.postsDetail(summary.originalCount, summary.replyCount, summary.repostCount), color: PALETTE[1] });
  let busiest: [string, number] | null = null;
  for (const [year, n] of Object.entries(summary.postsPerYear)) if (busiest === null || n > busiest[1]) busiest = [year, n];
  if (busiest !== null) tiles.push({ id: "busiest", title: t.busiest, value: busiest[0], detail: t.busiestDetail(busiest[1]), color: PALETTE[3] });
  return tiles;
}
