import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { act } from "react";
import { describe, expect, it } from "vitest";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform } from "../../platform/memory.ts";
import { ServicesProvider, createServices } from "../../state/index.ts";
import type { ArchiveSummary } from "../../state/summary.ts";
import { StoryScreen } from "./StoryScreen.tsx";
import { fakeAnalysis, fakePosts, fakeProject } from "./test-data.ts";

const posts = fakePosts();
const summary: ArchiveSummary = {
  sourceId: "x", accountId: "1", handle: "tester", displayName: "Test Er", createdAt: null, postCount: posts.length,
  originalCount: 150, replyCount: 50, repostCount: 40, likeCount: 0, firstYear: 2019, lastYear: 2024,
  years: [2019, 2020, 2021, 2022, 2023, 2024], postsPerYear: { "2019": 10, "2020": 20, "2021": 90, "2022": 40, "2023": 40, "2024": 40 }, fingerprint: "f",
};

function setup(state: { analysis?: boolean; labeled?: boolean; focus?: boolean; summary?: boolean }) {
  const platform = memoryPlatform();
  const services = createServices(platform);
  services.app.setState({
    ...(state.summary === false ? {} : { summary }),
    project: fakeProject(posts, { labeled: state.labeled ?? false, focus: state.focus ?? false }),
    analysis: state.analysis === false ? null : fakeAnalysis(posts),
  });
  const view = render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <MemoryRouter>
          <StoryScreen offsetHours={0} />
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
  return { services, ...view };
}

describe("StoryScreen", () => {
  it("asks for an archive when none is open", () => {
    setup({ summary: false, analysis: false });
    expect(screen.getByText("Open an archive to see your story")).toBeInTheDocument();
  });

  it("shows summary-only tiles before the analysis exists", () => {
    setup({ analysis: false });
    const tiles = within(screen.getByTestId("story-tiles")).getAllByTestId("stat-tile");
    expect(tiles.map((t) => t.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("2021")]));
    expect(screen.getByTestId("story-loading")).toBeInTheDocument();
  });

  it("works with clusters, invites to set up AI topics and updates live when labels arrive", () => {
    const { services } = setup({ labeled: false });
    expect(screen.getByTestId("ai-banner")).toBeInTheDocument();
    expect(screen.queryByText("Fits your focus")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("chapter").length).toBeGreaterThan(0);
    act(() => {
      services.app.setState({ project: fakeProject(posts, { labeled: true, focus: true }) });
    });
    expect(screen.getByText("Fits your focus")).toBeInTheDocument();
    expect(screen.getByTestId("chart-focus")).toBeInTheDocument();
  });

  it("describes every chart for screen readers", () => {
    setup({ labeled: true, focus: true });
    const charts = screen.getAllByRole("img");
    expect(charts.length).toBeGreaterThanOrEqual(7);
    for (const chart of charts) expect(chart.getAttribute("aria-label")).toMatch(/\w\.\s?\w/);
  });

  it("shows Arabic, Arabizi and mixed posts as cards in the chapters", () => {
    setup({ labeled: true });
    const cards = screen.getAllByTestId("chapter").flatMap((c) => within(c).queryAllByTestId("post-text"));
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const text = card.textContent ?? "";
      // Arabic (also mixed with English) reads right to left; Arabizi and English follow their first letter.
      expect(card.getAttribute("dir")).toBe(/[\u0600-\u06FF]/.test(text) ? "rtl" : "auto");
    }
    expect(cards.some((c) => /[\u0600-\u06FF]/.test(c.textContent ?? ""))).toBe(true);
  });

  it("has a share button", () => {
    setup({ labeled: true });
    const button = screen.getByTestId("share-story");
    expect(button).toHaveTextContent("Share my story");
  });
});
