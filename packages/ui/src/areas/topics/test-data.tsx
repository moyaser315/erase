import { RemovalCounter } from "../cleanup/use-removal.tsx";
import { newProject, nullRecord, type Analysis, type Post, type PostLabel, type ProjectState, type Relevance } from "@erase/core";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "../../components/index.ts";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform } from "../../platform/memory.ts";
import { createServices, ServicesProvider, type Services } from "../../state/services.tsx";
import { syntheticPost } from "../../test/factories.ts";
import { TopicPage } from "./TopicPage.tsx";
import { TopicsScreen } from "./TopicsScreen.tsx";

const post = (id: string, when: string, text: string, extra: Partial<Post> = {}): Post =>
  syntheticPost({ id, created_at: when, text, clean_text: text, ...extra });

/** Arabic, Arabizi, mixed and English posts across two topics (Football, Programming) and No topic. */
export const POSTS: Post[] = [
  post("1700000000000000001", "2019-01-05T22:30:00Z", "الأهلي كسب النهارده #الأهلي", { lang_class: "arabic", likes: 40 }),
  post("1700000000000000002", "2019-02-10T10:00:00Z", "yalla ya 3arabi el match bokra", { lang_class: "arabizi", likes: 3 }),
  post("1700000000000000003", "2019-03-01T01:00:00Z", "exams week, لازم أذاكر", { lang_class: "arabic", likes: 1 }),
  post("1700000000000000004", "2024-06-01T09:00:00Z", "Shipping a Rust CLI today &amp; it works", { likes: 25 }),
  post("1700000000000000005", "2024-07-01T09:00:00Z", "Rust ownership finally clicked", { likes: 9, kind: "reply", reply_to_handle: "friend_1" }),
  post("1700000000000000006", "2024-08-01T09:00:00Z", "RT @techwriter: LLMs are changing tooling", { kind: "repost", repost_of_handle: "techwriter", likes: 99 }),
  post("1700000000000000007", "2024-09-01T09:00:00Z", "😂😂", { lang_class: "none" }),
];
export const ID = (n: number): string => `170000000000000000${n}`;

const label = (cat: string, relevance: Relevance | null): PostLabel => ({
  categories: [cat],
  has_topic: cat !== "No topic",
  relevance,
  confidence: "high",
  source: "llm",
  error: null,
});

/** Football (id 0), Programming (1), the built-in No topic (2). */
export function aiProject(): ProjectState {
  const s = newProject({ k: 5, username: "erase_test", post_count: POSTS.length }, new Date(0));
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
  s.labels = nullRecord<PostLabel>();
  s.labels[ID(1)] = label("Football", "off_topic");
  s.labels[ID(2)] = label("Football", "off_topic");
  s.labels[ID(3)] = label("Football", "borderline");
  s.labels[ID(4)] = label("Programming", "keep");
  s.labels[ID(5)] = label("Programming", "keep");
  s.labels[ID(6)] = label("Programming", "keep");
  s.labels[ID(7)] = label("No topic", null);
  return s;
}

/** An analysis with just what the topics screens read: the posts, the cluster per post and its top words. */
export function fakeAnalysis(posts: readonly Post[], primary: readonly number[], labels: string[][]): Analysis {
  return { archive: { posts }, categorization: { primary: Int32Array.from(primary), labels } } as unknown as Analysis;
}

export function clusterProject(): ProjectState {
  return newProject({ k: 2, username: "erase_test", post_count: POSTS.length }, new Date(0));
}

export const CLUSTERS = fakeAnalysis(POSTS, [0, 0, 0, 1, 1, 1, -1], [["الأهلي", "match", "exams"], ["rust", "tooling"]]);

export interface Harness {
  services: Services;
  platform: ReturnType<typeof memoryPlatform>;
}

/** Mounts a topics route with the project and analysis already in the store. */
export function mount(project: ProjectState, analysis: Analysis, path = "/topics"): Harness & ReturnType<typeof render> {
  const platform = memoryPlatform();
  const services = createServices(platform);
  services.app.setState({
    phase: "ready",
    project,
    analysis,
    account: { sourceId: "x", accountId: "1", handle: "erase_test", key: "x-1" },
    summary: null,
  });
  const view = render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <RemovalCounter />
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/topics" element={<TopicsScreen />} />
            <Route path="/topics/:id" element={<TopicPage />} />
          </Routes>
        </MemoryRouter>
        <Toaster />
      </ServicesProvider>
    </PlatformProvider>,
  );
  return { services, platform, ...view };
}
