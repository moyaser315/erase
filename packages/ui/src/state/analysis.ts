import type { Analysis, AnalyzeRequestOptions, WorkerProgress } from "@erase/core";
import { ensureLlmHost } from "../features/ai/host.ts";
import { embedderConfig } from "../worker/clients.ts";
import type { Services } from "./services.tsx";


/**
 * Runs the core analysis on the open account's stored archive and puts the result in the app store.
 * Reports through a background task (`task-id` "analysis"). Returns the analysis, or `null` when
 * cancelled or when no archive was kept.
 */
export async function runAnalysis(
  services: Services,
  options: { signal?: AbortSignal; analyze?: AnalyzeRequestOptions; onProgress?: (e: WorkerProgress) => void } = {},
): Promise<Analysis | null> {
  const { app, tasks, platform } = services;
  const input = await app.getState().storedArchive();
  if (input === null) return null;
  const modelUrl = await platform.modelBaseUrl();
  // The worker reads and saves post vectors through the host, so reopening the account skips the model.
  ensureLlmHost(services);
  const project = app.getState().project;
  const taskId = "analysis";
  const controller = new AbortController();
  options.signal?.addEventListener("abort", () => controller.abort(), { once: true });
  tasks.getState().start({
    id: taskId,
    title: "Reading your posts",
    detail: "Starting",
    cancel: () => controller.abort(),
  });
  try {
    const analysis = await services.coreWorker().analyze(
      input,
      {
        ...(project ? { k: project.k } : {}),
        ...options.analyze,
        embedder: embedderConfig(platform.wasmPath, modelUrl, {
          // Desktop: read with the helper's native runtime (in-page only if it fails).
          ...(platform.nativeEmbedding !== undefined && platform.sidecar !== undefined ? { engine: "native" as const } : {}),
          ...options.analyze?.embedder,
        }),
      },
      {
        signal: controller.signal,
        onProgress: (event) => {
          options.onProgress?.(event);
          if ("progress" in event) {
            const fraction = event.progress.progress;
            tasks.getState().update(taskId, { detail: "Getting the language model ready", ...(typeof fraction === "number" ? { progress: fraction / 100 } : {}) });
          } else if (event.total > 0) {
            tasks.getState().update(taskId, { detail: stageLabel(event.stage), progress: event.done / event.total });
          } else tasks.getState().update(taskId, { detail: stageLabel(event.stage) });
        },
      },
    );
    app.getState().setAnalysis(analysis);
    return analysis;
  } catch (error) {
    if ((error as Error).name === "WorkerCancelled") return null;
    throw error;
  } finally {
    tasks.getState().finish(taskId);
  }
}

function stageLabel(stage: string): string {
  switch (stage) {
    case "parse":
      return "Reading your archive";
    case "embed":
      return "Understanding your posts";
    case "cluster":
      return "Finding topics";
    case "label":
      return "Naming topics";
    case "score":
      return "Sorting posts";
    default:
      return "Working";
  }
}
