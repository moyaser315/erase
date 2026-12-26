import type { EChartsCoreOption } from "echarts/core";
import { ACCENT, LANG_COLORS, MUTED, PALETTE, RELEVANCE_COLORS } from "../../theme/index.ts";
import { hourLabel, strings } from "./strings.ts";
import type { StoryData } from "./derive.ts";

/** Colors of the surrounding page, so charts follow light and dark. */
export interface ChartTheme {
  dark: boolean;
  fg: string;
  muted: string;
  line: string;
  surface: string;
  bg: string;
}

export const LIGHT_THEME: ChartTheme = { dark: false, fg: "#0f1419", muted: "#536471", line: "#cfd9de", surface: "#f7f9f9", bg: "#ffffff" };
export const DARK_THEME: ChartTheme = { dark: true, fg: "#e7e9ea", muted: "#8b98a5", line: "#2f3336", surface: "#16181c", bg: "#000000" };

const FONT = "Inter Variable, IBM Plex Sans Arabic, Noto Sans Arabic, system-ui, sans-serif";
const fmt = (n: number): string => n.toLocaleString("en-US");

function base(t: ChartTheme): Record<string, unknown> {
  return {
    backgroundColor: "transparent",
    textStyle: { fontFamily: FONT, color: t.fg },
    animationDuration: 400,
    tooltip: {
      backgroundColor: t.surface,
      borderColor: t.line,
      textStyle: { color: t.fg, fontFamily: FONT },
      extraCssText: "border-radius:10px;",
    },
  };
}

export interface ChartSpec {
  option: EChartsCoreOption;
  /** Height in px. */
  height: number;
  /** One sentence for screen readers. */
  summary: string;
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function topicBars(data: StoryData, t: ChartTheme): ChartSpec | null {
  const rows = data.topics;
  if (rows.length === 0) return null;
  const top = data.topics.find((r) => !r.builtin) ?? rows[0]!;
  return {
    height: Math.max(260, 34 * rows.length + 40),
    summary: strings.charts.topics.summary(rows.filter((r) => !r.builtin).length, top.name, top.share),
    option: {
      ...base(t),
      grid: { left: 8, right: 64, top: 8, bottom: 8, containLabel: true },
      tooltip: { ...(base(t).tooltip as object), trigger: "item", formatter: (p: { name: string; value: number }) => `${escapeHtml(p.name)}: ${fmt(p.value)} ${strings.charts.topics.posts}` },
      xAxis: { type: "value", axisLabel: { show: false }, splitLine: { show: false } },
      yAxis: {
        type: "category",
        inverse: true,
        data: rows.map((r) => r.name),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: t.line } },
        axisLabel: { color: t.fg, fontSize: 13, interval: 0 },
      },
      series: [
        {
          type: "bar",
          barWidth: 18,
          data: rows.map((r) => ({ value: r.count, itemStyle: { color: r.color, borderRadius: [0, 6, 6, 0] } })),
          label: { show: true, position: "right", color: t.muted, formatter: (p: { dataIndex: number }) => `${Math.round(rows[p.dataIndex]!.share * 100)}%` },
        },
      ],
    },
  };
}

function donut(slices: Array<{ name: string; value: number; color: string }>, t: ChartTheme): EChartsCoreOption {
  return {
    ...base(t),
    tooltip: { ...(base(t).tooltip as object), trigger: "item", formatter: (p: { name: string; value: number; percent: number }) => `${escapeHtml(p.name)}: ${fmt(p.value)} (${Math.round(p.percent)}%)` },
    legend: { bottom: 0, textStyle: { color: t.fg }, icon: "circle", itemGap: 18 },
    series: [
      {
        type: "pie",
        radius: ["46%", "76%"],
        center: ["50%", "44%"],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: t.surface, borderWidth: 3, borderRadius: 6 },
        label: { show: true, position: "inside", formatter: (p: { percent: number }) => `${Math.round(p.percent)}%`, color: "#ffffff", fontWeight: 700, fontSize: 12 },
        labelLine: { show: false },
        data: slices.filter((s) => s.value > 0).map((s) => ({ name: s.name, value: s.value, itemStyle: { color: s.color } })),
      },
    ],
  };
}

export function kindsDonut(data: StoryData, t: ChartTheme): ChartSpec {
  const h = data.highlights;
  const k = strings.charts.kinds;
  return {
    height: 320,
    summary: k.summary(h.originals, h.replies, h.reposts),
    option: donut(
      [
        { name: k.posts, value: h.originals, color: ACCENT },
        { name: k.replies, value: h.replies, color: PALETTE[2] },
        { name: k.reposts, value: h.reposts, color: PALETTE[3] },
      ],
      t,
    ),
  };
}

export function focusDonut(data: StoryData, t: ChartTheme): ChartSpec | null {
  const f = data.focus;
  if (f === null) return null;
  const c = strings.charts.focus;
  return {
    height: 320,
    summary: c.summary(f.keep, f.borderline, f.off_topic),
    option: donut(
      [
        { name: c.keep, value: f.keep, color: RELEVANCE_COLORS.keep },
        { name: c.borderline, value: f.borderline, color: RELEVANCE_COLORS.borderline },
        { name: c.off_topic, value: f.off_topic, color: RELEVANCE_COLORS.off_topic },
      ],
      t,
    ),
  };
}

export function perYearChart(data: StoryData, t: ChartTheme): ChartSpec | null {
  if (data.years.length === 0) return null;
  const totals = data.years.map((_, i) => data.perYear.reduce((sum, row) => sum + row.counts[i]!, 0));
  const busiest = data.years[totals.indexOf(Math.max(...totals))]!;
  return {
    height: 380,
    summary: strings.charts.perYear.summary(data.years[0]!, data.years[data.years.length - 1]!, busiest),
    option: {
      ...base(t),
      grid: { left: 8, right: 16, top: 16, bottom: 64, containLabel: true },
      tooltip: { ...(base(t).tooltip as object), trigger: "axis", axisPointer: { type: "shadow" }, formatter: (items: Array<{ seriesName: string; value: number; marker: string; axisValue: string }>) => {
        const rows = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
        return `<b>${escapeHtml(String(items[0]?.axisValue ?? ""))}</b><br/>${rows.map((i) => `${i.marker} ${escapeHtml(i.seriesName)}: ${fmt(i.value)}`).join("<br/>")}`;
      } },
      legend: { type: "scroll", bottom: 0, textStyle: { color: t.fg }, icon: "roundRect", pageIconColor: t.fg, pageTextStyle: { color: t.muted } },
      xAxis: { type: "category", data: data.years.map(String), axisLabel: { color: t.muted }, axisLine: { lineStyle: { color: t.line } }, axisTick: { show: false } },
      yAxis: { type: "value", axisLabel: { color: t.muted }, splitLine: { lineStyle: { color: t.line } } },
      series: data.perYear.map((row) => ({
        name: row.topic.name,
        type: "bar",
        stack: "all",
        data: row.counts,
        itemStyle: { color: row.topic.color, borderColor: t.surface, borderWidth: 0.5 },
        emphasis: { focus: "series" },
      })),
    },
  };
}

export function heatmapChart(data: StoryData, t: ChartTheme): ChartSpec {
  const c = strings.charts.heatmap;
  const cells: Array<[number, number, number]> = [];
  let best = { weekday: 0, hour: 0, n: -1 };
  data.heat.forEach((row, weekday) =>
    row.forEach((n, hour) => {
      cells.push([hour, weekday, n]);
      if (n > best.n) best = { weekday, hour, n };
    }),
  );
  const max = Math.max(1, best.n);
  return {
    height: 340,
    summary: c.summary(c.weekdays[best.weekday]!, hourLabel(best.hour)),
    option: {
      ...base(t),
      grid: { left: 8, right: 16, top: 8, bottom: 56, containLabel: true },
      tooltip: { ...(base(t).tooltip as object), trigger: "item", formatter: (p: { value: [number, number, number] }) => c.tooltip(c.weekdays[p.value[1]]!, hourLabel(p.value[0]), p.value[2]) },
      xAxis: { type: "category", data: Array.from({ length: 24 }, (_, h) => (h % 3 === 0 ? hourLabel(h) : "")), axisLabel: { color: t.muted, interval: 0 }, axisLine: { show: false }, axisTick: { show: false }, splitArea: { show: false } },
      yAxis: { type: "category", inverse: true, data: [...c.weekdays], axisLabel: { color: t.fg }, axisLine: { show: false }, axisTick: { show: false } },
      visualMap: {
        min: 0,
        max,
        calculable: false,
        orient: "horizontal",
        left: "center",
        bottom: 0,
        itemWidth: 14,
        itemHeight: 140,
        text: ["more", "fewer"],
        textStyle: { color: t.muted },
        inRange: { color: [t.dark ? "#25253a" : "#ecebfd", ACCENT, t.dark ? "#b4b0ff" : "#2a2494"] },
      },
      series: [{ type: "heatmap", data: cells, itemStyle: { borderColor: t.bg, borderWidth: 3, borderRadius: 4 }, emphasis: { itemStyle: { borderColor: t.fg } } }],
    },
  };
}

export function languagesChart(data: StoryData, t: ChartTheme): ChartSpec | null {
  const rows = data.languages.filter((r) => r.arabic + r.arabizi + r.latin > 0);
  if (rows.length === 0) return null;
  const c = strings.charts.languages;
  const share = (r: (typeof rows)[number], key: "arabic" | "arabizi" | "latin"): number => {
    const sum = r.arabic + r.arabizi + r.latin;
    return sum === 0 ? 0 : r[key] / sum;
  };
  const series = ([
    ["arabic", c.arabic, LANG_COLORS.arabic],
    ["arabizi", c.arabizi, LANG_COLORS.arabizi],
    ["latin", c.latin, LANG_COLORS.latin],
  ] as const).map(([key, name, color]) => ({
    name,
    type: "line",
    stack: "share",
    smooth: 0.2,
    showSymbol: false,
    color,
    itemStyle: { color },
    lineStyle: { width: 1, color },
    areaStyle: { color, opacity: 0.85 },
    emphasis: { focus: "series" },
    data: rows.map((r) => Math.round(share(r, key) * 1000) / 10),
  }));
  const firstArabic = share(rows[0]!, "arabic") + share(rows[0]!, "arabizi");
  const lastArabic = share(rows[rows.length - 1]!, "arabic") + share(rows[rows.length - 1]!, "arabizi");
  return {
    height: 340,
    summary: c.summary(firstArabic, lastArabic),
    option: {
      ...base(t),
      grid: { left: 8, right: 16, top: 16, bottom: 48, containLabel: true },
      tooltip: { ...(base(t).tooltip as object), trigger: "axis", valueFormatter: (v: number) => `${v}%` },
      legend: { bottom: 0, textStyle: { color: t.fg }, icon: "roundRect" },
      xAxis: { type: "category", boundaryGap: false, data: rows.map((r) => r.quarter), axisLabel: { color: t.muted, hideOverlap: true }, axisLine: { lineStyle: { color: t.line } }, axisTick: { show: false } },
      yAxis: { type: "value", min: 0, max: 100, axisLabel: { color: t.muted, formatter: "{value}%" }, splitLine: { lineStyle: { color: t.line } } },
      series,
    },
  };
}

/** `2021Q3` to a UTC time, at the start (or the end) of the quarter. */
export function quarterTime(q: string, end = false): number {
  const year = Number(q.slice(0, 4));
  const quarter = Number(q.slice(5));
  return Date.UTC(year, (quarter - 1 + (end ? 1 : 0)) * 3, 1);
}

export function erasChart(data: StoryData, t: ChartTheme): ChartSpec | null {
  const eras = data.eras;
  if (eras.length === 0) return null;
  const lanes = [...new Set(eras.map((e) => e.category))];
  const e = strings.eras;
  const items = eras.map((era) => ({
    name: data.lens.names[era.category] ?? "",
    value: [lanes.indexOf(era.category), quarterTime(era.start), quarterTime(era.end, true), era.share, era.start, era.end],
    itemStyle: { color: data.colors[era.category] },
  }));
  const first = eras[0]!.start;
  const last = eras[eras.length - 1]!.end;
  return {
    height: Math.max(200, 44 * lanes.length + 56),
    summary: e.summary(eras.length, lanes.length, first, last),
    option: {
      ...base(t),
      grid: { left: 8, right: 24, top: 8, bottom: 32, containLabel: true },
      tooltip: {
        ...(base(t).tooltip as object),
        trigger: "item",
        formatter: (p: { name: string; value: [number, number, number, number, string, string] }) => e.tooltip(escapeHtml(p.name), p.value[4], p.value[5], p.value[3]),
      },
      xAxis: { type: "time", minInterval: 365 * 86_400_000, axisLabel: { color: t.muted, hideOverlap: true, formatter: "{yyyy}" }, axisLine: { lineStyle: { color: t.line } }, splitLine: { lineStyle: { color: t.line, type: "dashed" } } },
      yAxis: {
        type: "category",
        inverse: true,
        data: lanes.map((c) => data.lens.names[c] ?? ""),
        axisLabel: { color: t.fg, fontSize: 13, interval: 0 },
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: true, lineStyle: { color: t.line, opacity: 0.5 } },
      },
      series: [
        {
          type: "custom",
          encode: { x: [1, 2], y: 0 },
          data: items,
          renderItem: (_params: unknown, api: { value(i: number): number; coord(v: [number, number]): [number, number]; size(v: [number, number]): [number, number]; visual(name: string): string }) => {
            const lane = api.value(0);
            const start = api.coord([api.value(1), lane]);
            const end = api.coord([api.value(2), lane]);
            const height = Math.min(26, api.size([0, 1])[1] * 0.62);
            return {
              type: "rect",
              shape: { x: start[0], y: start[1] - height / 2, width: Math.max(4, end[0] - start[0] - 1), height, r: 6 },
              style: { fill: api.visual("color") },
            };
          },
        },
      ],
    },
  };
}

export function wordsChart(words: Array<{ word: string; change: number }>, color: string, t: ChartTheme): ChartSpec | null {
  if (words.length === 0) return null;
  const perThousand = words.map((w) => Math.round(Math.abs(w.change) * 10000) / 10);
  return {
    height: Math.max(180, 30 * words.length + 24),
    summary: words.map((w) => w.word).slice(0, 5).join(", "),
    option: {
      ...base(t),
      grid: { left: 8, right: 48, top: 4, bottom: 4, containLabel: true },
      tooltip: { ...(base(t).tooltip as object), trigger: "item", formatter: (p: { name: string; value: number }) => `${escapeHtml(p.name)}: ${p.value} per 1,000 words` },
      xAxis: { type: "value", show: false },
      yAxis: { type: "category", inverse: true, data: words.map((w) => w.word), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: t.fg, fontSize: 13, interval: 0 } },
      series: [{ type: "bar", barWidth: 14, data: perThousand.map((v) => ({ value: v, itemStyle: { color, borderRadius: [0, 6, 6, 0] } })), label: { show: true, position: "right", color: t.muted } }],
    },
  };
}

export { MUTED };
