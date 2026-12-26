import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { selectedForDeletion, type Analysis, type Mark } from "@erase/core";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform } from "../../platform/memory.ts";
import { createServices, resetAreaStores, ServicesProvider } from "../../state/index.ts";
import { freshProject, syntheticAnalysis } from "../cleanup/test-data.ts";
import { decisionsFor } from "../cleanup/plan.ts";
import { useRemovalCounter } from "../cleanup/use-removal.tsx";
import { buildClusterQueue } from "./queue.ts";
import { ReviewScreen } from "./ReviewScreen.tsx";

let analysis: Analysis;
beforeAll(async () => {
  analysis = await syntheticAnalysis();
});
beforeEach(() => resetAreaStores());

function marked(ids: number[], mark: Mark = "delete") {
  const p = freshProject(analysis);
  for (const id of ids) p.category_marks[String(id)] = mark;
  return p;
}

describe("review queue without AI topics", () => {
  it("is empty until a topic is marked", () => {
    expect(buildClusterQueue(analysis, freshProject(analysis))).toEqual([]);
  });

  it("finds posts that sit between a deleted and a kept topic, or weakly in a deleted one", () => {
    const p = marked([0, 1, 2], "delete");
    p.tau = 0.95; // almost nothing fits strongly, so every post of a deleted topic is in doubt
    const queue = buildClusterQueue(analysis, p);
    expect(queue.length).toBeGreaterThan(0);
    expect(new Set(queue.map((i) => i.reason)).size).toBeGreaterThan(0);
    for (const item of queue) expect(["weak", "disagree"]).toContain(item.reason);
    // Everything in the queue is a real post, once.
    const ids = new Set(analysis.archive.posts.map((x) => x.id));
    expect(new Set(queue.map((i) => i.id)).size).toBe(queue.length);
    for (const item of queue) expect(ids.has(item.id)).toBe(true);
  });

  it("keeps decided posts in the queue so progress survives a restart", () => {
    const p = marked([0, 1, 2]);
    p.tau = 0.95;
    const before = buildClusterQueue(analysis, p);
    const first = before[0]!;
    p.post_marks[first.id] = "keep";
    expect(buildClusterQueue(analysis, p).map((i) => i.id)).toEqual(before.map((i) => i.id));
  });

  it("shows the screen and decides a post", async () => {
    const p = marked([0, 1, 2]);
    p.tau = 0.95;
    const services = createServices(memoryPlatform());
    services.app.setState({ phase: "ready", project: p, account: { sourceId: "x", accountId: "1", handle: "erase_test", key: "x-1" }, analysis });
    render(
      <PlatformProvider platform={memoryPlatform()}>
        <ServicesProvider services={services}>
          <MemoryRouter>
            <ReviewScreen />
          </MemoryRouter>
        </ServicesProvider>
      </PlatformProvider>,
    );
    expect(screen.getByTestId("review-reason")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("review-keep"));
    await waitFor(() => expect(Object.values(services.app.getState().project!.post_marks)).toContain("keep"));
  });
});

describe("the sidebar counter", () => {
  it("equals core's decision count and follows any mark change", () => {
    const services = createServices(memoryPlatform());
    const p = marked([0]);
    services.app.setState({ phase: "ready", project: p, account: { sourceId: "x", accountId: "1", handle: "h", key: "x-1" }, analysis });
    function Probe() {
      useRemovalCounter();
      return null;
    }
    render(
      <ServicesProvider services={services}>
        <Probe />
      </ServicesProvider>,
    );
    const expected = (): number =>
      selectedForDeletion(
        analysis.archive.posts.map((x) => x.id),
        decisionsFor(analysis, services.app.getState().project!),
      ).length;
    expect(services.shell.getState().removal).toEqual({ selected: expected(), total: analysis.archive.posts.length });
    const some = analysis.archive.posts[0]!.id;
    act(() => {
      services.app.setState((s) => ({ project: { ...s.project!, post_marks: { ...s.project!.post_marks, [some]: "delete" } } }));
    });
    expect(services.shell.getState().removal!.selected).toBe(expected());
  });
});
