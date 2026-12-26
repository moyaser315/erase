import type { Analysis, Post, ProjectState } from "@erase/core";
import { newProject, DEFAULTS } from "@erase/core";
import { syntheticPost } from "../../test/factories.ts";

const TEXTS: Array<{ text: string; lang: Post["lang_class"] }> = [
  { text: "Shipping a new React component library today #react", lang: "latin" },
  { text: "كرة القدم اليوم كانت رائعة والمباراة ممتعة", lang: "arabic" },
  { text: "ana ba7ebb el football gedan el nahar da", lang: "arabizi" },
  { text: "الـ API الجديد بيشتغل على TypeScript و React", lang: "arabic" },
  { text: "Design systems need tokens, not guesses", lang: "latin" },
  { text: "كل سنة وانتم طيبين, happy new year يا شباب", lang: "arabic" },
];

/** Fake posts over several years: English, Arabic, Arabizi and mixed text, with replies and reposts. */
export function fakePosts(count = 240): Post[] {
  const posts: Post[] = [];
  for (let i = 0; i < count; i++) {
    const year = 2019 + Math.floor((i / count) * 6);
    const month = (i * 7) % 12;
    const day = 1 + ((i * 5) % 27);
    const hour = (i * 3) % 24;
    const t = TEXTS[i % TEXTS.length]!;
    posts.push(
      syntheticPost({
        id: String(1_700_000_000_000_000_000n + BigInt(i)),
        created_at: new Date(Date.UTC(year, month, day, hour, 10, 0)).toISOString().replace(".000Z", "Z"),
        kind: i % 9 === 4 ? "repost" : i % 5 === 3 ? "reply" : "post",
        text: t.text,
        clean_text: t.text,
        lang_class: t.lang,
        likes: (i * 37) % 91,
        reposts: (i * 11) % 13,
      }),
    );
  }
  return posts.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
}

export const FAKE_TOPICS = ["Programming", "Football", "مصر والحياة", "Design"] as const;

/** A project with AI labels: topic by the post's text kind, a relevance when `focus` is set. */
export function fakeProject(posts: readonly Post[], options: { focus?: boolean; labeled?: boolean } = {}): ProjectState {
  const project = newProject({ k: DEFAULTS.k_default, account_id: "1", username: "tester", fingerprint: "f", post_count: posts.length });
  if (options.labeled === false) return project;
  project.taxonomy = {
    categories: [
      ...FAKE_TOPICS.map((name) => ({ name, description: `${name} posts`, group_ids: [], builtin: false })),
      { name: "No topic", description: "", group_ids: [], builtin: true },
    ],
    groups: [],
    provider: "fake@local",
    model: "fake",
  };
  if (options.focus) project.llm_focus = "AI and software";
  const relevance = ["keep", "borderline", "off_topic"] as const;
  posts.forEach((p, i) => {
    // Each quarter of the history has a clear main topic (two posts in three), so it reads as eras.
    const main = Math.floor((i / posts.length) * FAKE_TOPICS.length);
    const topic = i % 11 === 0 ? "No topic" : FAKE_TOPICS[i % 3 === 0 ? i % FAKE_TOPICS.length : main]!;
    project.labels[p.id] = {
      categories: [topic],
      has_topic: topic !== "No topic",
      relevance: options.focus ? relevance[i % 3]! : null,
      confidence: "high",
      source: "llm",
      error: null,
    };
  });
  return project;
}

/** Just enough of an analysis for the story: posts, a primary cluster per post and each cluster's top words. */
export function fakeAnalysis(posts: readonly Post[]): Analysis {
  // Like the labels: each third of the history has a clear main group.
  const primary = Int32Array.from(posts.map((_, i) => (i % 7 === 0 ? -1 : i % 3 === 0 ? i % 3 : Math.floor((i / posts.length) * 3))));
  return {
    archive: { posts: [...posts], likes: [], account: null, deleted: [] },
    categorization: { count: 3, primary, labels: [["react", "api"], ["كرة", "القدم"], ["football", "gedan"]] },
  } as unknown as Analysis;
}
