import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform, type MemoryPlatform } from "../../platform/memory.ts";
import { ServicesProvider, createServices } from "../../state/index.ts";
import type { ArchiveSummary } from "../../state/summary.ts";
import { fakeAnalysis, fakePosts, fakeProject } from "../story/test-data.ts";
import { choicesPath, parseChoices } from "./choices.ts";
import { ProfileScreen } from "./ProfileScreen.tsx";

const posts = fakePosts();
const summary: ArchiveSummary = {
  sourceId: "x", accountId: "1", handle: "tester", displayName: "Test Er", createdAt: null, postCount: posts.length,
  originalCount: 150, replyCount: 50, repostCount: 40, likeCount: 0, firstYear: 2019, lastYear: 2024,
  years: [2019, 2020, 2021, 2022, 2023, 2024], postsPerYear: {}, fingerprint: "f",
};

/** AI topics where a quarter of the posts belong to a sensitive topic. */
function sensitiveProject() {
  const project = fakeProject(posts, { labeled: true, focus: true });
  project.taxonomy!.categories.unshift({ name: "Faith and religion", description: "", group_ids: [], builtin: false });
  posts.forEach((p, i) => {
    if (i % 4 === 1) project.labels[p.id] = { ...project.labels[p.id]!, categories: ["Faith and religion"], has_topic: true };
  });
  return project;
}

function setup(platform: MemoryPlatform = memoryPlatform(), state: { summary?: boolean; analysis?: boolean } = {}) {
  const services = createServices(platform);
  services.app.setState({
    ...(state.summary === false ? {} : { summary, account: { sourceId: "x", accountId: "1", handle: "tester", key: "x-1" } }),
    project: sensitiveProject(),
    analysis: state.analysis === false ? null : fakeAnalysis(posts),
  });
  const view = render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <MemoryRouter>
          <ProfileScreen />
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
  return { platform, services, ...view };
}

const output = () => screen.getByTestId("profile-output").textContent ?? "";

/** Every 12-character window of every post text. None may appear in anything the user can export. */
function windows(): string[] {
  const out = new Set<string>();
  for (const p of posts) for (const text of [p.text, p.clean_text]) for (let i = 0; i + 12 <= text.length; i++) out.add(text.slice(i, i + 12));
  return [...out];
}

afterEach(() => cleanup());

describe("ProfileScreen", () => {
  it("asks for an archive when none is open", () => {
    setup(memoryPlatform(), { summary: false, analysis: false });
    expect(screen.getByText("Open an archive first")).toBeInTheDocument();
  });

  it("explains itself in plain words and says it is optional and private", async () => {
    setup();
    const intro = await screen.findByTestId("profile-intro");
    expect(intro.textContent).toMatch(/Nothing is sent anywhere/);
    expect(intro.textContent).toMatch(/optional/);
  });

  it("groups every line by section with a switch and where it comes from", async () => {
    setup();
    await screen.findByTestId("profile-review");
    for (const key of ["focus", "topics", "eras", "voice", "interests", "movedPast", "sensitive"]) {
      expect(screen.getByTestId(`profile-section-${key}`)).toBeInTheDocument();
    }
    const topics = screen.getByTestId("profile-section-topics");
    const rows = within(topics).getAllByTestId("profile-item");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(within(row).getByRole("switch")).toBeInTheDocument();
      expect(row.textContent).toMatch(/from [\d,]+ posts, 20\d\d–20\d\d, X/);
    }
  });

  it("keeps sensitive topics collapsed, off and out of the preview", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId("profile-review");
    const section = screen.getByTestId("profile-section-sensitive");
    expect(within(section).queryAllByTestId("profile-item")).toHaveLength(0);
    expect(screen.getByTestId("sensitive-count").textContent).toBe("0 of 1 on");
    expect(output()).not.toMatch(/Faith|religion/i);
    await user.click(screen.getByTestId("sensitive-toggle"));
    const row = within(section).getByTestId("profile-item");
    expect(row.getAttribute("data-enabled")).toBe("false");
    expect(row.textContent).toMatch(/Faith and religion/);
    // Held back from every other section too.
    expect(within(screen.getByTestId("profile-section-topics")).queryByText(/Faith/)).toBeNull();
    // Only the user's own switch brings it in.
    await user.click(within(row).getByRole("switch"));
    expect(output()).toMatch(/Faith and religion/);
  });

  it("never shows post text, in the screen, the preview, the JSON or a saved file", async () => {
    const user = userEvent.setup();
    const { platform } = setup();
    await screen.findByTestId("profile-review");
    const found = windows();
    expect(found.length).toBeGreaterThan(50);
    const check = (text: string) => {
      for (const w of found) expect(text.includes(w)).toBe(false);
    };
    check(output());
    check(document.body.textContent ?? "");
    await user.click(screen.getByTestId("tab-json"));
    check(output());
    await user.click(screen.getByTestId("profile-save"));
    await user.click(screen.getByTestId("tab-markdown"));
    await user.click(screen.getByTestId("profile-save"));
    await waitFor(() => expect(platform.memory.saved).toHaveLength(2));
    for (const file of platform.memory.saved) check(new TextDecoder().decode(file.bytes));
  });

  it("drops a line from the preview when it is switched off, and a whole section with its switch", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId("profile-review");
    const before = output();
    expect(before).toMatch(/^## Topics/m);
    await user.click(screen.getByTestId("section-switch-topics"));
    const after = output();
    expect(after).not.toMatch(/^## Topics/m);
    expect(after.length).toBeLessThan(before.length);
    await user.click(screen.getByTestId("section-switch-topics"));
    expect(output()).toMatch(/^## Topics/m);
    const row = within(screen.getByTestId("profile-section-topics")).getAllByTestId("profile-item")[0]!;
    const name = row.querySelector("span[dir=auto]")!.textContent!;
    await user.click(within(row).getByRole("switch"));
    await user.click(screen.getByTestId("tab-json"));
    expect(output()).not.toContain(`"name": ${JSON.stringify(name)}`);
  });

  it("puts the About text in once switched on, and only that text", async () => {
    setup();
    await screen.findByTestId("profile-review");
    expect(output()).not.toMatch(/About me/);
    fireEvent.change(screen.getByTestId("about-text"), { target: { value: "أنا مصمم منتجات. I like short answers." } });
    expect(output()).toContain("أنا مصمم منتجات. I like short answers.");
    expect(screen.getByTestId("about-text").getAttribute("dir")).toBe("auto");
    await userEvent.click(screen.getByTestId("about-switch"));
    expect(output()).not.toContain("I like short answers");
  });

  it("makes the summary shorter with the length slider and counts as it goes", async () => {
    setup();
    await screen.findByTestId("profile-review");
    const long = output().length;
    fireEvent.change(screen.getByTestId("profile-budget"), { target: { value: "0" } });
    expect(screen.getByTestId("budget-label").textContent).toBe("Short");
    expect(output().length).toBeLessThanOrEqual(long);
    expect(screen.getByTestId("profile-counts").textContent).toMatch(/[\d,]+ characters · about [\d,]+ tokens/);
  });

  it("remembers choices per account across a reload, outside the project file", async () => {
    const user = userEvent.setup();
    const platform = memoryPlatform();
    const first = setup(platform);
    await screen.findByTestId("profile-review");
    fireEvent.change(screen.getByTestId("about-text"), { target: { value: "Remember me" } });
    await user.click(screen.getByTestId("section-switch-voice"));
    fireEvent.change(screen.getByTestId("profile-budget"), { target: { value: "2" } });
    first.unmount();
    const saved = parseChoices(await platform.files.readText(choicesPath("x-1")));
    expect(saved.about).toBe("Remember me");
    expect(saved.budget).toBe("long");
    expect(Object.values(saved.overrides).every((v) => v === false)).toBe(true);
    expect(await platform.files.readText("accounts/x-1/project.json")).toBeNull();

    setup(platform);
    await screen.findByTestId("profile-review");
    expect((screen.getByTestId("about-text") as HTMLTextAreaElement).value).toBe("Remember me");
    expect(screen.getByTestId("budget-label").textContent).toBe("Long");
    expect(screen.getByTestId("section-switch-voice").getAttribute("data-state")).toBe("unchecked");
    expect(output()).not.toMatch(/^## Voice/m);
  });

  it("copies and saves what the preview shows through the platform", async () => {
    const user = userEvent.setup();
    const { platform } = setup();
    await screen.findByTestId("profile-review");
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await user.click(screen.getByTestId("profile-copy"));
    expect(write).toHaveBeenCalledWith(output());
    await user.click(screen.getByTestId("tab-json"));
    await user.click(screen.getByTestId("profile-save"));
    await waitFor(() => expect(platform.memory.saved).toHaveLength(1));
    const file = platform.memory.saved[0]!;
    expect(file.name).toBe("erase-ai-profile.json");
    expect(file.mime).toBe("application/json");
    expect(JSON.parse(new TextDecoder().decode(file.bytes)).format).toBe("erase.personal-context");
  });

  it("shows Arabic topic names right to left and keeps them intact", async () => {
    setup();
    await screen.findByTestId("profile-review");
    const arabic = screen.getAllByText(/مصر والحياة/)[0]!;
    expect(arabic.getAttribute("dir")).toBe("auto");
    expect(output()).toMatch(/مصر والحياة/);
  });

  it("says there is nothing to share when everything is switched off", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByTestId("profile-review");
    for (const key of ["focus", "topics", "eras", "voice", "movedPast"]) {
      const sw = screen.queryByTestId(`section-switch-${key}`);
      if (sw?.getAttribute("data-state") === "checked") await user.click(sw);
    }
    expect(screen.getByTestId("profile-empty")).toBeInTheDocument();
    expect(screen.getByTestId("profile-copy")).toBeDisabled();
  });
});
