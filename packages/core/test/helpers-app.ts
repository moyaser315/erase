// Fixtures shared by the browse, story and review tests: the Python test_browse_story posts and a fake AI taxonomy.
import { newProject } from "../src/project.ts";
import type { Confidence, PostLabel, ProjectState, Relevance } from "../src/project.ts";
import type { LangClass, Post, PostKind } from "../src/types.ts";
import { makePost } from "./helpers.ts";

export function post(id: string, when: string, text: string, lang: LangClass = "latin", kind: PostKind = "post", likes = 0, extra: Partial<Post> = {}): Post {
  return makePost({ id, created_at: when, text, clean_text: text, lang_class: lang, kind, likes, ...extra });
}

export function label(cat: string, relevance: Relevance | null = null, confidence: Confidence = "high"): PostLabel {
  return { categories: [cat], has_topic: cat !== "No topic", relevance, confidence, source: "llm", error: null };
}

export const POSTS: Post[] = [
  post("1", "2019-01-05T22:30:00Z", "الأهلي كسب النهارده #الأهلي", "arabic", "post", 40),
  post("2", "2019-02-10T10:00:00Z", "yalla ya 3arabi el match bokra", "arabizi", "post", 3),
  post("3", "2019-03-01T01:00:00Z", "exams week, لازم أذاكر", "arabic", "post", 1),
  post("4", "2024-06-01T09:00:00Z", "Shipping a Rust CLI today &amp; it works", "latin", "post", 25),
  post("5", "2024-07-01T09:00:00Z", "Rust ownership finally clicked", "latin", "post", 9),
  post("6", "2024-08-01T09:00:00Z", "RT @techwriter: LLMs are changing tooling", "latin", "repost", 99, { repost_of_handle: "techwriter" }),
  post("7", "2024-09-01T09:00:00Z", "😂😂", "none"),
];

/** Football (0), Programming (1) and the built-in No topic (2), with the labels of the Python tests. */
export function state(): ProjectState {
  const s = newProject({ k: 5 }, new Date(0));
  s.taxonomy = {
    categories: [
      { name: "Football", description: "Matches and clubs", group_ids: [], builtin: false },
      { name: "Programming", description: "Code and tools", group_ids: [], builtin: false },
      { name: "No topic", description: "No real topic", group_ids: [], builtin: true },
    ],
    groups: [],
    provider: "",
    model: "",
  };
  s.labels["1"] = label("Football", "off_topic");
  s.labels["2"] = label("Football", "off_topic");
  s.labels["3"] = label("Football", "borderline");
  s.labels["4"] = label("Programming", "keep");
  s.labels["5"] = label("Programming", "keep");
  s.labels["6"] = label("Programming", "keep");
  s.labels["7"] = label("No topic");
  return s;
}
