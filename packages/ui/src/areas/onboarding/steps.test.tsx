import { CoreError } from "@erase/core";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { ArchivePick } from "../../platform/types.ts";
import { fakeZip, makeSummary, renderOnboarding } from "./onboarding-test-utils.tsx";
import { useOnboardingStore } from "./store.ts";

const zipPick = (names: string[] = ["data/tweets.js", "data/account.js"]): ArchivePick => ({
  kind: "zip",
  name: "archive.zip",
  bytes: fakeZip(names),
});

beforeEach(() => {
  useOnboardingStore.store.setState({ pick: null, summary: null, demo: false, showBanner: false, sourceId: "x" });
});

describe("welcome", () => {
  it("says what erase is in three lines and offers the two ways in", () => {
    renderOnboarding("/welcome");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Welcome to erase");
    expect(within(screen.getByRole("list", { name: "What erase does" })).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Open my archive" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Try with a demo archive" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Don't have your archive yet?" })).toBeEnabled();
  });

  it("skips the platform step while only X is enabled", () => {
    renderOnboarding("/welcome");
    fireEvent.click(screen.getByRole("button", { name: "Open my archive" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/archive");
  });

  it("goes to the archive guide from the link", () => {
    renderOnboarding("/welcome");
    fireEvent.click(screen.getByRole("button", { name: "Don't have your archive yet?" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/guide");
  });

  it("offers a way back to the story when an account is open", async () => {
    const { services } = renderOnboarding("/welcome");
    expect(screen.queryByRole("link", { name: /story/ })).toBeNull();
    await act(async () => {
      services.app.setState({ account: { sourceId: "x", accountId: "1", handle: "erase_test", key: "x-1" } });
    });
    expect(screen.getByRole("link", { name: "Back to @erase_test's story" })).toBeInTheDocument();
  });

  it("shows a due reminder once", async () => {
    renderOnboarding("/welcome", { platform: { files: { "onboarding-reminder.json": JSON.stringify({ version: 1, dueAt: 1 }) } } });
    expect(await screen.findByTestId("reminder-due")).toBeInTheDocument();
  });

  it("opens the demo archive and goes to processing", async () => {
    renderOnboarding("/welcome", { summary: makeSummary({ handle: "demo_user" }) });
    fireEvent.click(screen.getByRole("button", { name: "Try with a demo archive" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/welcome/processing"), { timeout: 5000 });
    expect(useOnboardingStore.store.getState().sourceId).toBe("x");
  });
});

describe("choose a platform", () => {
  it("lists X as enabled and the others as coming soon, and keeps its route", () => {
    renderOnboarding("/welcome/platform");
    expect(screen.getByRole("button", { name: /^X$/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Instagram/ })).toBeDisabled();
    expect(screen.getAllByText("Coming soon").length).toBeGreaterThanOrEqual(4);
    fireEvent.click(screen.getByRole("button", { name: /^X$/ }));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/archive");
  });
});

describe("archive guide", () => {
  it("tells the truth about the wait, shows the steps and sets a reminder", async () => {
    const { platform } = renderOnboarding("/welcome/guide");
    expect(screen.getByTestId("guide-wait")).toHaveTextContent("X takes a day or more");
    expect(screen.getAllByTestId("guide-step")).toHaveLength(4);
    expect(screen.getAllByRole("img", { name: /Screenshot placeholder/ }).length).toBe(4);
    fireEvent.click(screen.getByRole("button", { name: "Remind me tomorrow" }));
    expect(await screen.findByText("Done. We'll remind you tomorrow.")).toBeInTheDocument();
    expect(platform.memory.files.has("onboarding-reminder.json")).toBe(true);
  });

  it("opens X's download page and continues to the drop zone", () => {
    const { platform } = renderOnboarding("/welcome/guide");
    fireEvent.click(screen.getByRole("button", { name: /Open X's download page/ }));
    expect(platform.memory.opened).toEqual(["https://x.com/settings/download_your_data"]);
    fireEvent.click(screen.getByRole("button", { name: "I have my archive" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/archive");
  });
});

describe("drop zone", () => {
  it("reads a chosen archive and shows who it belongs to", async () => {
    renderOnboarding("/welcome/archive", { platform: { pickArchive: async () => zipPick() } });
    fireEvent.click(screen.getByRole("button", { name: "Choose a file" }));
    expect(await screen.findByTestId("confirm-card")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/confirm");
  });

  it("accepts an archive dropped on the window", async () => {
    const { platform } = renderOnboarding("/welcome/archive");
    act(() => platform.memory.drop(zipPick()));
    expect(await screen.findByTestId("confirm-card")).toBeInTheDocument();
  });

  it("says when a zip is photos, not an archive, and how to fix it", async () => {
    renderOnboarding("/welcome/archive", { platform: { pickArchive: async () => zipPick(["a.jpg", "b.png", "c.heic"]) } });
    fireEvent.click(screen.getByRole("button", { name: "Choose a file" }));
    const problem = await screen.findByTestId("drop-problem");
    expect(problem).toHaveTextContent("This looks like a zip of photos, not your archive");
    expect(within(problem).getByRole("button", { name: "Choose another file" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/archive");
  });

  it("explains an unreadable archive in plain words", async () => {
    renderOnboarding("/welcome/archive", {
      platform: { pickArchive: async () => zipPick(["notes.txt"]) },
      summary: () => Promise.reject(new CoreError("archive_unrecognized", "not an export")),
    });
    fireEvent.click(screen.getByRole("button", { name: "Choose a file" }));
    const problem = await screen.findByTestId("drop-problem");
    expect(problem).toHaveTextContent("doesn't look like a supported archive");
    expect(problem).not.toHaveTextContent("not an export");
  });

  it("explains an archive of a platform that is not supported yet, and one without posts", async () => {
    const first = renderOnboarding("/welcome/archive", {
      platform: { pickArchive: async () => zipPick() },
      summary: makeSummary({ sourceId: "instagram" }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Choose a file" }));
    expect(await screen.findByTestId("drop-problem")).toHaveTextContent("Instagram isn't supported yet");
    first.unmount();
    renderOnboarding("/welcome/archive", {
      platform: { pickArchive: async () => zipPick() },
      summary: makeSummary({ postCount: 0 }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Choose a file" }));
    expect(await screen.findByTestId("drop-problem")).toHaveTextContent("no posts");
  });

  it("changes its title when opening another archive", async () => {
    const { services } = renderOnboarding("/welcome/archive");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Drop your archive here");
    await act(async () => {
      services.app.setState({ account: { sourceId: "x", accountId: "1", handle: "a", key: "x-1" } });
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Open another archive");
  });
});

describe('"Is this you?"', () => {
  const cases: Array<[string, Partial<ReturnType<typeof makeSummary>>]> = [
    ["Arabic name", { displayName: "محمد ياسر", handle: "mohamed_dev" }],
    ["Arabizi name", { displayName: "Mohamed 3ala el 7ayat", handle: "m7md_3ala" }],
    ["mixed name", { displayName: "Mohamed محمد 🚀 builder", handle: "mix_up" }],
  ];

  for (const [label, overrides] of cases) {
    it(`shows the account with an ${label}`, () => {
      const summary = makeSummary(overrides);
      useOnboardingStore.store.getState().setArchive(zipPick(), summary);
      renderOnboarding("/welcome/confirm");
      expect(screen.getByTestId("confirm-name")).toHaveTextContent(summary.displayName!);
      expect(screen.getByTestId("confirm-name")).toHaveAttribute("dir", "auto");
      expect(screen.getByTestId("confirm-handle")).toHaveTextContent(`@${summary.handle}`);
      expect(screen.getByTestId("confirm-handle")).toHaveAttribute("dir", "ltr");
    });
  }

  it("shows years and counts, and has no display name or handle problems", () => {
    useOnboardingStore.store.getState().setArchive(zipPick(), makeSummary({ displayName: null, handle: "" }));
    renderOnboarding("/welcome/confirm");
    const card = screen.getByTestId("confirm-card");
    expect(screen.getByTestId("confirm-years")).toHaveTextContent("On X: 2016 to 2024");
    expect(card).toHaveTextContent("2,000");
    expect(card).toHaveTextContent("900");
    expect(card).toHaveTextContent("348");
    expect(screen.queryByTestId("confirm-name")).toBeNull();
    expect(screen.getByTestId("confirm-handle")).toHaveTextContent("couldn't find a username");
  });

  it("goes to processing on Yes and back to the drop zone on Choose another", () => {
    useOnboardingStore.store.getState().setArchive(zipPick(), makeSummary());
    const view = renderOnboarding("/welcome/confirm");
    fireEvent.click(screen.getByRole("button", { name: "Choose another archive" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/archive");
    view.unmount();
    renderOnboarding("/welcome/confirm");
    fireEvent.click(screen.getByRole("button", { name: "Yes, this is me" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome/processing");
  });

  it("sends people without a chosen archive back to the drop zone", async () => {
    renderOnboarding("/welcome/confirm");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/welcome/archive"));
  });
});
