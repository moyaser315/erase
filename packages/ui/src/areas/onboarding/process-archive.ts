import { CoreError, type Analysis, type WorkerProgress } from "@erase/core";
import { downloadModel, modelStatus, type ModelProgress } from "../../model/index.ts";
import type { ArchivePick } from "../../platform/types.ts";
import { runAnalysis } from "../../state/analysis.ts";
import { confirmArchive } from "../../state/open-archive.ts";
import type { Services } from "../../state/services.tsx";
import type { ArchiveSummary } from "../../state/summary.ts";

export type StepId = "read" | "model" | "analyze";
export type StepStatus = "waiting" | "running" | "done" | "skipped";

export interface StepState {
  status: StepStatus;
  /** 0 to 1, or `null` when the length of the work is unknown. */
  progress: number | null;
  /** The stage or note shown under the bar. */
  detail: string;
}

export type StepPatch = Partial<StepState> & { etaSeconds?: number | null; loadedBytes?: number; totalBytes?: number };

export interface ProcessDeps {
  confirmArchive: typeof confirmArchive;
  modelStatus: typeof modelStatus;
  downloadModel: typeof downloadModel;
  runAnalysis: typeof runAnalysis;
}

export const realDeps: ProcessDeps = { confirmArchive, modelStatus, downloadModel, runAnalysis };

export function initialSteps(): Record<StepId, StepState> {
  return {
    read: { status: "waiting", progress: null, detail: "" },
    model: { status: "waiting", progress: null, detail: "" },
    analyze: { status: "waiting", progress: null, detail: "" },
  };
}

/** Where each analysis stage sits on the bar of the last step (embedding takes nearly all the time). */
const STAGE_RANGE: Record<string, readonly [number, number]> = {
  parse: [0, 0.05],
  embed: [0.05, 0.85],
  cluster: [0.85, 0.92],
  label: [0.92, 0.96],
  score: [0.96, 1],
};

/** The 0..1 position on the "Understanding your posts" bar for a worker event, or `null` for model-loading events. */
export function analysisFraction(event: WorkerProgress): number | null {
  if ("progress" in event) return null;
  const range = STAGE_RANGE[event.stage];
  if (range === undefined) return event.stage === "done" ? 1 : null;
  const within = event.total > 0 ? Math.min(1, event.done / event.total) : 0;
  return range[0] + (range[1] - range[0]) * within;
}

export interface ProcessOptions {
  signal: AbortSignal;
  onStep(id: StepId, patch: StepPatch): void;
  deps?: ProcessDeps;
}

function cancelled(): CoreError {
  return new CoreError("network_cancelled", "stopped by the user");
}

/**
 * The three first-run steps in order: save the archive on this computer, get the language model once
 * (skipped where there is none), then run the analysis. Throws `network_cancelled` when stopped.
 */
export async function processArchive(
  services: Services,
  pick: ArchivePick,
  summary: ArchiveSummary,
  options: ProcessOptions,
): Promise<Analysis> {
  const { signal, onStep } = options;
  const deps = options.deps ?? realDeps;
  const { platform } = services;

  onStep("read", { status: "running", progress: null });
  await deps.confirmArchive(services, summary, pick);
  onStep("read", { status: "done", progress: 1 });
  if (signal.aborted) throw cancelled();

  // A platform without a local model folder (the in-memory dev platform) skips the download.
  const noModel = (await platform.modelBaseUrl()) === null;
  if (noModel) onStep("model", { status: "skipped", progress: 1 });
  else if ((await deps.modelStatus(platform)) === "ready") onStep("model", { status: "done", progress: 1, detail: "ready" });
  else {
    onStep("model", { status: "running", progress: 0 });
    await deps.downloadModel(platform, {
      signal,
      onProgress: (p: ModelProgress) =>
        onStep("model", { progress: p.totalBytes > 0 ? p.loadedBytes / p.totalBytes : null, loadedBytes: p.loadedBytes, totalBytes: p.totalBytes }),
    });
    onStep("model", { status: "done", progress: 1 });
  }
  if (signal.aborted) throw cancelled();

  const started = Date.now();
  onStep("analyze", { status: "running", progress: 0, detail: "parse" });
  const analysis = await deps.runAnalysis(services, {
    signal,
    onProgress: (event) => {
      const fraction = analysisFraction(event);
      const stage = "progress" in event ? "model" : event.stage;
      const patch: StepPatch = { detail: stage };
      if (fraction !== null) {
        patch.progress = fraction;
        const elapsed = (Date.now() - started) / 1000;
        patch.etaSeconds = fraction >= 0.05 && elapsed >= 2 ? Math.round((elapsed / fraction) * (1 - fraction)) : null;
      }
      onStep("analyze", patch);
    },
  });
  if (analysis === null) throw signal.aborted ? cancelled() : new CoreError("archive_invalid", "the archive could not be read");
  onStep("analyze", { status: "done", progress: 1, etaSeconds: null });
  return analysis;
}
