// Worker messages for the AI-topics steps: types and strict validation of what the page sends, plus the small
// pieces the handler needs (layered label cache, estimate sums). Validation helpers are shared with
// `worker-handler.ts`.

import { CoreError } from "./errors.ts";
import { DEFAULT_LLM_SETTINGS, type LlmSettings } from "./llm/settings.ts";
import { copyLabel, type LabelCache } from "./llm/cache.ts";
import type {
  Category,
  DiscoveryGroup,
  LlmCheck,
  LlmEstimate,
  LlmPrices,
  LlmProgress,
  NamedGroup,
  PostLabel,
  Taxonomy,
  ClassificationRun,
} from "./llm/types.ts";
import { NO_TOPIC } from "./llm/types.ts";

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
export const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
export const isPositiveInt = (v: unknown): v is number => isInt(v) && v > 0;
export const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isStr = (max: number) => (v: unknown) => typeof v === "string" && v.length <= max;

export function bad(what: string): never {
  throw new CoreError("worker_message_invalid", `invalid worker message: ${what}`);
}

/** Copy the allow-listed keys of `src` that are present, each checked; anything else is dropped. */
export function pick<T extends object>(src: unknown, what: string, checks: Record<string, (v: unknown) => boolean>): T {
  if (src === undefined) return {} as T;
  if (!isObj(src)) bad(what);
  const out: Obj = {};
  for (const [key, check] of Object.entries(checks)) {
    if (!Object.hasOwn(src, key) || src[key] === undefined) continue;
    if (!check(src[key])) bad(`${what}.${key}`);
    out[key] = src[key];
  }
  return out as T;
}

/** Settings a message may lower or tune; rate limits can only go down from the defaults. */
export type LlmSettingsOverrides = Partial<
  Pick<
    LlmSettings,
    | "timeoutS"
    | "maxAttempts"
    | "concurrencyLocal"
    | "concurrencyCloud"
    | "discoveryGroups"
    | "samplesPerGroup"
    | "sampleChars"
    | "taxonomyMin"
    | "taxonomyMax"
    | "batchSize"
    | "postChars"
    | "contextChars"
    | "maxRetries"
  >
>;

/** The connection and run settings a message carries. `apiKey` is used for this job only and never echoed. */
export interface LlmJobConfig {
  /** A preset name (`Ollama`, `OpenAI`, `Custom`, ...). */
  preset: string;
  /** Empty or omitted: the preset's. A keyed preset always uses its own. */
  baseUrl?: string;
  /** Empty or omitted: the preset's. */
  model?: string;
  /** From the OS keychain, read just before sending. Omitted for local servers. */
  apiKey?: string;
  /** What the user wants to keep (relevance); empty means no relevance question. */
  focus?: string;
  prices?: LlmPrices;
  settings?: LlmSettingsOverrides;
}

export type EstimateScope = "naming" | "classify" | "all";

export type LlmWorkerRequest =
  | { id: number; type: "llmHealth"; llm: LlmJobConfig }
  | { id: number; type: "llmEstimate"; llm: LlmJobConfig; scope?: EstimateScope; postIds?: string[]; taxonomy?: Taxonomy }
  | { id: number; type: "discover"; options?: Pick<LlmSettingsOverrides, "discoveryGroups" | "samplesPerGroup" | "sampleChars"> }
  | { id: number; type: "nameGroups"; llm: LlmJobConfig }
  | { id: number; type: "buildTaxonomy"; llm: LlmJobConfig }
  /** discover (if needed) → nameGroups → buildTaxonomy, with progress. */
  | { id: number; type: "buildTopics"; llm: LlmJobConfig }
  | { id: number; type: "classify"; llm: LlmJobConfig; taxonomy?: Taxonomy; postIds?: string[] };

export interface DiscoverResult {
  groups: DiscoveryGroup[];
  /** Embedded posts with a topic (grouped) and without (the rule answers them). */
  topical: number;
  noTopic: number;
}

export interface EstimateResult {
  naming: LlmEstimate | null;
  classify: LlmEstimate | null;
  /** Sum of the parts that were asked for. */
  total: LlmEstimate;
}

export interface BuildTopicsResult {
  groups: NamedGroup[];
  taxonomy: Taxonomy;
}

export type LlmWorkerResult = LlmCheck | EstimateResult | DiscoverResult | NamedGroup[] | Taxonomy | BuildTopicsResult | ClassificationRun;
export type LlmWorkerProgress = LlmProgress;

const MAX_KEY = 4096;
const MAX_POST_IDS = 2_000_000;

const settingChecks = {
  timeoutS: (v: unknown) => isFiniteNumber(v) && v > 0 && v <= DEFAULT_LLM_SETTINGS.timeoutS,
  maxAttempts: (v: unknown) => isPositiveInt(v) && v <= DEFAULT_LLM_SETTINGS.maxAttempts,
  concurrencyLocal: (v: unknown) => isPositiveInt(v) && v <= DEFAULT_LLM_SETTINGS.concurrencyLocal,
  concurrencyCloud: (v: unknown) => isPositiveInt(v) && v <= DEFAULT_LLM_SETTINGS.concurrencyCloud,
  discoveryGroups: (v: unknown) => isPositiveInt(v) && v <= 200,
  samplesPerGroup: (v: unknown) => isPositiveInt(v) && v <= 100,
  sampleChars: (v: unknown) => isPositiveInt(v) && v <= 2000,
  taxonomyMin: (v: unknown) => isPositiveInt(v) && v <= 100,
  taxonomyMax: (v: unknown) => isPositiveInt(v) && v <= 100,
  batchSize: (v: unknown) => isPositiveInt(v) && v <= 100,
  postChars: (v: unknown) => isPositiveInt(v) && v <= 4000,
  contextChars: (v: unknown) => isInt(v) && v >= 0 && v <= 4000,
  maxRetries: (v: unknown) => isInt(v) && v >= 0 && v <= 5,
};

const price = (v: unknown): boolean => v === null || (isFiniteNumber(v) && v >= 0 && v <= 1e6);

export function parseLlmConfig(v: unknown, what = "llm"): LlmJobConfig {
  if (!isObj(v)) bad(what);
  const cfg = pick<LlmJobConfig>(v, what, {
    preset: isStr(100),
    baseUrl: isStr(2048),
    model: isStr(300),
    // No whitespace or control characters: the key ends up in a header.
    apiKey: (x) => typeof x === "string" && x.length <= MAX_KEY && !/[\s\0-\x1f\x7f]/.test(x),
    focus: isStr(2000),
    prices: isObj,
    settings: isObj,
  });
  if (typeof cfg.preset !== "string" || cfg.preset === "") bad(`${what}.preset`);
  if (cfg.prices !== undefined) {
    const p = pick<Partial<LlmPrices>>(cfg.prices, `${what}.prices`, {
      input_usd_per_mtok: price,
      output_usd_per_mtok: price,
    });
    cfg.prices = { input_usd_per_mtok: p.input_usd_per_mtok ?? null, output_usd_per_mtok: p.output_usd_per_mtok ?? null };
  }
  if (cfg.settings !== undefined) cfg.settings = pick(cfg.settings, `${what}.settings`, settingChecks);
  return cfg;
}

export function parseDiscoverOptions(v: unknown): Pick<LlmSettingsOverrides, "discoveryGroups" | "samplesPerGroup" | "sampleChars"> {
  const { discoveryGroups, samplesPerGroup, sampleChars } = settingChecks;
  return pick(v, "options", { discoveryGroups, samplesPerGroup, sampleChars });
}

export function parsePostIds(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > MAX_POST_IDS || !v.every((id) => typeof id === "string" && id.length <= 64)) {
    bad("postIds");
  }
  return v as string[];
}

/** A taxonomy sent by the page (edited by the user); rebuilt field by field. */
export function parseTaxonomy(v: unknown): Taxonomy {
  if (!isObj(v)) bad("taxonomy");
  const t = pick<Taxonomy>(v, "taxonomy", {
    categories: (x) => Array.isArray(x) && x.length >= 1 && x.length <= 200,
    groups: (x) => Array.isArray(x) && x.length <= 1000,
    provider: isStr(300),
    model: isStr(300),
  });
  if (t.categories === undefined) bad("taxonomy.categories");
  const categories: Category[] = (t.categories as unknown[]).map((c, i) => {
    const o = pick<Category>(c, `taxonomy.categories[${i}]`, {
      name: (x) => typeof x === "string" && x.trim() !== "" && x.length <= 200,
      description: isStr(1000),
      group_ids: (x) => Array.isArray(x) && x.length <= 1000 && x.every(isInt),
      builtin: isBool,
    });
    if (o.name === undefined) bad(`taxonomy.categories[${i}].name`);
    return { name: o.name, description: o.description ?? "", group_ids: [...(o.group_ids ?? [])], builtin: o.builtin ?? false };
  });
  const names = new Set<string>();
  for (const c of categories) {
    const key = c.name.toLowerCase();
    if (names.has(key)) bad("taxonomy.categories names must be unique");
    names.add(key);
  }
  if (!categories.some((c) => c.name === NO_TOPIC)) bad(`taxonomy.categories needs "${NO_TOPIC}"`);
  const groups: NamedGroup[] = ((t.groups as unknown[] | undefined) ?? []).map((g, i) => {
    const o = pick<NamedGroup>(g, `taxonomy.groups[${i}]`, {
      id: isInt,
      size: isInt,
      name: isStr(300),
      description: isStr(1000),
      coherent: isBool,
    });
    if (o.id === undefined) bad(`taxonomy.groups[${i}].id`);
    return { id: o.id, size: o.size ?? 0, name: o.name ?? "", description: o.description ?? "", coherent: o.coherent ?? true };
  });
  return { categories, groups, provider: t.provider ?? "", model: t.model ?? "" };
}

/** Parse the fields of an LLM job message, by type. `raw` is the already type-checked message object. */
export function parseLlmRequest(id: number, type: string, raw: Obj): LlmWorkerRequest | null {
  switch (type) {
    case "llmHealth":
      return { id, type, llm: parseLlmConfig(raw["llm"]) };
    case "llmEstimate": {
      const scope = raw["scope"];
      if (scope !== undefined && scope !== "naming" && scope !== "classify" && scope !== "all") bad("scope");
      const postIds = parsePostIds(raw["postIds"]);
      return {
        id,
        type,
        llm: parseLlmConfig(raw["llm"]),
        ...(scope === undefined ? {} : { scope }),
        ...(postIds === undefined ? {} : { postIds }),
        ...(raw["taxonomy"] === undefined ? {} : { taxonomy: parseTaxonomy(raw["taxonomy"]) }),
      };
    }
    case "discover":
      return { id, type, options: parseDiscoverOptions(raw["options"]) };
    case "nameGroups":
    case "buildTaxonomy":
    case "buildTopics":
      return { id, type, llm: parseLlmConfig(raw["llm"]) };
    case "classify": {
      const postIds = parsePostIds(raw["postIds"]);
      return {
        id,
        type,
        llm: parseLlmConfig(raw["llm"]),
        ...(raw["taxonomy"] === undefined ? {} : { taxonomy: parseTaxonomy(raw["taxonomy"]) }),
        ...(postIds === undefined ? {} : { postIds }),
      };
    }
    default:
      return null;
  }
}

/** The caller's settings over the defaults. Concurrency and attempts were already limited to the defaults. */
export function overrideSettings(over: LlmSettingsOverrides | undefined): Partial<LlmSettings> {
  return { ...(over ?? {}) };
}

/** Replace every occurrence of `secret` in `text`, so an error from deeper code can't carry a key out. */
export function scrub(text: string, secret: string | undefined): string {
  return secret === undefined || secret === "" ? text : text.split(secret).join("[key]");
}

/** Sum of estimates for the same connection. Cost is null when any part has none. */
export function sumEstimates(parts: LlmEstimate[]): LlmEstimate {
  const first = parts[0];
  if (first === undefined) throw new CoreError("llm_not_configured", "nothing to estimate");
  return parts.slice(1).reduce<LlmEstimate>(
    (a, b) => ({
      host: a.host,
      local: a.local,
      requests: a.requests + b.requests,
      posts: a.posts + b.posts,
      characters: a.characters + b.characters,
      input_tokens: a.input_tokens + b.input_tokens,
      output_tokens: a.output_tokens + b.output_tokens,
      cost_usd: a.cost_usd === null || b.cost_usd === null ? null : a.cost_usd + b.cost_usd,
    }),
    { ...first },
  );
}

/** Memory first (this session), then the host's store; writes go to both. */
export class LayeredLabelCache implements LabelCache {
  private readonly memory: LabelCache;
  private readonly host: LabelCache | undefined;

  constructor(memory: LabelCache, host: LabelCache | undefined) {
    this.memory = memory;
    this.host = host;
  }

  get(key: string): Promise<PostLabel | undefined> | PostLabel | undefined {
    return this.memory.get(key);
  }

  async getMany(keys: readonly string[]): Promise<Map<string, PostLabel>> {
    const found = new Map<string, PostLabel>();
    const rest: string[] = [];
    for (const key of keys) {
      const hit = await this.memory.get(key);
      if (hit !== undefined) found.set(key, copyLabel(hit));
      else rest.push(key);
    }
    if (this.host !== undefined && rest.length > 0) {
      const fromHost =
        this.host.getMany !== undefined
          ? await this.host.getMany(rest)
          : new Map(
              (await Promise.all(rest.map(async (k) => [k, await this.host!.get(k)] as const))).filter(
                (e): e is readonly [string, PostLabel] => e[1] !== undefined,
              ),
            );
      if (fromHost.size > 0) await this.memory.setMany(fromHost);
      for (const [k, v] of fromHost) found.set(k, copyLabel(v));
    }
    return found;
  }

  async setMany(entries: ReadonlyMap<string, PostLabel>): Promise<void> {
    await this.memory.setMany(entries);
    await this.host?.setMany(entries);
  }
}
