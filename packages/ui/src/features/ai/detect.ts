import {
  CoreError,
  LOCAL_LLM_ORIGINS,
  buildConnection,
  checkConnection,
  connectionOrigin,
  createLlmClient,
  resolveLlmSettings,
  type LlmCheck,
} from "@erase/core";
import type { Platform } from "../../platform/types.ts";
import { OLLAMA_MODELS, OLLAMA_URL, effectiveBaseUrl, type AiChoice } from "./config.ts";
import { readKey } from "./keys.ts";

export type OllamaState =
  /** Ollama answers and has a model erase can use. */
  | { kind: "ready"; model: string; models: string[] }
  /** Ollama answers but has no suitable model. */
  | { kind: "no-model"; models: string[] }
  /** Nothing answered on this computer: not installed, or not running. */
  | { kind: "not-found" };

function hasModel(names: readonly string[], model: string): boolean {
  return names.includes(model) || names.includes(`${model}:latest`);
}

/** Looks for Ollama on this computer (one quick request to its local address, no retries). */
export async function detectOllama(platform: Platform, signal?: AbortSignal): Promise<OllamaState> {
  const fetcher = platform.fetcher(LOCAL_LLM_ORIGINS);
  let names: string[];
  try {
    const response = await fetcher({
      url: `${OLLAMA_URL}/api/tags`,
      method: "GET",
      timeoutMs: 3000,
      ...(signal ? { signal } : {}),
    });
    if (response.status !== 200) return { kind: "not-found" };
    const body = JSON.parse(await response.text()) as { models?: Array<{ name?: unknown }> };
    names = (body.models ?? []).flatMap((m) => (typeof m.name === "string" ? [m.name] : []));
  } catch (error) {
    if (error instanceof CoreError && error.code === "network_cancelled") throw error;
    return { kind: "not-found" };
  }
  for (const { model } of OLLAMA_MODELS) {
    if (hasModel(names, model)) return { kind: "ready", model, models: names };
  }
  return { kind: "no-model", models: names };
}

/**
 * Tests a provider: reachable, key accepted, model there. One try, no waiting. Never throws for a
 * provider problem; the result says what is wrong (`error` is a core error code).
 */
export async function testConnection(platform: Platform, choice: AiChoice, signal?: AbortSignal): Promise<LlmCheck> {
  const settings = resolveLlmSettings({ maxAttempts: 1 });
  try {
    const connection = buildConnection(choice.preset, effectiveBaseUrl(choice), choice.model, settings);
    const apiKey = await readKey(platform, choice);
    const keyed = settings.presets.find((p) => p.name === choice.preset)?.needs_key === true;
    if (keyed && (apiKey === null || apiKey === "")) return { status: "unavailable", error: "llm_key_missing", models: [] };
    const fetcher = platform.fetcher([connectionOrigin(connection)]);
    const client = createLlmClient(connection, settings, { fetcher, ...(apiKey ? { apiKey } : {}) });
    return await checkConnection(client, signal);
  } catch (error) {
    if (error instanceof CoreError && error.code !== "network_cancelled") {
      return { status: "unavailable", error: error.code, models: [] };
    }
    throw error;
  }
}
