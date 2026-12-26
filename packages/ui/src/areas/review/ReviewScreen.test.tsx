import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newProject, nullRecord, type Analysis, type Mark, type Post, type PostLabel } from "@erase/core";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform } from "../../platform/memory.ts";
import { createServices, ServicesProvider, resetAreaStores } from "../../state/index.ts";
import { syntheticPost } from "../../test/factories.ts";
import { ReviewScreen } from "./ReviewScreen.tsx";

const taxonomy = {
  categories: [{ name: "Tech", description: "", group_ids: [], builtin: false }],
  groups: [],
  provider: "x",
  model: "m",
};

function borderline(): PostLabel {
  return { categories: ["Tech"], has_topic: true, relevance: "borderline", confidence: "high", source: "llm", error: null };
}

function setup(posts: Post[], opts: { taxonomy?: boolean; marks?: Record<string, Mark>; labelled?: boolean; sure?: boolean } = {}) {
  const platform = memoryPlatform();
  const services = createServices(platform);
  const project = newProject({ k: 5, username: "erase_test" });
  if (opts.taxonomy !== false) {
    project.taxonomy = taxonomy;
    project.labels = nullRecord<PostLabel>();
    if (opts.labelled !== false) for (const p of posts) project.labels[p.id] = opts.sure ? { ...borderline(), relevance: "keep" } : borderline();
  }
  project.post_marks = Object.assign(nullRecord<Mark>(), opts.marks ?? {});
  services.app.setState({
    phase: "ready",
    project,
    account: { sourceId: "x", accountId: "1", handle: "erase_test", key: "x-1" },
    analysis: { archive: { posts } } as unknown as Analysis,
  });
  render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <MemoryRouter initialEntries={["/review"]}>
          <Routes>
            <Route path="/review" element={<ReviewScreen />} />
            <Route path="/cleanup" element={<div>cleanup page</div>} />
            <Route path="/topics" element={<div>topics page</div>} />
          </Routes>
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
  const marks = () => ({ ...services.app.getState().project!.post_marks });
  return { services, platform, marks };
}

const POSTS = [
  syntheticPost({ id: "11", text: "first post", likes: 30 }),
  syntheticPost({ id: "12", text: "second post", likes: 20 }),
  syntheticPost({ id: "13", text: "third post", likes: 10 }),
];

const key = (k: string) => act(() => void fireEvent.keyDown(window, { key: k }));
const shown = () => screen.getByTestId("post-text").textContent;

function motion(reduce: boolean): void {
  window.matchMedia = ((query: string) => ({ matches: reduce && query.includes("reduce"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  resetAreaStores();
  motion(true);
});

describe("Review screen", () => {
  it("shows the most impactful post first with a plain reason and progress", () => {
    setup(POSTS);
    expect(shown()).toBe("first post");
    expect(screen.getByTestId("review-progress")).toHaveTextContent("1 of 3");
    expect(screen.getByTestId("review-reason")).toHaveTextContent("Fits your focus: borderline");
  });

  it("sets the sidebar badge to the number left", () => {
    const { services } = setup(POSTS);
    expect(services.shell.getState().badges.review).toBe(3);
    key("ArrowRight");
    expect(services.shell.getState().badges.review).toBe(2);
  });

  it("← deletes and → keeps, saving each decision in the project", () => {
    const { marks } = setup(POSTS);
    key("ArrowLeft");
    expect(marks()).toEqual({ "11": "delete" });
    expect(shown()).toBe("second post");
    expect(screen.getByTestId("review-progress")).toHaveTextContent("2 of 3");
    key("ArrowRight");
    expect(marks()).toEqual({ "11": "delete", "12": "keep" });
  });

  it("buttons decide too", () => {
    const { marks } = setup(POSTS);
    fireEvent.click(screen.getByTestId("review-keep"));
    fireEvent.click(screen.getByTestId("review-delete"));
    expect(marks()).toEqual({ "11": "keep", "12": "delete" });
  });

  it("U undoes decisions back through the session", () => {
    const { marks } = setup(POSTS);
    key("ArrowLeft");
    key("ArrowRight");
    key("u");
    expect(marks()).toEqual({ "11": "delete" });
    expect(shown()).toBe("second post");
    key("U");
    expect(marks()).toEqual({});
    expect(shown()).toBe("first post");
  });

  it("S skips and the skipped post comes back at the end", () => {
    setup(POSTS.slice(0, 2));
    key("s");
    expect(shown()).toBe("second post");
    key("ArrowRight");
    expect(screen.getByText("Only skipped posts are left")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review skipped posts" }));
    expect(shown()).toBe("first post");
  });

  it("undo also takes back a skip", () => {
    setup(POSTS);
    key("s");
    expect(shown()).toBe("second post");
    key("u");
    expect(shown()).toBe("first post");
  });

  it("Space opens the post on X through openExternal", () => {
    const { platform } = setup(POSTS);
    key(" ");
    expect(platform.memory.opened).toEqual(["https://x.com/erase_test/status/11"]);
  });

  it("ignores keys while typing", () => {
    const { marks } = setup(POSTS);
    const input = document.createElement("input");
    document.body.append(input);
    fireEvent.keyDown(input, { key: "ArrowLeft" });
    input.remove();
    expect(marks()).toEqual({});
  });

  it("resumes where the user left: decided posts count and are not shown again", () => {
    setup(POSTS, { marks: { "11": "delete", "12": "keep" } });
    expect(shown()).toBe("third post");
    expect(screen.getByTestId("review-progress")).toHaveTextContent("3 of 3");
  });

  it("ends with All reviewed and a Clean up button", async () => {
    setup(POSTS.slice(0, 1));
    key("ArrowLeft");
    expect(screen.getByText("All reviewed")).toBeInTheDocument();
    expect(screen.getByText(/1 posts: 0 kept, 1 to delete/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go to Clean up" }));
    await waitFor(() => expect(screen.getByText("cleanup page")).toBeInTheDocument());
  });

  it("explains and links to topics when there are no AI topics yet", async () => {
    setup(POSTS, { taxonomy: false });
    expect(screen.getByText("Pick topics to delete first")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go to Topics" }));
    await waitFor(() => expect(screen.getByText("topics page")).toBeInTheDocument());
  });

  it("says so when nothing needs a look", () => {
    const { services } = setup(POSTS, { sure: true });
    expect(screen.getByText("Nothing to review")).toBeInTheDocument();
    expect(services.shell.getState().badges.review).toBeUndefined();
  });

  it("slides the card away first when motion is allowed, then saves", () => {
    vi.useFakeTimers();
    try {
      motion(false);
      const { marks } = setup(POSTS);
      key("ArrowRight");
      expect(marks()).toEqual({});
      expect(screen.getByTestId("review-card").className).toContain("translate-x-[120%]");
      act(() => void vi.advanceTimersByTime(250));
      expect(marks()).toEqual({ "11": "keep" });
      expect(shown()).toBe("second post");
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders Arabic, Arabizi and mixed posts right to left or left to right as written", () => {
    const arabic = syntheticPost({ id: "21", text: "مرحبا بالعالم، هذا منشور عن التقنية", lang_class: "arabic", likes: 9 });
    const arabizi = syntheticPost({ id: "22", text: "ana ba7eb el technology 3ashan 2elha mostakbal", lang_class: "arabizi", likes: 8 });
    const mixed = syntheticPost({ id: "23", text: "اليوم تعلمت React و TypeScript #تقنية", lang_class: "arabic", likes: 7 });
    setup([arabic, arabizi, mixed]);
    expect(screen.getByTestId("post-text")).toHaveAttribute("dir", "rtl");
    expect(shown()).toContain("مرحبا");
    key("ArrowRight");
    expect(screen.getByTestId("post-text")).toHaveAttribute("dir", "auto");
    expect(shown()).toContain("ba7eb");
    key("ArrowRight");
    expect(screen.getByTestId("post-text")).toHaveAttribute("dir", "rtl");
    expect(shown()).toContain("TypeScript");
    expect(screen.getByTestId("review-card")).toBeInTheDocument();
  });
});
