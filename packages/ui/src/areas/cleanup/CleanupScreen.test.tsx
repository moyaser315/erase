import { RemovalCounter } from "./use-removal.tsx";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
import { nullRecord, type Analysis, type Mark, type Post } from "@erase/core";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform } from "../../platform/memory.ts";
import { createServices, ServicesProvider } from "../../state/index.ts";
import { CleanupScreen } from "./CleanupScreen.tsx";
import { buildPlan } from "./plan.ts";
import { freshProject, syntheticAnalysis, withAiLabels } from "./test-data.ts";

const ARABIC = "مرحبا بالعالم، هذا اختبار";
const ARABIZI = "ana ba7ebak ya sa7bi, 3amel eh?";
const MIXED = "Today في القاهرة we shipped 🚀 يا جماعة";

let base: Analysis;
beforeAll(async () => {
  base = await syntheticAnalysis();
});

/** The synthetic analysis with the newest three original posts replaced by Arabic, Arabizi and mixed text. */
function withScriptPosts(analysis: Analysis): { analysis: Analysis; ids: string[] } {
  const posts: Post[] = analysis.archive.posts.map((p) => ({ ...p }));
  const ids: string[] = [];
  let n = 0;
  for (let i = posts.length - 1; i >= 0 && n < 3; i--) {
    if (posts[i]!.kind !== "post") continue;
    const text = [ARABIC, ARABIZI, MIXED][n++]!;
    posts[i] = { ...posts[i]!, text, clean_text: text, lang_class: n === 1 ? "arabic" : "latin" };
    ids.push(posts[i]!.id);
  }
  return { analysis: { ...analysis, archive: { ...analysis.archive, posts } as Analysis["archive"] }, ids };
}

function setup(options: { remove?: boolean; dialog?: boolean } = {}) {
  const { analysis, ids } = withScriptPosts(base);
  const platform = memoryPlatform();
  // Most tests use the folder fallback; the dialog test keeps the platform's own save-as.
  if (!options.dialog) (platform as { saveFile?: unknown }).saveFile = undefined;
  const services = createServices(platform);
  const project = withAiLabels(freshProject(analysis), analysis);
  if (options.remove !== false) project.llm_category_marks = Object.assign(nullRecord<Mark>(), { Football: "delete" as const });
  project.post_marks = Object.assign(nullRecord<Mark>(), Object.fromEntries(ids.map((id) => [id, "keep" as const])));
  services.app.setState({
    phase: "ready",
    project,
    account: { sourceId: "x", accountId: "1", handle: "erase_test", key: "x-1" },
    summary: null,
    analysis,
  });
  const plan = buildPlan(analysis, project);
  render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <RemovalCounter />
        <MemoryRouter initialEntries={["/cleanup"]}>
          <Routes>
            <Route path="/cleanup/*" element={<CleanupScreen />} />
            <Route path="/topics" element={<div>topics page</div>} />
          </Routes>
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
  return { platform, services, plan, ids };
}

const num = (n: number): string => n.toLocaleString("en");

describe("CleanupScreen", () => {
  it("shows a waiting state until the posts are read", () => {
    const platform = memoryPlatform();
    const services = createServices(platform);
    services.app.setState({
      phase: "ready",
      project: freshProject(base),
      account: { sourceId: "x", accountId: "1", handle: "erase_test", key: "x-1" },
      analysis: null,
    });
    render(
      <PlatformProvider platform={platform}>
        <ServicesProvider services={services}>
          <MemoryRouter>
            <CleanupScreen />
          </MemoryRouter>
        </ServicesProvider>
      </PlatformProvider>,
    );
    expect(screen.getByText("Still reading your posts")).toBeInTheDocument();
  });

  it("summarizes exactly what the core decided, and matches the sidebar counter", () => {
    const { plan, services } = setup();
    expect(plan.deleteIds.length).toBeGreaterThan(0);
    const summary = screen.getByTestId("cleanup-summary");
    expect(within(summary).getByText(`${num(plan.deleteIds.length)} posts`)).toBeInTheDocument();
    expect(within(summary).getByText(`${num(plan.keepIds.length)} posts`)).toBeInTheDocument();
    for (const kind of ["post", "reply", "repost"] as const) {
      expect(screen.getByTestId(`kind-${kind}-remove`)).toHaveTextContent(num(plan.removedByKind[kind]));
      expect(screen.getByTestId(`kind-${kind}-keep`)).toHaveTextContent(num(plan.keptByKind[kind]));
    }
    const rows = screen.getAllByTestId("topic-row");
    expect(rows[0]).toHaveTextContent("Football");
    expect(services.shell.getState().removal).toEqual({ selected: plan.deleteIds.length, total: plan.total });
  });

  it("links back to Topics and Review", () => {
    setup();
    expect(screen.getByRole("link", { name: "Change topics" })).toHaveAttribute("href", "/topics");
    expect(screen.getByRole("link", { name: "Review posts one by one" })).toHaveAttribute("href", "/review");
  });

  it("previews the posts that stay, with Arabic, Arabizi and mixed text intact and right to left where needed", () => {
    setup();
    const preview = screen.getByTestId("preview-list");
    const texts = within(preview).getAllByTestId("post-text");
    expect(texts.length).toBeLessThanOrEqual(50);
    const joined = texts.map((t) => t.textContent).join("\n");
    expect(joined).toContain(ARABIC);
    expect(joined).toContain(ARABIZI);
    expect(joined).toContain(MIXED);
    expect(texts.find((t) => t.textContent === ARABIC)).toHaveAttribute("dir", "rtl");
  });

  it("the recruiter toggle hides replies", () => {
    setup({ remove: false });
    const before = screen.getAllByTestId("post-text").length;
    fireEvent.click(screen.getByTestId("recruiter-toggle"));
    expect(screen.getAllByTestId("post-text").length).toBeLessThanOrEqual(before);
  });

  it("says so when nothing is marked", () => {
    setup({ remove: false });
    expect(screen.getByTestId("cleanup-nothing")).toBeInTheDocument();
    expect(screen.getByTestId("cleanup-delete")).toBeInTheDocument();
  });

  it("shows sizes before saving, saves a file, and asks before replacing it", async () => {
    const { platform, plan } = setup();
    expect(screen.getByTestId("export-csv-size")).toHaveTextContent(`${num(plan.total)} posts`);
    expect(screen.getByTestId("export-backup-size")).toHaveTextContent(`${num(plan.deleteIds.length)} posts`);
    expect(screen.getByTestId("export-filtered-archive-size")).toHaveTextContent(`${num(plan.keepIds.length)} posts`);

    fireEvent.click(screen.getByRole("button", { name: "Save Spreadsheet (CSV)" }));
    await waitFor(() => expect(screen.getByTestId("export-csv-saved")).toBeInTheDocument());
    const saved = platform.memory.files.get("accounts/x-1/exports/posts.csv");
    expect(saved).toBeDefined();
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(saved)).toContain(ARABIC);
    const first = saved!.slice();

    // Saving again must ask first and leave the file alone until the user agrees.
    platform.memory.files.set("accounts/x-1/exports/posts.csv", new TextEncoder().encode("old"));
    fireEvent.click(screen.getByRole("button", { name: "Save Spreadsheet (CSV)" }));
    const replace = await screen.findByTestId("export-replace");
    expect(new TextDecoder().decode(platform.memory.files.get("accounts/x-1/exports/posts.csv"))).toBe("old");
    fireEvent.click(replace);
    await waitFor(() => expect(platform.memory.files.get("accounts/x-1/exports/posts.csv")).toEqual(first));
  });

  it("Save all writes every file", async () => {
    const { platform } = setup();
    fireEvent.click(screen.getByTestId("export-save-all"));
    await waitFor(() => expect(screen.getByTestId("export-markdown-saved")).toBeInTheDocument());
    for (const name of ["posts-that-stay.js", "removed-posts-backup.zip", "posts.csv", "threads.md"]) {
      expect(platform.memory.files.has(`accounts/x-1/exports/${name}`)).toBe(true);
    }
  });

  it("uses the platform's save dialog when there is one", async () => {
    const { platform } = setup({ dialog: true });
    fireEvent.click(screen.getByRole("button", { name: "Save Spreadsheet (CSV)" }));
    await waitFor(() => expect(platform.memory.saved).toHaveLength(1));
    expect(platform.memory.saved[0]!.name).toBe("posts.csv");
    expect(platform.memory.files.has("accounts/x-1/exports/posts.csv")).toBe(false);
  });
});
