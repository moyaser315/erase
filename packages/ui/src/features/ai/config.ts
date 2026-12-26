import { DEFAULT_LLM_SETTINGS, DEFAULT_PRESETS, isLocalUrl, keyEntry, type LlmPreset, type ProjectState } from "@erase/core";

/** Ollama's default model for erase and the smaller one for computers with little memory. */
export const OLLAMA_MODELS = [
  { model: "qwen3:14b", sizeGb: 9, memoryGb: 16, label: "Best quality" },
  { model: "qwen3:8b", sizeGb: 5, memoryGb: 8, label: "Smaller and faster" },
] as const;

export const OLLAMA_URL = "http://localhost:11434";
export const OLLAMA_PRESET = "Ollama";
export const CUSTOM_PRESET = "Custom";

/** What the user picked, kept in the project (`llm_preset`, `llm_base_url`, `llm_model`). No key here. */
export interface AiChoice {
  preset: string;
  baseUrl: string;
  model: string;
}

/** Providers shown under "Use an AI service": the presets that need a key, then Custom. */
export function servicePresets(): LlmPreset[] {
  return [...DEFAULT_PRESETS.filter((p) => p.needs_key), ...DEFAULT_PRESETS.filter((p) => p.name === CUSTOM_PRESET)];
}

export function presetByName(name: string): LlmPreset | null {
  return DEFAULT_PRESETS.find((p) => p.name === name) ?? null;
}

/** The choice stored in a project, or null when none was made. */
export function choiceOf(project: Pick<ProjectState, "llm_preset" | "llm_base_url" | "llm_model"> | null): AiChoice | null {
  if (project === null || project.llm_preset === "") return null;
  return { preset: project.llm_preset, baseUrl: project.llm_base_url, model: project.llm_model };
}

/** The base URL a choice really uses (a keyed preset always its own). */
export function effectiveBaseUrl(choice: AiChoice): string {
  const preset = presetByName(choice.preset);
  if (preset === null) return choice.baseUrl;
  return preset.needs_key ? preset.base_url : choice.baseUrl.trim() || preset.base_url;
}

export function effectiveModel(choice: AiChoice): string {
  return choice.model.trim() || presetByName(choice.preset)?.model || "";
}

/** True when nothing leaves this computer. */
export function isLocalChoice(choice: AiChoice): boolean {
  const url = effectiveBaseUrl(choice);
  return url !== "" && isLocalUrl(url);
}

/** `api.openai.com`, `localhost:11434` */
export function hostLabel(choice: AiChoice): string {
  try {
    return new URL(effectiveBaseUrl(choice)).host;
  } catch {
    return "";
  }
}

/** Name of the keychain entry for a choice, or null when it needs no key. One per preset (and per host for Custom). */
export function secretNameFor(choice: AiChoice): string | null {
  const preset = presetByName(choice.preset);
  if (preset === null) return null;
  let entry: string | null;
  try {
    entry = keyEntry(preset, effectiveBaseUrl(choice));
  } catch {
    return null;
  }
  if (entry === null) return null;
  const slug = entry
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `llm.key.${slug}`.slice(0, 80);
}

/** Longest focus text the worker accepts. */
export const MAX_FOCUS_CHARS = 2000;

/** Posts per labeling call: progress, saving and cancelling happen between calls. */
export const LABEL_CHUNK = 100;

export const SMALL_BATCH = DEFAULT_LLM_SETTINGS.batchSize;
