/** All user-visible text of the story area. Keep every string here so an Arabic interface can be added later. */
const number = (n: number): string => n.toLocaleString("en-US");
const percent = (x: number): string => `${Math.round(x * 100)}%`;

export const strings = {
  title: "Your story",
  subtitle: "Your history on X in numbers, eras and the posts that mattered.",
  shareButton: "Share my story",
  loading: "Reading your posts. Your story fills in as soon as they are understood.",
  noArchiveTitle: "Open an archive to see your story",
  noArchiveDescription: "Your story appears here once you have opened your X archive.",
  noArchiveAction: "Open my archive",
  noPostsTitle: "No posts to show yet",
  noPostsDescription: "This archive has no posts of your own, so there is no story to tell.",
  lensClusters: "Topics here are groups found in the posts themselves, so they are rougher than AI topics.",
  lensAi: "Topics come from the AI labels.",
  tiles: {
    years: "On X for",
    yearsValue: (years: number) => `${years} ${years === 1 ? "year" : "years"}`,
    yearsDetail: (since: string) => `since ${since}`,
    posts: "Posts",
    postsDetail: (originals: number, replies: number, reposts: number) =>
      `${number(originals)} posts · ${number(replies)} replies · ${number(reposts)} reposts`,
    busiest: "Busiest year",
    busiestDetail: (posts: number) => `${number(posts)} posts`,
    topTopic: "Your #1 topic",
    topTopicDetail: (share: number) => `${percent(share)} of posts with a topic`,
    longestEra: "Longest era",
    longestEraDetail: (start: string, end: string, quarters: number) => `${start} – ${end} · ${quarters} ${quarters === 1 ? "quarter" : "quarters"}`,
    rising: "Rising",
    left: "Left behind",
    shift: (early: number, late: number) => `${percent(early)} → ${percent(late)} of your posts`,
    night: "Night owl",
    nightDetail: (peakHour: number | null) =>
      peakHour === null ? "posted between midnight and 5 am" : `posted midnight–5 am · busiest hour ${hourLabel(peakHour)}`,
    arabic: "Arabic",
    arabicValue: (first: number, last: number) => `${percent(first)} → ${percent(last)}`,
    arabicDetail: (firstYear: number, lastYear: number) => `of posts with text, ${firstYear} vs ${lastYear}`,
    streak: "Longest streak",
    streakValue: (days: number) => `${number(days)} ${days === 1 ? "day" : "days"}`,
    streakDetail: "in a row with a post",
    fit: "Fits your focus",
    fitDetail: (borderline: number, off: number) => `${number(borderline)} borderline · ${number(off)} off topic`,
  },
  timeZoneNote: (zone: string) => `Times of day use your computer's time zone (${zone}).`,
  eras: {
    title: "Your eras",
    description: "An era is a run of quarters where one topic led your posts. Posts with no clear topic are left out.",
    empty: "There are not enough posts in each quarter to find eras yet.",
    tooltip: (name: string, start: string, end: string, share: number) => `${name}<br/>${start} – ${end}<br/>${percent(share)} of those posts`,
    summary: (count: number, topics: number, first: string, last: string) =>
      `Timeline of ${count} eras across ${topics} topics, from ${first} to ${last}.`,
  },
  chapters: {
    title: "Your story in chapters",
    description: "Your longest eras, each with the post people liked most.",
    chapterTitle: (n: number) => `Chapter ${n}`,
    when: (start: string, end: string, quarters: number) => `${start} – ${end} · ${quarters} ${quarters === 1 ? "quarter" : "quarters"}`,
    share: (share: number) => `${percent(share)} of your posts then`,
    noPost: "No standout post in this era.",
  },
  charts: {
    topics: {
      title: "What you post about",
      posts: "posts",
      summary: (topics: number, top: string, share: number) => `${topics} topics. ${top} is the biggest with ${percent(share)} of your posts.`,
    },
    kinds: {
      title: "Posts, replies and reposts",
      posts: "Posts",
      replies: "Replies",
      reposts: "Reposts",
      summary: (originals: number, replies: number, reposts: number) =>
        `${number(originals)} posts, ${number(replies)} replies and ${number(reposts)} reposts.`,
    },
    focus: {
      title: (focus: string) => (focus ? `Fit with your focus: ${focus.length > 40 ? `${focus.slice(0, 39)}…` : focus}` : "Fit with your focus"),
      keep: "Fits",
      borderline: "Borderline",
      off_topic: "Off topic",
      summary: (keep: number, borderline: number, off: number) =>
        `${number(keep)} posts fit your focus, ${number(borderline)} are borderline and ${number(off)} are off topic.`,
    },
    perYear: {
      title: "Posts per year, by topic",
      summary: (first: number, last: number, busiest: number) => `Posts per year from ${first} to ${last}, split by topic. ${busiest} was the busiest year.`,
    },
    heatmap: {
      title: "When you post",
      weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      tooltip: (weekday: string, hour: string, posts: number) => `${weekday}, ${hour}: ${number(posts)} posts`,
      summary: (weekday: string, hour: string) => `Posts by weekday and hour of day. Your busiest time is ${weekday} around ${hour}.`,
    },
    languages: {
      title: "Languages over time",
      arabic: "Arabic",
      arabizi: "Arabizi",
      latin: "Other (Latin script)",
      summary: (first: number, last: number) => `Share of Arabic, Arabizi and other posts per quarter. Arabic went from ${percent(first)} to ${percent(last)}.`,
    },
    words: {
      title: "Words you picked up and dropped",
      up: "Picked up",
      down: "Dropped",
      description: (first: number, last: number) => `Compared with ${first}, your first year, these words changed most by ${last}. Numbers are uses per 1,000 words.`,
      none: "Not enough years of posts to compare words.",
      count: (n: number) => `${n}`,
    },
  },
  liked: {
    title: "Your most liked posts",
  },
} as const;

export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h < 12 ? "am" : "pm";
  return `${h % 12 === 0 ? 12 : h % 12} ${suffix}`;
}
