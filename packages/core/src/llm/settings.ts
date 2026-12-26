// LLM settings, presets and connections. Defaults and preset list are those of the Python prototype's
// `LlmSettings`. Settings may only make limits stricter (see `resolveLlmSettings`).

import { CoreError } from "../errors.ts";
import type { Origin } from "../net.ts";
import type { LlmConnection, LlmPreset } from "./types.ts";

export interface LlmSettings {
  presets: LlmPreset[];
  /** Preset used when a project has none. */
  preset: string;
  /** Seconds to wait for one answer; local models are slow. */
  timeoutS: number;
  /** Tries per request on 429, 529 and 5xx. */
  maxAttempts: number;
  /** First backoff; doubles on each retry. */
  backoffBaseS: number;
  backoffMaxS: number;
  /** Longest Retry-After honored inside a run; a longer one stops the run. */
  maxWaitS: number;
  concurrencyLocal: number;
  concurrencyCloud: number;
  temperature: number;
  /** Ollama context window in tokens. */
  numCtx: number;
  /** Answer token cap (Anthropic requires one). */
  maxOutputTokens: number;
  discoveryGroups: number;
  samplesPerGroup: number;
  sampleChars: number;
  taxonomyMin: number;
  taxonomyMax: number;
  /** Posts per classification request. */
  batchSize: number;
  postChars: number;
  contextChars: number;
  /** Re-sends of posts the model left out of a batch. */
  maxRetries: number;
  /** Characters per token for estimates; Arabic text tokenizes denser than English. */
  charsPerToken: number;
  outputTokensPerPost: number;
  outputTokensPerCall: number;
}

export const DEFAULT_PRESETS: readonly LlmPreset[] = [
  { name: "Ollama", kind: "ollama", base_url: "http://localhost:11434", model: "qwen3:14b", needs_key: false },
  { name: "LM Studio", kind: "openai_compatible", base_url: "http://localhost:1234/v1", model: "", needs_key: false },
  { name: "OpenAI", kind: "openai_compatible", base_url: "https://api.openai.com/v1", model: "", needs_key: true },
  {
    name: "Anthropic",
    kind: "anthropic",
    base_url: "https://api.anthropic.com",
    model: "claude-haiku-5-5",
    needs_key: true,
  },
  {
    name: "OpenRouter",
    kind: "openai_compatible",
    base_url: "https://openrouter.ai/api/v1",
    model: "",
    needs_key: true,
  },
  {
    name: "Groq",
    kind: "openai_compatible",
    base_url: "https://api.groq.com/openai/v1",
    model: "",
    needs_key: true,
  },
  {
    name: "DeepSeek",
    kind: "openai_compatible",
    base_url: "https://api.deepseek.com/v1",
    model: "",
    needs_key: true,
  },
  { name: "GLM", kind: "openai_compatible", base_url: "https://api.z.ai/api/paas/v4", model: "", needs_key: true },
  { name: "Custom", kind: "openai_compatible", base_url: "", model: "", needs_key: false },
];

export const DEFAULT_LLM_SETTINGS: Readonly<LlmSettings> = Object.freeze({
  presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
  preset: "Ollama",
  timeoutS: 600,
  maxAttempts: 4,
  backoffBaseS: 2,
  backoffMaxS: 60,
  maxWaitS: 300,
  concurrencyLocal: 1,
  concurrencyCloud: 4,
  temperature: 0,
  numCtx: 8192,
  maxOutputTokens: 4096,
  discoveryGroups: 30,
  samplesPerGroup: 15,
  sampleChars: 220,
  taxonomyMin: 8,
  taxonomyMax: 14,
  batchSize: 20,
  postChars: 280,
  contextChars: 200,
  maxRetries: 2,
  charsPerToken: 3,
  outputTokensPerPost: 40,
  outputTokensPerCall: 80,
});

const bad = (message: string): CoreError => new CoreError("llm_not_configured", message);

function intIn(name: string, value: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isInteger(value) || value < min || value > max) throw bad(`setting ${name} is out of range`);
  return value;
}

function numIn(name: string, value: number, min: number, max = Number.POSITIVE_INFINITY): number {
  if (!Number.isFinite(value) || value < min || value > max) throw bad(`setting ${name} is out of range`);
  return value;
}

/** The defaults with `overrides` applied and every value range-checked (same ranges as the prototype). */
export function resolveLlmSettings(overrides: Partial<LlmSettings> = {}): LlmSettings {
  const s: LlmSettings = { ...DEFAULT_LLM_SETTINGS, presets: DEFAULT_LLM_SETTINGS.presets.map((p) => ({ ...p })) };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined && key in s) (s as unknown as Record<string, unknown>)[key] = value;
  }
  if (s.presets.length === 0) throw bad("at least one preset is needed");
  if (!s.presets.some((p) => p.name === s.preset)) throw bad("preset must name one of the presets");
  numIn("timeoutS", s.timeoutS, Number.MIN_VALUE);
  intIn("maxAttempts", s.maxAttempts, 1, 10);
  numIn("backoffBaseS", s.backoffBaseS, Number.MIN_VALUE);
  numIn("backoffMaxS", s.backoffMaxS, Number.MIN_VALUE);
  numIn("maxWaitS", s.maxWaitS, Number.MIN_VALUE);
  intIn("concurrencyLocal", s.concurrencyLocal, 1, 4);
  intIn("concurrencyCloud", s.concurrencyCloud, 1, 8);
  numIn("temperature", s.temperature, 0, 2);
  intIn("numCtx", s.numCtx, 1024);
  intIn("maxOutputTokens", s.maxOutputTokens, 1);
  intIn("discoveryGroups", s.discoveryGroups, 2);
  intIn("samplesPerGroup", s.samplesPerGroup, 1);
  intIn("sampleChars", s.sampleChars, 20);
  intIn("taxonomyMin", s.taxonomyMin, 2);
  intIn("taxonomyMax", s.taxonomyMax, 2);
  if (s.taxonomyMin > s.taxonomyMax) throw bad("taxonomyMin must not exceed taxonomyMax");
  intIn("batchSize", s.batchSize, 1, 100);
  intIn("postChars", s.postChars, 20);
  intIn("contextChars", s.contextChars, 0);
  intIn("maxRetries", s.maxRetries, 0);
  numIn("charsPerToken", s.charsPerToken, Number.MIN_VALUE);
  intIn("outputTokensPerPost", s.outputTokensPerPost, 1);
  intIn("outputTokensPerCall", s.outputTokensPerCall, 1);
  return s;
}

/** The named preset, or the default one when the name is unknown or empty. */
export function findPreset(name: string, settings: LlmSettings): LlmPreset {
  const byName = new Map(settings.presets.map((p) => [p.name, p]));
  const found = byName.get(name) ?? byName.get(settings.preset);
  if (found === undefined) throw bad("no such preset");
  return found;
}

const URL_CHARS_RE = /^[!-[\]-~]+$/;
const LOOPBACK_V4_RE = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

function parseUrl(baseUrl: string): URL | null {
  if (!URL_CHARS_RE.test(baseUrl)) return null;
  try {
    return new URL(baseUrl);
  } catch {
    return null;
  }
}

/** True when the URL points at this machine, so nothing leaves it. */
export function isLocalUrl(baseUrl: string): boolean {
  const url = parseUrl(baseUrl.trim());
  if (url === null) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "::1" || LOOPBACK_V4_RE.test(host) || host.endsWith(".localhost");
}

/**
 * The URL's host and port. Throws `llm_base_url_invalid` unless it is http(s) with a host and no user name
 * or password, and https when it leaves this machine.
 */
export function checkBaseUrl(baseUrl: string): string {
  const url = parseUrl(baseUrl);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
    throw new CoreError("llm_base_url_invalid", "the base URL is not a valid http(s) URL");
  }
  if (url.username !== "" || url.password !== "" || baseUrl.includes("@")) {
    throw new CoreError("llm_base_url_invalid", "the base URL must not contain a user name or password");
  }
  if (url.protocol !== "https:" && !isLocalUrl(baseUrl)) {
    throw new CoreError("llm_base_url_invalid", "the base URL must be https unless it points at this machine");
  }
  return url.host;
}

/**
 * The keychain entry whose key is sent to `baseUrl`, or null when no key is (a local server of a preset that
 * needs none). A keyed preset has one entry, used only with its own fixed URL; any other preset has one entry
 * per host, so a key saved for one host is never read for another.
 */
export function keyEntry(preset: LlmPreset, baseUrl: string): string | null {
  if (preset.needs_key) return preset.name;
  const host = checkBaseUrl(baseUrl);
  return isLocalUrl(baseUrl) ? null : `${preset.name} @ ${host}`;
}

/**
 * A complete connection; an empty base URL or model takes the preset's. A keyed preset always uses its own
 * base URL, whatever the screen or a project file says.
 */
export function buildConnection(
  presetName: string,
  baseUrl: string,
  model: string,
  settings: LlmSettings,
): LlmConnection {
  const preset = findPreset(presetName, settings);
  const url = preset.needs_key ? preset.base_url : baseUrl.trim() || preset.base_url;
  const name = model.trim() || preset.model;
  if (url === "" || name === "") throw new CoreError("llm_not_configured", "choose a provider, base URL and model");
  checkBaseUrl(url);
  const local = isLocalUrl(url);
  return {
    preset: preset.name,
    kind: preset.kind,
    base_url: url,
    model: name,
    local,
    concurrency: local ? settings.concurrencyLocal : settings.concurrencyCloud,
  };
}

/** `netloc` of a URL as Python's `urlsplit` gives it, minus any `user:pw@`. */
export function hostOf(baseUrl: string): string {
  const match = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(baseUrl);
  const netloc = match?.[1] ?? "";
  const host = netloc.slice(netloc.lastIndexOf("@") + 1);
  return host === "" ? baseUrl : host;
}

/** Provider identity for cache keys and project files: kind and host, no key. */
export function providerId(connection: Pick<LlmConnection, "kind" | "base_url">): string {
  return `${connection.kind}@${hostOf(connection.base_url)}`;
}

/** The origin the guarded fetcher must allow for this connection (`guardFetcher(fetcher, [origin])`). */
export function connectionOrigin(connection: Pick<LlmConnection, "base_url">): Origin {
  return new URL(connection.base_url).origin;
}
