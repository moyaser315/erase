import { describe, expect, it } from "vitest";
import { aiLens, topicIds } from "../../src/browse.ts";
import type { Era } from "../../src/insights.ts";
import { eraTopPost, highlights, hourWeekday, localTime, trends } from "../../src/story.ts";
import { POSTS, post, state } from "../helpers-app.ts";

describe("local time", () => {
  it("uses the offset for the hour and weekday grid", () => {
    const p = post("1", "2024-01-01T23:30:00Z", "late سهرة"); // a Monday in UTC
    expect(hourWeekday([p], 0)[0]![23]).toBe(1);
    const cairo = hourWeekday([p], 2);
    expect(cairo[1]![1]).toBe(1);
    expect(cairo.flat().reduce((a, b) => a + b)).toBe(1);
    expect(localTime("2024-01-01T23:30:00Z", 5.5)).toEqual({ weekday: 1, hour: 5 });
    expect(localTime("2024-01-01T00:10:00Z", -1)).toEqual({ weekday: 6, hour: 23 });
  });
});

describe("trends", () => {
  it("finds the rising and the faded topic", () => {
    const posts = [
      ...Array.from({ length: 9 }, (_, i) => post(String(i), `2019-01-${String(i + 1).padStart(2, "0")}T10:00:00Z`, "x")),
      ...Array.from({ length: 9 }, (_, i) => post(String(100 + i), `2024-01-${String(i + 1).padStart(2, "0")}T10:00:00Z`, "y")),
    ];
    const ids = Object.fromEntries(posts.map((p) => [p.id, p.created_at.startsWith("2019") ? 0 : 1]));
    const { rising, faded } = trends(posts, ids);
    expect(rising).toEqual({ category: 1, early: 0, late: 1 });
    expect(faded).toEqual({ category: 0, early: 1, late: 0 });
  });

  it("needs three posts and five in the larger third", () => {
    expect(trends(POSTS.slice(0, 2), { "1": 0, "2": 0 })).toEqual({ rising: null, faded: null });
    expect(trends(POSTS, topicIds(aiLens(POSTS, state())))).toEqual({ rising: null, faded: null });
  });
});

describe("highlights", () => {
  const s = state();
  const topics = topicIds(aiLens(POSTS, s));
  const eras: Era[] = [
    { start: "2019Q1", end: "2019Q1", category: 0, share: 1 },
    { start: "2024Q2", end: "2024Q3", category: 1, share: 1 },
  ];

  it("summarizes Arabic, Arabizi and English posts", () => {
    const h = highlights(POSTS, topics, eras, 2);
    expect(h).toMatchObject({ posts: 7, reposts: 1, originals: 6, replies: 0, busiest_year: 2024, busiest_year_posts: 4 });
    expect(h).toMatchObject({ first_post: "2019-01-05", last_post: "2024-09-01", years_active: 5.7, top_category: 0, top_category_share: 0.5 });
    expect(h.longest_era).toEqual({ category: 1, start: "2024Q2", end: "2024Q3", quarters: 2 });
    // 22:30 and 01:00 UTC are 00:30 and 03:00 in UTC+2.
    expect(h.night_share).toBe(0.285714);
    expect(h).toMatchObject({ arabic_first: 1, arabic_last: 0, first_year: 2019, last_year: 2024 });
    expect(h.most_liked).toEqual(["1", "4", "5"]); // the repost with 99 likes is not the user's own post
  });

  it("is empty without posts", () => {
    const h = highlights([], {}, [], 0);
    expect(h).toMatchObject({ posts: 0, first_post: null, years_active: 0, busiest_year: null, top_category: null, peak_hour: null, night_share: 0 });
    expect(h.most_liked).toEqual([]);
  });
});

describe("best post of an era", () => {
  const topics = topicIds(aiLens(POSTS, state()));

  it("is the most liked own post inside the era", () => {
    expect(eraTopPost(POSTS, topics, { start: "2024Q2", end: "2024Q3", category: 1, share: 1 })?.id).toBe("4");
    expect(eraTopPost(POSTS, topics, { start: "2030Q1", end: "2030Q1", category: 1, share: 1 })).toBeNull();
  });
});
