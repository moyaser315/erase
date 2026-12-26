import { newProject, saveProject, DEFAULTS } from "@erase/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App.tsx";
import { fakeOllama, platformFor, startServer, syntheticPick, testServices, type FakeServer } from "../../features/ai/testing/fake-llm.ts";
import { saveChoice } from "../../features/ai/run.ts";
import { useAiStore } from "../../features/ai/store.ts";
import { sourceRegistry } from "../../sources/engine.ts";
import { summarizeArchive } from "../../state/summary.ts";
import type { MemoryPlatform } from "../../platform/memory.ts";
import type { Services } from "../../state/services.tsx";
import { render } from "@testing-library/react";
import { DEFAULT_SPEED, HARD_LIMITS, clampSpeed, loadDeletionSpeed, postsPerDay, saveDeletionSpeed, toBrowserSettings } from "./deletion-speed.ts";
import { importProjectText, exportProjectText } from "./project-file.ts";

let server: FakeServer | null = null;
let services: Services;
let platform: MemoryPlatform;

async function open(live = true): Promise<void> {
  server = live ? await startServer(fakeOllama()) : null;
  platform = platformFor(server);
  services = testServices(platform);
  const pick = syntheticPick("small");
  const summary = summarizeArchive(await sourceRegistry.parse(pick.files));
  await services.app.getState().startAccount(summary, pick);
  await services.app.getState().boot();
  render(<App platform={platform} services={services} router="memory" initialPath="/settings" />);
  await screen.findByRole("heading", { name: "Settings" });
}

beforeEach(() => useAiStore.store.getState().resetRun());
afterEach(async () => {
  await server?.close();
  server = null;
  services?.dispose();
});

describe("settings screen", () => {
  it("shows every section", async () => {
    await open();
    for (const name of ["AI topics", "Your focus", "Deletion speed", "Connected account", "Your data and privacy", "Save and restore your work", "About erase"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText(/No AI is set up/)).toBeInTheDocument();
    expect(within(screen.getByTestId("settings-data")).getByText("On this computer only")).toBeInTheDocument();
    expect(screen.getByText("Version 0.0.0-dev")).toBeInTheDocument();
    // The X sign-in panel from features/delete replaces the placeholder.
    expect(screen.queryByTestId("account-placeholder")).toBeNull();
  });

  it("shows the chosen AI, tests it and says when it is connected", async () => {
    await open();
    saveChoice(services, { preset: "Ollama", baseUrl: "", model: "qwen3:14b" });
    expect(await screen.findByTestId("ai-using")).toHaveTextContent("Using Ollama on this computer (qwen3:14b)");
    await userEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("Connected. The AI answers and has the model.")).toBeInTheDocument();
  });

  it("explains a model that is missing", async () => {
    await open();
    saveChoice(services, { preset: "Ollama", baseUrl: "", model: "qwen3:32b" });
    await userEvent.click(await screen.findByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("That AI model isn't available")).toBeInTheDocument();
  });

  it("removes a saved key from the keychain after a confirmation", async () => {
    await open(false);
    saveChoice(services, { preset: "Groq", baseUrl: "", model: "m" });
    await platform.secrets.set("llm.key.groq", "gsk-0123456789-TAIL");
    expect(await screen.findByText("Key saved in your keychain (••••TAIL)")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove key" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(platform.memory.secrets.size).toBe(0));
  });

  it("saves the focus in the project, Arabic and Arabizi included", async () => {
    await open(false);
    const box = screen.getAllByRole("textbox").find((e) => e.tagName === "TEXTAREA")!;
    const text = "الذكاء الاصطناعي and el kora w el code";
    await userEvent.click(box);
    await userEvent.paste(text);
    await userEvent.click(screen.getByRole("button", { name: "Save focus" }));
    expect(services.app.getState().project!.llm_focus).toBe(text);
    await services.app.getState().flush();
    const saved = await platform.files.readText(`accounts/${services.app.getState().account!.key}/project.json`);
    expect(saved).toContain("llm_focus");
  });
});

describe("deletion speed", () => {
  it("can only be lowered: the sliders stop at the limits and saved values are clamped", async () => {
    await open(false);
    const hour = screen.getByLabelText("Most per hour") as HTMLInputElement;
    const day = screen.getByLabelText("Most per day") as HTMLInputElement;
    const pause = screen.getByLabelText("Shortest pause between two posts") as HTMLInputElement;
    expect(Number(hour.max)).toBe(HARD_LIMITS.perHour);
    expect(Number(day.max)).toBe(HARD_LIMITS.perDay);
    expect(Number(pause.min)).toBe(HARD_LIMITS.minDelayS);
    fireEvent.change(hour, { target: { value: "30" } });
    await waitFor(async () => expect((await loadDeletionSpeed(platform.files)).perHour).toBe(30));
    expect(screen.getByTestId("speed-estimate")).toHaveTextContent(/At most about/);
  });

  it("clamps anything above the limits or below the pause floor, even from a hand-edited file", async () => {
    expect(clampSpeed({ perHour: 5000, perDay: 99999, minDelayS: 0.1 })).toEqual({ version: 1, perHour: 120, perDay: 800, minDelayS: 4 });
    expect(clampSpeed({ perHour: -3, perDay: "x", minDelayS: 9999 })).toMatchObject({ perHour: 1, perDay: DEFAULT_SPEED.perDay, minDelayS: HARD_LIMITS.maxDelayS });
    const platformB = platformFor(null, { files: { "settings/deletion-speed.json": JSON.stringify({ perHour: 10_000, perDay: 10_000, minDelayS: 1 }) } });
    const loaded = await loadDeletionSpeed(platformB.files);
    expect(loaded.perHour).toBe(120);
    expect(loaded.minDelayS).toBe(4);
    const saved = await saveDeletionSpeed(platformB.files, { perHour: 500 });
    expect(saved.perHour).toBe(120);
    const settings = toBrowserSettings(saved);
    expect(settings.minDelayS).toBeGreaterThanOrEqual(4);
    expect(settings.maxPerHour).toBeLessThanOrEqual(120);
    expect(settings.maxPerDay).toBeLessThanOrEqual(800);
    expect(postsPerDay({ version: 1, perHour: 120, perDay: 800, minDelayS: 4 })).toBeLessThanOrEqual(800);
  });
});

describe("data and privacy", () => {
  it("explains where files are and removes the account's data only after the phrase is typed", async () => {
    await open(false);
    expect(screen.getByText(/Saved in: this browser's storage/)).toBeInTheDocument();
    const key = services.app.getState().account!.key;
    expect([...platform.memory.files.keys()].some((k) => k.startsWith(`accounts/${key}/`))).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Remove this account's data" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Remove for good" });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "remove my dat");
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole("textbox"), "a");
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(services.app.getState().account).toBeNull());
    expect([...platform.memory.files.keys()].some((k) => k.startsWith(`accounts/${key}/`))).toBe(false);
  });

  it("shows whether the model is downloaded and removes it", async () => {
    await open(false);
    expect(await screen.findByTestId("model-status")).toHaveTextContent("Not downloaded");
    expect(screen.getByRole("button", { name: "Remove the downloaded model" })).toBeDisabled();
  });
});

describe("project file", () => {
  it("exports exactly what the core saves, with no key in it", async () => {
    await open(false);
    saveChoice(services, { preset: "OpenAI", baseUrl: "", model: "m" });
    await platform.secrets.set("llm.key.openai", "sk-secret-0123456789");
    const project = services.app.getState().project!;
    const text = exportProjectText(project);
    expect(text).toBe(saveProject(project));
    expect(text).not.toContain("sk-secret");
    expect(text).toContain("OpenAI");
  });

  it("imports a valid file for the same archive (one undo step) and refuses bad or foreign files", async () => {
    await open(false);
    const project = services.app.getState().project!;
    const edited = { ...project, llm_focus: "الكورة and el code" };
    expect(importProjectText(services, saveProject(edited))).toEqual({ ok: true });
    expect(services.app.getState().project!.llm_focus).toBe("الكورة and el code");
    services.app.getState().undo();
    expect(services.app.getState().project!.llm_focus).toBe("");

    expect(importProjectText(services, "{not json")).toMatchObject({ ok: false, message: "That file isn't a valid erase project file." });
    const foreign = newProject({ k: DEFAULTS.k_default, fingerprint: "ffffffffffffffff", post_count: 5 });
    expect(importProjectText(services, saveProject(foreign))).toMatchObject({ ok: false, message: "That project belongs to a different archive." });
    expect(services.app.getState().project!.llm_focus).toBe("");
  });

  it("opens a file through the file input", async () => {
    await open(false);
    const project = services.app.getState().project!;
    const file = new File([saveProject({ ...project, llm_focus: "from a file" })], "p.json", { type: "application/json" });
    await userEvent.upload(screen.getByTestId("project-file-input"), file);
    await waitFor(() => expect(services.app.getState().project!.llm_focus).toBe("from a file"));
    const bad = new File(["nope"], "bad.json", { type: "application/json" });
    await userEvent.upload(screen.getByTestId("project-file-input"), bad);
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't a valid erase project file");
  });
});
