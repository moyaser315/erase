import {
  CoreError,
  applyLabels,
  setTaxonomy,
  unclassified,
  type BuildTopicsResult,
  type ClassificationRun,
  type EstimateResult,
  type LlmJobConfig,
  type LlmProgress,
  type PostLabel,
  type ProjectState,
  type Taxonomy,
} from "@erase/core";
import { runAnalysis } from "../../state/analysis.ts";
import type { Services } from "../../state/services.tsx";
import { WorkerCancelled } from "../../worker/bridge.ts";
import {
  LABEL_CHUNK,
  choiceOf,
  effectiveBaseUrl,
  effectiveModel,
  hostLabel,
  isLocalChoice,
  presetByName,
  type AiChoice,
} from "./config.ts";
import { ensureLlmHost } from "./host.ts";
import { readKey } from "./keys.ts";
import { loadAiPrefs } from "./prefs.ts";
import { strings } from "./strings.ts";
import { useAiStore } from "./store.ts";

export const TASK_ID = "ai-labels";

/** Thrown when a run would leave this computer and the user has not agreed to this host. */
export class ConsentRequired extends Error {
  readonly host: string;
  constructor(host: string) {
    super(`consent needed to send posts to ${host}`);
    this.name = "ConsentRequired";
    this.host = host;
  }
}

export interface StartOptions {
  /** Rebuild the topic list even when the project has one (the user's edits are replaced). */
  rebuild?: boolean;
  /** The host the user agreed to send posts to, exactly as shown on the privacy screen. Required off this computer. */
  consentedHost?: string;
  /** Posts per group sent to the worker (default 100); tests use small groups. */
  chunkSize?: number;
}

export interface RunSummary {
  total: number;
  labeled: number;
  failed: number;
  cancelled: boolean;
}

/** The connection and run settings for a worker message. The key is read from the keychain right now and goes nowhere else. */
export async function buildJobConfig(services: Services, project: ProjectState, choice: AiChoice): Promise<LlmJobConfig> {
  const preset = presetByName(choice.preset);
  if (preset === null) throw new CoreError("llm_not_configured", "choose an AI provider first");
  const baseUrl = effectiveBaseUrl(choice);
  const model = effectiveModel(choice);
  if (baseUrl === "" || model === "") throw new CoreError("llm_not_configured", "choose an AI provider first");
  const config: LlmJobConfig = { preset: preset.name, baseUrl, model };
  if (preset.needs_key || !isLocalChoice(choice)) {
    const key = await readKey(services.platform, choice);
    if (key === null || key === "") {
      if (preset.needs_key) throw new CoreError("llm_key_missing", "no key saved for this provider");
    } else config.apiKey = key;
  }
  if (project.llm_focus.trim() !== "") config.focus = project.llm_focus.trim();
  const prices = (await loadAiPrefs(services.platform.files)).prices[preset.name];
  if (prices !== undefined) config.prices = prices;
  return config;
}

/** Saves the user's provider choice in the project (no key). */
export function saveChoice(services: Services, choice: AiChoice): void {
  services.app.getState().updateProject(null, (d) => {
    d.llm_preset = choice.preset;
    d.llm_base_url = choice.baseUrl;
    d.llm_model = choice.model;
  });
}

export function saveFocus(services: Services, focus: string): void {
  services.app.getState().updateProject(null, (d) => {
    d.llm_focus = focus.trim();
  });
}

/** A list the estimate can count before the real one exists: the right size, not the real names. */
function placeholderTaxonomy(): Taxonomy {
  const categories = Array.from({ length: 12 }, (_, i) => ({
    name: `Topic ${i + 1}`,
    description: "A short description of what this topic covers in the posts",
    group_ids: [],
    builtin: false,
  }));
  categories.push({ name: "No topic", description: "Reactions, greetings and posts without a topic", group_ids: [], builtin: true });
  return { categories, groups: [], provider: "", model: "" };
}

/** What a run would send and cost, without sending anything. Makes the posts' analysis first when needed. */
export async function estimateRun(services: Services, signal?: AbortSignal): Promise<EstimateResult> {
  const { app } = services;
  const project = app.getState().project;
  const choice = choiceOf(project);
  if (project === null || choice === null) throw new CoreError("llm_not_configured", "choose an AI provider first");
  if (app.getState().analysis === null && (await runAnalysis(services, signal ? { signal } : {})) === null) {
    throw new CoreError("archive_invalid", "no archive is open");
  }
  const llm = await buildJobConfig(services, project, choice);
  ensureLlmHost(services); // the estimate reads the label cache through the host
  const existing = project.taxonomy;
  return services.coreWorker().bridge.request<EstimateResult>(
    {
      type: "llmEstimate",
      llm,
      scope: existing ? "classify" : "all",
      taxonomy: existing ?? placeholderTaxonomy(),
    },
    signal ? { signal } : {},
  );
}

let active: AbortController | null = null;

/** A cancelled job needs a moment to wind down in the worker; asking again right away gets `worker_busy`. */
async function whenFree<T>(signal: AbortSignal, send: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof CoreError) || error.code !== "worker_busy" || attempt >= 40 || signal.aborted) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

export function isLabeling(): boolean {
  return active !== null;
}

/** Stops the running labeling. Posts already sorted stay saved; starting again continues. */
export function cancelLabeling(): void {
  active?.abort();
}

function isLlmProgress(event: unknown): event is LlmProgress {
  const stage = (event as { stage?: unknown } | null)?.stage;
  return stage === "name" || stage === "taxonomy" || stage === "classify";
}

function stageText(event: LlmProgress): string {
  if (event.stage === "name") return strings.run.naming(event.done, event.total);
  if (event.stage === "taxonomy") return strings.run.taxonomy;
  return strings.run.sorting(event.done, event.total);
}

/**
 * The labeling run: builds the topic list (when the project has none), then sorts every post that has no
 * label yet, 100 at a time, saving each group into the project as it arrives. Cancelling or crashing keeps
 * everything done; the label cache means finished batches are not sent again.
 */
export async function startLabeling(services: Services, options: StartOptions = {}): Promise<RunSummary> {
  const { app, tasks, platform } = services;
  const ui = useAiStore.store;
  if (active !== null) throw new CoreError("worker_busy", "a run is already going");
  const project0 = app.getState().project;
  const choice = choiceOf(project0);
  if (project0 === null || choice === null) throw new CoreError("llm_not_configured", "choose an AI provider first");
  if (!isLocalChoice(choice) && options.consentedHost !== hostLabel(choice)) throw new ConsentRequired(hostLabel(choice));

  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  ui.getState().setRun({ phase: "running", done: 0, total: 0, failed: 0, detail: strings.run.starting, error: null });
  tasks.getState().start({ id: TASK_ID, title: strings.run.taskTitle, detail: strings.run.starting, cancel: () => controller.abort() });
  void platform.keepAwake(true).catch(() => false);

  const progressTo = (fraction: number, detail: string): void => {
    tasks.getState().update(TASK_ID, { progress: Math.max(0, Math.min(1, fraction)), detail });
    ui.getState().setRun({ detail });
  };

  let sorted = 0;
  let failed = 0;
  let total = 0;
  try {
    const analysis = app.getState().analysis ?? (await runAnalysis(services, { signal }));
    if (analysis === null) throw signal.aborted ? new WorkerCancelled() : new CoreError("archive_invalid", "no archive is open");
    ensureLlmHost(services);
    const bridge = services.coreWorker().bridge;
    const llm = await buildJobConfig(services, app.getState().project!, choice);

    let taxonomy = app.getState().project!.taxonomy;
    const building = taxonomy === null || options.rebuild === true;
    const buildShare = building ? 0.1 : 0;
    if (building) {
      progressTo(0, strings.run.finding);
      const built = await whenFree(signal, () =>
        bridge.request<BuildTopicsResult>(
          { type: "buildTopics", llm },
          {
            signal,
            onProgress: (event) => {
              if (isLlmProgress(event)) {
                const f = event.total > 0 ? event.done / event.total : 0;
                progressTo(buildShare * (event.stage === "name" ? f * 0.8 : 0.8 + f * 0.2), stageText(event));
              }
            },
          },
        ),
      );
      taxonomy = built.taxonomy;
      app.getState().updateProject(null, (d) => setTaxonomy(d, built.taxonomy));
    }

    const ids = analysis.archive.posts.map((p) => p.id);
    const pending = unclassified(ids, app.getState().project!);
    total = pending.length;
    ui.getState().setRun({ total });
    const size = Math.max(1, options.chunkSize ?? LABEL_CHUNK);
    for (let at = 0; at < pending.length; at += size) {
      const chunk = pending.slice(at, at + size);
      const result = await whenFree(signal, () =>
        bridge.request<ClassificationRun>(
          { type: "classify", llm, taxonomy: taxonomy!, postIds: chunk },
          {
            signal,
            onProgress: (event) => {
              if (isLlmProgress(event) && event.stage === "classify") {
                const done = at + Math.min(event.done, chunk.length);
                progressTo(buildShare + (1 - buildShare) * (done / total), stageText({ ...event, done, total }));
              }
            },
          },
        ),
      );
      const record: Record<string, PostLabel> = {};
      for (const [id, label] of result.labels) record[id] = label;
      app.getState().updateProject(null, (d) => applyLabels(d, record));
      sorted += chunk.length - result.unclassified;
      failed += result.unclassified;
      ui.getState().setRun({ done: at + chunk.length, failed });
    }
    ui.getState().setRun({ phase: "done", done: total, detail: strings.run.finished });
    void platform.notify(strings.run.notifyTitle, strings.run.notifyBody).catch(() => undefined);
    return { total, labeled: sorted, failed, cancelled: false };
  } catch (error) {
    if (error instanceof WorkerCancelled || (error instanceof CoreError && error.code === "network_cancelled") || signal.aborted) {
      ui.getState().setRun({ phase: "cancelled", detail: strings.run.stopped });
      return { total, labeled: sorted, failed, cancelled: true };
    }
    ui.getState().setRun({ phase: "error", error, detail: "" });
    throw error;
  } finally {
    tasks.getState().finish(TASK_ID);
    void platform.keepAwake(false).catch(() => false);
    active = null;
    await app.getState().flush();
  }
}
