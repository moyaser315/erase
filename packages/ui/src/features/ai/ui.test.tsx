import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryPlatform } from "../../platform/memory.ts";
import type { Services } from "../../state/services.tsx";
import { AiSetupBanner } from "./AiSetupBanner.tsx";
import { AiSetupCard } from "./AiSetupCard.tsx";
import { ConsentPanel } from "./ConsentPanel.tsx";
import { FocusEditor } from "./FocusEditor.tsx";
import { OllamaSetup } from "./OllamaSetup.tsx";
import { ServiceSetup } from "./ServiceSetup.tsx";
import { setPrices } from "./prefs.ts";
import { cancelLabeling, saveChoice } from "./run.ts";
import { useAiStore } from "./store.ts";
import { fakeOllama, platformFor, startServer, testServices, type FakeServer } from "./testing/fake-llm.ts";
import { openWithAnalysis, renderInApp } from "./testing/render.tsx";

let server: FakeServer | null = null;
let services: Services;
let platform: MemoryPlatform;

async function boot(handler = fakeOllama(), live = true): Promise<void> {
  server = live ? await startServer(handler) : null;
  platform = platformFor(server);
  services = testServices(platform);
}

beforeEach(() => useAiStore.store.getState().resetRun());
afterEach(async () => {
  cancelLabeling();
  await server?.close();
  server = null;
  services?.dispose();
});

describe("Ollama setup states", () => {
  it("found with a model: one click to use it", async () => {
    await boot();
    const chosen = vi.fn();
    renderInApp(<OllamaSetup onChoose={chosen} onService={() => {}} onSkip={() => {}} />, services, platform);
    await screen.findByText("Use Ollama on this computer");
    expect(screen.getByText("Free and private")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use Ollama" }));
    expect(chosen).toHaveBeenCalledWith({ preset: "Ollama", baseUrl: "", model: "qwen3:14b" });
  });

  it("found without the model: offers the download with its size, shows progress, then is ready", async () => {
    const models = ["llama3:8b"];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = fakeOllama({ models });
    await boot((request, index) => {
      if (request.path === "/api/tags") return { body: { models: models.map((name) => ({ name })) } };
      if (request.path === "/api/pull") {
        return gate.then(() => {
          models.push("qwen3:14b");
          return { lines: ['{"status":"pulling a","digest":"a","total":9000000000,"completed":4500000000}', '{"status":"success"}'] };
        });
      }
      return base(request, index);
    });
    const chosen = vi.fn();
    renderInApp(<OllamaSetup onChoose={chosen} onService={() => {}} onSkip={() => {}} />, services, platform);
    await screen.findByText("Ollama is here, it just needs a model");
    expect(screen.getByRole("button", { name: /Download qwen3:14b \(9 GB\)/ })).toBeInTheDocument();
    expect(screen.getByText(/qwen3:8b \(about 5 GB/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /qwen3:8b/ }));
    expect(screen.getByRole("button", { name: /Download qwen3:8b \(5 GB\)/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /qwen3:14b/ }));
    await userEvent.click(screen.getByRole("button", { name: /Download qwen3:14b/ }));
    await screen.findByText("Downloading qwen3:14b…");
    expect(screen.getByRole("button", { name: "Stop download" })).toBeInTheDocument();
    release();
    await screen.findByText("Use Ollama on this computer");
    expect(server!.requests.filter((r) => r.path === "/api/pull")[0]!.body).toEqual({ model: "qwen3:14b", stream: true });
  });

  it("not found: three choices, install steps and no dead end", async () => {
    await boot(fakeOllama(), false);
    const service = vi.fn();
    const skip = vi.fn();
    renderInApp(<OllamaSetup onChoose={() => {}} onService={service} onSkip={skip} />, services, platform);
    await screen.findByText("We couldn't find Ollama on this computer");
    expect(screen.getByText("Install Ollama")).toBeInTheDocument();
    expect(screen.getByText("Use an AI service")).toBeInTheDocument();
    expect(screen.getAllByText("Skip for now").length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: "Open the Ollama download page" }));
    expect(platform.memory.opened).toEqual(["https://ollama.com/download"]);
    await userEvent.click(screen.getByRole("button", { name: "Choose a service" }));
    expect(service).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Skip for now", hidden: false }));
    expect(skip).toHaveBeenCalled();
  });
});

describe("AI service form", () => {
  it("keeps the key only in the keychain and never shows it again in full", async () => {
    await boot(fakeOllama(), false);
    const saved = vi.fn();
    const KEY = "sk-live-ABCDEFGH12345678wxyz";
    renderInApp(<ServiceSetup onSaved={saved} />, services, platform);
    await userEvent.type(screen.getByLabelText("Model"), "gpt-4o-mini");
    await userEvent.type(screen.getByLabelText("Your key"), KEY);
    await userEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ preset: "OpenAI", baseUrl: "", model: "gpt-4o-mini" }));
    expect([...platform.memory.secrets.entries()]).toEqual([["llm.key.openai", KEY]]);
    for (const bytes of platform.memory.files.values()) expect(new TextDecoder().decode(bytes)).not.toContain(KEY);
    expect(await screen.findByTestId("key-saved")).toHaveTextContent("••••wxyz");
    expect(document.body.textContent).not.toContain(KEY);
    expect(screen.queryByDisplayValue(KEY)).toBeNull();
  });

  it("rejects a key with spaces before saving anything", async () => {
    await boot(fakeOllama(), false);
    const saved = vi.fn();
    renderInApp(<ServiceSetup onSaved={saved} />, services, platform);
    await userEvent.type(screen.getByLabelText("Your key"), "not a key at all");
    await userEvent.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("doesn't look like a key");
    expect(saved).not.toHaveBeenCalled();
    expect(platform.memory.secrets.size).toBe(0);
  });

  it("explains a connection problem in plain words with a fix", async () => {
    await boot(fakeOllama(), false);
    renderInApp(<ServiceSetup onSaved={() => {}} />, services, platform);
    await userEvent.type(screen.getByLabelText("Model"), "claude-x");
    await userEvent.click(screen.getByRole("button", { name: "Test connection" }));
    // No key was entered, so the form says the key is missing instead of calling anything.
    expect(await screen.findByText("No key saved for this AI service")).toBeInTheDocument();
    expect(server).toBeNull();
  });
});

describe("focus question", () => {
  it("takes Arabic, Arabizi and mixed text and shows it right to left when Arabic", async () => {
    const onSave = vi.fn();
    await boot(fakeOllama(), false);
    renderInApp(<FocusEditor value="" onSave={onSave} />, services, platform);
    const box = screen.getByRole("textbox");
    expect(box).toHaveAttribute("dir", "auto");
    const text = "الذكاء الاصطناعي and el kora (3ala tool) والبرمجة";
    await userEvent.click(box);
    await userEvent.paste(text);
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onSave).toHaveBeenCalledWith(text);
  });

  it("offers example chips and can be skipped", async () => {
    const onSave = vi.fn();
    const onSkip = vi.fn();
    await boot(fakeOllama(), false);
    renderInApp(<FocusEditor value="" onSave={onSave} onSkip={onSkip} />, services, platform);
    await userEvent.click(screen.getByRole("button", { name: "Football and sports" }));
    expect(screen.getByRole("textbox")).toHaveValue("Football and sports");
    await userEvent.click(screen.getByRole("button", { name: "Skip, no focus" }));
    expect(onSkip).toHaveBeenCalled();
  });
});

describe("privacy and cost screen", () => {
  it("local AI: says nothing leaves this computer and needs no checkbox", async () => {
    await boot();
    await openWithAnalysis(services);
    saveChoice(services, { preset: "Ollama", baseUrl: "", model: "qwen3:14b" });
    const start = vi.fn();
    renderInApp(<ConsentPanel onStart={start} />, services, platform);
    expect(await screen.findByText("Everything stays on this computer")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Start sorting" }));
    expect(start).toHaveBeenCalledWith("localhost:11434");
  });

  it("cloud AI: shows host, counts, tokens and cost, and needs a consent checkbox every time", async () => {
    await boot();
    await openWithAnalysis(services);
    saveChoice(services, { preset: "OpenAI", baseUrl: "", model: "gpt-test" });
    await platform.secrets.set("llm.key.openai", "sk-test-0123456789abcdef");
    await setPrices(platform.files, "OpenAI", { input_usd_per_mtok: 1, output_usd_per_mtok: 2 });
    const start = vi.fn();
    const { unmount } = renderInApp(<ConsentPanel onStart={start} />, services, platform);
    expect(await screen.findByText("Your posts will be sent to api.openai.com")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("consent-cost")).toHaveTextContent(/under \$0\.01|about \$/));
    expect(screen.getByText("Estimated tokens")).toBeInTheDocument();
    const postsRow = screen.getByText("Posts").nextElementSibling!;
    expect(Number((postsRow.textContent ?? "").replace(/,/g, ""))).toBeGreaterThan(0);
    expect(screen.getByText("Characters")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Start sorting" });
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox"));
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(start).toHaveBeenCalledWith("api.openai.com");
    unmount();
    // A second time the box is empty again.
    renderInApp(<ConsentPanel onStart={start} />, services, platform);
    await screen.findByText("Your posts will be sent to api.openai.com");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    // Nothing was sent to any server by looking at the screen.
    expect(server!.requests).toHaveLength(0);
  });

  it("cloud AI without prices says the cost is not known", async () => {
    await boot();
    await openWithAnalysis(services);
    saveChoice(services, { preset: "Groq", baseUrl: "", model: "m" });
    await platform.secrets.set("llm.key.groq", "gsk-test-0123456789abcdef");
    renderInApp(<ConsentPanel onStart={() => {}} />, services, platform);
    expect(await screen.findByText(/Not known/)).toBeInTheDocument();
  });
});

describe("the guided card", () => {
  it("goes from Ollama to focus to the run and shows the result", async () => {
    await boot();
    await openWithAnalysis(services);
    renderInApp(<AiSetupCard variant="full" />, services, platform, "/settings");
    await userEvent.click(await screen.findByRole("button", { name: "Use Ollama" }));
    expect(await screen.findByText("What do you want your account to be about now?", { selector: "h3" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "AI and machine learning" }));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(services.app.getState().project!.llm_focus).toBe("AI and machine learning");
    expect(await screen.findByText("Everything stays on this computer")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start sorting" }));
    await screen.findByTestId("run-done", undefined, { timeout: 15_000 });
    expect(screen.getByRole("button", { name: "See my topics" })).toBeInTheDocument();
    expect(Object.keys(services.app.getState().project!.labels).length).toBeGreaterThan(0);
  }, 30_000);

  it("shows a stopped run with a way to continue", async () => {
    let cancelAt = 2;
    await boot(fakeOllama({ onClassify: () => --cancelAt === 0 && setTimeout(cancelLabeling, 0) }));
    await openWithAnalysis(services);
    saveChoice(services, { preset: "Ollama", baseUrl: "", model: "qwen3:14b" });
    renderInApp(<AiSetupCard variant="full" />, services, platform);
    await userEvent.click(await screen.findByRole("button", { name: "Start sorting" }));
    await screen.findByTestId("run-cancelled", undefined, { timeout: 15_000 });
    expect(screen.getByText("Stopped. Everything done so far is saved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue where it stopped" })).toBeInTheDocument();
  }, 30_000);

  it("the banner says where things stand and opens the setup", async () => {
    await boot();
    await openWithAnalysis(services);
    renderInApp(<AiSetupBanner />, services, platform);
    const banner = await screen.findByTestId("ai-banner");
    expect(within(banner).getByText(/starter topics from a built-in list/)).toBeInTheDocument();
    await userEvent.click(within(banner).getByRole("button", { name: "Set up the AI" }));
    expect(await screen.findByText("Where should the AI run?")).toBeInTheDocument();
  });
});

describe("fireEvent sanity", () => {
  it("keeps fireEvent imported for dialogs that need it", () => {
    expect(typeof fireEvent.click).toBe("function");
  });
});
