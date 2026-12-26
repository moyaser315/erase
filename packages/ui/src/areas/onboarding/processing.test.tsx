import { CoreError, type Analysis } from "@erase/core";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL_TOTAL_BYTES } from "../../model/index.ts";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PlatformProvider } from "../../platform/context.tsx";
import { analysisFraction, processArchive, initialSteps, type ProcessDeps, type StepId, type StepPatch } from "./process-archive.ts";
import { busiestYear, ProcessingScreen } from "./ProcessingScreen.tsx";
import { fakeZip, makeSummary, renderOnboarding } from "./onboarding-test-utils.tsx";
import { useOnboardingStore } from "./store.ts";
import { createServices, ServicesProvider, type Services } from "../../state/services.tsx";
import { memoryPlatform } from "../../platform/memory.ts";

const pick = { kind: "zip" as const, name: "a.zip", bytes: fakeZip(["data/tweets.js"]) };
const analysis = {} as Analysis;

function deps(overrides: Partial<ProcessDeps> = {}): ProcessDeps {
  return {
    confirmArchive: vi.fn(async () => undefined),
    modelStatus: vi.fn(async () => "ready" as const),
    downloadModel: vi.fn(async () => undefined),
    runAnalysis: vi.fn(async () => analysis),
    ...overrides,
  };
}

beforeEach(() => {
  useOnboardingStore.store.setState({ pick: null, summary: null, demo: false, showBanner: false, sourceId: "x" });
});

describe("processArchive", () => {
  it("runs the three steps in order, skipping the model where there is none", async () => {
    const services = createServices(memoryPlatform(), {});
    const steps: Array<[StepId, StepPatch]> = [];
    const d = deps();
    await processArchive(services, pick, makeSummary(), { signal: new AbortController().signal, onStep: (id, p) => steps.push([id, p]), deps: d });
    expect(steps.map(([id, p]) => `${id}:${p.status ?? ""}`).filter((s) => !s.endsWith(":"))).toEqual([
      "read:running",
      "read:done",
      "model:skipped",
      "analyze:running",
      "analyze:done",
    ]);
    expect(d.downloadModel).not.toHaveBeenCalled();
  });

  it("downloads the model once when it is missing and reports bytes", async () => {
    const services = createServices(memoryPlatform({ os: "macos", modelBaseUrl: "/models/" }), {});
    const patches: StepPatch[] = [];
    const d = deps({
      modelStatus: vi.fn(async () => "missing" as const),
      downloadModel: vi.fn(async (_p, o) => {
        o?.onProgress?.({ file: "x", loadedBytes: 1000, totalBytes: 4000 });
      }),
    });
    await processArchive(services, pick, makeSummary(), {
      signal: new AbortController().signal,
      onStep: (id, p) => id === "model" && patches.push(p),
      deps: d,
    });
    expect(d.downloadModel).toHaveBeenCalledTimes(1);
    expect(patches.some((p) => p.progress === 0.25 && p.loadedBytes === 1000)).toBe(true);
  });

  it("stops with network_cancelled when cancelled", async () => {
    const services = createServices(memoryPlatform(), {});
    const controller = new AbortController();
    const d = deps({ runAnalysis: vi.fn(async () => null) });
    controller.abort();
    await expect(
      processArchive(services, pick, makeSummary(), { signal: controller.signal, onStep: () => undefined, deps: d }),
    ).rejects.toMatchObject({ code: "network_cancelled" });
  });

  it("maps worker events onto one bar", () => {
    expect(analysisFraction({ stage: "parse", done: 1, total: 1 })).toBeCloseTo(0.05);
    expect(analysisFraction({ stage: "embed", done: 50, total: 100 })).toBeCloseTo(0.45);
    expect(analysisFraction({ stage: "score", done: 1, total: 1 })).toBe(1);
    expect(analysisFraction({ stage: "model", progress: { status: "progress", progress: 5 } } as never)).toBeNull();
    expect(initialSteps().analyze.status).toBe("waiting");
  });
});

describe("busiest year", () => {
  it("picks the year with most posts", () => {
    expect(busiestYear(makeSummary())).toEqual({ year: "2018", count: 800 });
    expect(busiestYear(makeSummary({ postsPerYear: {} }))).toBeNull();
  });
});

function setup(d: ProcessDeps, summaryOverrides = {}, platformOs: "web" | "macos" = "macos") {
  useOnboardingStore.store.getState().setArchive(pick, makeSummary(summaryOverrides));
  // The desktop app has a model folder; the in-memory "web" dev platform has none.
  const platform = memoryPlatform({ os: platformOs, modelBaseUrl: platformOs === "web" ? null : "/models/" });
  const services = createServices(platform, { saveDelayMs: 5 });
  return { services, platform, d };
}

function mount(services: Services, d: ProcessDeps) {
  return render(
    <PlatformProvider platform={services.platform}>
      <ServicesProvider services={services}>
        <MemoryRouter initialEntries={["/welcome/processing"]}>
          <Routes>
            <Route path="/welcome/processing" element={<ProcessingScreen deps={d} />} />
            <Route path="/story" element={<div data-testid="story-stub" />} />
            <Route path="/welcome/archive" element={<div data-testid="archive-stub" />} />
          </Routes>
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
}

describe("processing screen", () => {
  it("shows the model size, early tiles and a bar per step, then lands on the story with the banner", async () => {
    let finishModel: () => void = () => undefined;
    let reportProgress: (n: number) => void = () => undefined;
    let finishAnalysis: () => void = () => undefined;
    const d = deps({
      modelStatus: vi.fn(async () => "missing" as const),
      downloadModel: vi.fn(
        (_p, o) =>
          new Promise<void>((resolve) => {
            reportProgress = (n) => o?.onProgress?.({ file: "m", loadedBytes: n, totalBytes: MODEL_TOTAL_BYTES });
            finishModel = resolve;
          }),
      ),
      runAnalysis: vi.fn(
        () =>
          new Promise<Analysis>((resolve) => {
            finishAnalysis = () => resolve(analysis);
          }),
      ),
    });
    const { services } = setup(d);
    mount(services, d);
    await waitFor(() => expect(screen.getByTestId("step-model")).toHaveAttribute("data-status", "running"));
    expect(screen.getByTestId("step-model")).toHaveTextContent("about 135 MB");
    expect(screen.getByTestId("step-read")).toHaveAttribute("data-status", "done");
    expect(screen.getAllByRole("progressbar").length).toBeGreaterThanOrEqual(2);
    const tiles = screen.getAllByTestId("stat-tile").map((t) => t.textContent);
    expect(tiles.join(" ")).toContain("Years on X");
    expect(tiles.join(" ")).toContain("3,248");
    expect(tiles.join(" ")).toContain("2018");
    act(() => reportProgress(40_000_000));
    expect(screen.getByTestId("step-model")).toHaveTextContent("40 MB of 135 MB");
    await act(async () => finishModel());
    await waitFor(() => expect(screen.getByTestId("step-analyze")).toHaveAttribute("data-status", "running"));
    expect(screen.getByTestId("step-analyze")).toHaveTextContent("1 to 2 minutes");
    await act(async () => finishAnalysis());
    expect(await screen.findByTestId("story-stub")).toBeInTheDocument();
    expect(useOnboardingStore.store.getState().showBanner).toBe(true);
    expect(useOnboardingStore.store.getState().pick).toBeNull();
    expect(platform_awake(services)).toBe(false);
  });

  it("cancels, tells nothing was lost and can start again", async () => {
    let calls = 0;
    const d = deps({
      runAnalysis: vi.fn(
        (_s, o) =>
          new Promise<Analysis | null>((resolve) => {
            calls++;
            if (calls > 1) resolve(analysis);
            o?.signal?.addEventListener("abort", () => resolve(null));
          }),
      ),
    });
    const { services } = setup(d);
    mount(services, d);
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(screen.getByTestId("step-analyze")).toHaveAttribute("data-status", "running"));
    fireEvent.click(cancel);
    expect(await screen.findByTestId("processing-cancelled")).toHaveTextContent("Nothing was lost");
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(await screen.findByTestId("story-stub")).toBeInTheDocument();
  });

  it("shows a plain-English error with a retry", async () => {
    const d = deps({
      runAnalysis: vi.fn().mockRejectedValueOnce(new CoreError("network_failed", "x")).mockResolvedValue(analysis),
    });
    const { services } = setup(d);
    mount(services, d);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't connect");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("story-stub")).toBeInTheDocument();
  });

  it("shows the tiles for Arabic and mixed archives without breaking", async () => {
    const d = deps({ runAnalysis: vi.fn(() => new Promise<Analysis>(() => undefined)) });
    const { services } = setup(d, { displayName: "مرحبا Mohamed", handle: "ar_user" });
    mount(services, d);
    await waitFor(() => expect(screen.getByTestId("step-analyze")).toHaveAttribute("data-status", "running"));
    expect(screen.getAllByTestId("stat-tile")).toHaveLength(3);
  });

  it("goes back to the drop zone when there is no archive", async () => {
    const d = deps();
    const platform = memoryPlatform();
    mount(createServices(platform, {}), d);
    expect(await screen.findByTestId("archive-stub")).toBeInTheDocument();
  });
});

function platform_awake(services: Services): boolean {
  return (services.platform as ReturnType<typeof memoryPlatform>).memory.awake;
}
