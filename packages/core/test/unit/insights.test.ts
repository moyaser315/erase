import { describe, expect, it } from "vitest";
import {
  computeEras,
  embeddableLikes,
  languageMix,
  likesVsPosts,
  rhythm,
  vocabularyDrift,
} from "../../src/insights.ts";
import type { Post } from "../../src/types.ts";
import { makePost } from "../helpers.ts";

/** Posts in a quarter: one per category entry, on distinct days. */
function quarterPosts(year: number, quarter: number, categories: number[]): Array<[Post, number]> {
  const month = (quarter - 1) * 3 + 1;
  return categories.map((c, i) => [
    makePost({ created_at: `${year}-${String(month).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}T12:00:00Z` }),
    c,
  ]);
}

function split(rows: Array<[Post, number]>): [Post[], number[]] {
  return [rows.map((r) => r[0]), rows.map((r) => r[1])];
}

describe("computeEras", () => {
  it("needs a clear lead for two quarters; a new clear leader ends the run", () => {
    const [posts, primary] = split([
      ...quarterPosts(2021, 1, [0, 0, 0, 1, 1]), // 0 leads with 60%
      ...quarterPosts(2021, 2, [0, 0, 1, 1, 2]), // tie between 0 and 1 → 0, 40%
      ...quarterPosts(2021, 3, [1, 1]), // fewer than 5 → doesn't qualify
      ...quarterPosts(2021, 4, [1, 1, 1, 1, 0, -1]), // 1 leads (-1 not counted): ends the 0 run
      ...quarterPosts(2022, 1, [0, 0, 0, 0, 0]), // 0 again: ends the one-quarter 1 run, which is dropped
    ]);
    // share counts every counted post in the era's quarters: 5 of 10.
    expect(computeEras(posts, primary)).toEqual([{ start: "2021Q1", end: "2021Q2", category: 0, share: 0.5 }]);
    expect(computeEras(posts, primary, { minQuarters: 1 })).toEqual([
      { start: "2021Q1", end: "2021Q2", category: 0, share: 0.5 },
      { start: "2021Q4", end: "2021Q4", category: 1, share: 0.8 },
      { start: "2022Q1", end: "2022Q1", category: 0, share: 1 },
    ]);
  });

  it("bridges one quarter without a clear lead, and its posts count toward the share", () => {
    const [posts, primary] = split([
      ...quarterPosts(2020, 1, [3, 3, 3, 3, 3]),
      ...quarterPosts(2020, 2, [1]),
      ...quarterPosts(2020, 3, [3, 3, 3, 3, 2]),
    ]);
    expect(computeEras(posts, primary)).toEqual([{ start: "2020Q1", end: "2020Q3", category: 3, share: 0.818182 }]);
  });

  it("ends a run after more empty or unclear quarters than the gap allows", () => {
    const [posts, primary] = split([...quarterPosts(2020, 1, [3, 3, 3, 3, 3]), ...quarterPosts(2020, 4, [3, 3, 3, 3, 3])]);
    expect(computeEras(posts, primary)).toEqual([]); // two empty quarters in between
    expect(computeEras(posts, primary, { maxGap: 2 })).toEqual([{ start: "2020Q1", end: "2020Q4", category: 3, share: 1 }]);
  });

  it("skips quarters where no category has the minimum share", () => {
    const spread = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]; // 0 leads with only 20%
    const [posts, primary] = split([...quarterPosts(2023, 1, spread), ...quarterPosts(2023, 2, spread)]);
    expect(computeEras(posts, primary)).toEqual([]);
    expect(computeEras(posts, primary, { minShare: 0.2 })).toEqual([{ start: "2023Q1", end: "2023Q2", category: 0, share: 0.2 }]);
  });

  it("can count posts without text when asked", () => {
    const [posts, primary] = split([...quarterPosts(2020, 1, [-1, -1, -1, 2, 2]), ...quarterPosts(2020, 2, [-1, -1, -1, 2, 2])]);
    expect(computeEras(posts, primary)).toEqual([]);
    expect(computeEras(posts, primary, { includeNoText: true })).toEqual([
      { start: "2020Q1", end: "2020Q2", category: -1, share: 0.6 },
    ]);
  });

  it("returns nothing without counted posts", () => {
    const [posts, primary] = split(quarterPosts(2020, 1, [-1, -1]));
    expect(computeEras(posts, primary)).toEqual([]);
  });
});

describe("languageMix", () => {
  it("counts lang_class per quarter", () => {
    const posts = [
      makePost({ created_at: "2022-02-01T00:00:00Z", lang_class: "arabic" }),
      makePost({ created_at: "2022-03-31T23:59:59Z", lang_class: "arabizi" }),
      makePost({ created_at: "2022-04-01T00:00:00Z", lang_class: "latin" }),
      makePost({ created_at: "2022-05-01T00:00:00Z", lang_class: "none" }),
    ];
    expect(languageMix(posts)).toEqual([
      { quarter: "2022Q1", arabic: 1, arabizi: 1, latin: 0, none: 0 },
      { quarter: "2022Q2", arabic: 0, arabizi: 0, latin: 1, none: 1 },
    ]);
  });
});

describe("rhythm", () => {
  it("counts UTC hours and weekdays (Monday = 0) and finds the longest streak", () => {
    const r = rhythm(
      [
        "2023-01-01T23:30:00Z", // Sunday
        "2023-01-02T10:00:00Z", // Monday
        "2023-01-02T10:59:00Z",
        "2023-01-03T00:00:00Z",
        "2023-01-05T10:00:00Z",
        "2023-01-31T10:00:00Z",
        "2023-02-01T10:00:00Z",
      ].map((created_at) => makePost({ created_at })),
    );
    expect(r.hours[10]).toBe(5);
    expect(r.hours[23]).toBe(1);
    expect(r.hours[0]).toBe(1);
    // Mon: Jan 2 ×2; Tue: Jan 3, Jan 31; Wed: Feb 1; Thu: Jan 5; Sun: Jan 1.
    expect(r.weekdays).toEqual([2, 2, 1, 1, 0, 0, 1]);
    expect(r.longestStreak).toEqual({ days: 3, start: "2023-01-01", end: "2023-01-03" });
  });
});

describe("vocabularyDrift", () => {
  it("compares the first and last year with posts", () => {
    const posts = [
      makePost({ created_at: "2020-05-01T00:00:00Z", clean_text: "rust rust rust code" }),
      makePost({ created_at: "2021-05-01T00:00:00Z", clean_text: "rust python" }),
      makePost({ created_at: "2022-05-01T00:00:00Z", clean_text: "python python python code" }),
    ];
    const drift = vocabularyDrift(posts);
    expect(drift.firstYear).toBe(2020);
    expect(drift.lastYear).toBe(2022);
    expect(drift.rising).toEqual([{ word: "python", first: 0, last: 0.75, change: 0.75 }]);
    expect(drift.falling).toEqual([{ word: "rust", first: 0.75, last: 0, change: -0.75 }]);
  });

  it("works on Arabic words and returns nothing for a single year", () => {
    const posts = [
      makePost({ created_at: "2019-01-01T00:00:00Z", clean_text: "قهوة قهوة قهوة" }),
      makePost({ created_at: "2024-01-01T00:00:00Z", clean_text: "شاي شاي شاي" }),
    ];
    const drift = vocabularyDrift(posts);
    expect(drift.rising.map((w) => w.word)).toEqual(["شاي"]);
    expect(drift.falling.map((w) => w.word)).toEqual(["قهوة"]);
    expect(vocabularyDrift(posts.slice(0, 1)).rising).toEqual([]);
  });
});

describe("likes vs posts", () => {
  it("picks likes with text and compares shares", () => {
    const { indices, texts } = embeddableLikes([
      { tweet_id: "1", full_text: "Great thread on embeddings https://t.co/a", expanded_url: null },
      { tweet_id: "2", full_text: null, expanded_url: null },
      { tweet_id: "3", full_text: "صباح الخير يا جماعة", expanded_url: null },
      { tweet_id: "4", full_text: "😂😂", expanded_url: null },
    ]);
    expect(indices).toEqual([0, 2]);
    expect(texts).toEqual(["Great thread on embeddings", "صباح الخير يا جماعة"]);
    expect(likesVsPosts([0, 0, 1, -1], [1, 1, 1, 0])).toEqual([
      { category: 0, posts: 2, likes: 1, postShare: 2 / 3, likeShare: 0.25 },
      { category: 1, posts: 1, likes: 3, postShare: 1 / 3, likeShare: 0.75 },
    ]);
  });
});
