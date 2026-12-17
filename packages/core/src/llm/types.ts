// Data types of the AI-topics pipeline. Field names are snake_case where the data is stored or cached
// (labels, taxonomy), exactly as in the Python prototype, so both implementations read the same files.

import type { CoreErrorCode } from "../errors.ts";
import type { PostKind } from "../types.ts";

/** The built-in category for posts without a real topic. Added by code, never by the model. */
export const NO_TOPIC = "No topic";
export const NO_TOPIC_DESCRIPTION =
  "Reactions, laughter, greetings, vague feelings, replies that need the missing conversation, bare link shares";

export type ProviderKind = "ollama" | "openai_compatible" | "anthropic";
export type Relevance = "keep" | "borderline" | "off_topic";
export type Confidence = "high" | "medium" | "low";
export type LabelSource = "rule" | "llm" | "unclassified";
export const RELEVANCES: readonly Relevance[] = ["keep", "borderline", "off_topic"];
export const CONFIDENCES: readonly Confidence[] = ["high", "medium", "low"];

/** A provider the UI offers. `model` is empty when there is no sensible default. */
export interface LlmPreset {
  name: string;
  kind: ProviderKind;
  base_url: string;
  model: string;
  needs_key: boolean;
}

/** Everything a client needs to talk to one provider, except the API key (the caller passes that in). */
export interface LlmConnection {
  preset: string;
  kind: ProviderKind;
  base_url: string;
  model: string;
  /** True when the base URL points at this machine. */
  local: boolean;
  /** Parallel requests allowed. */
  concurrency: number;
}

/** Result of testing a connection. */
export interface LlmCheck {
  status: "ok" | "unavailable";
  error: CoreErrorCode | null;
  /** Models the provider lists, when the configured one is missing. */
  models: string[];
}

/** One discovery group of posts with a topic, with the texts sent for naming. */
export interface DiscoveryGroup {
  id: number;
  post_ids: string[];
  samples: string[];
}

export interface NamedGroup {
  id: number;
  size: number;
  name: string;
  description: string;
  coherent: boolean;
}

export interface Category {
  name: string;
  description: string;
  group_ids: number[];
  builtin: boolean;
}

/** The category list posts are classified into, and where it came from. */
export interface Taxonomy {
  /** The built-in `No topic` last. */
  categories: Category[];
  groups: NamedGroup[];
  /** Provider id that built it (`kind@host`). */
  provider: string;
  model: string;
}

/** A post as a classification request sends it. */
export interface PostItem {
  kind: PostKind;
  text: string;
  /** The user's own earlier post a self-reply answers. */
  context: string | null;
}

/** A post's categories and flags, from the rule or the model. */
export interface PostLabel {
  /** 1 or 2 category names, best first; empty when unclassified. */
  categories: string[];
  has_topic: boolean;
  relevance: Relevance | null;
  confidence: Confidence | null;
  source: LabelSource;
  /** Why the post is unclassified: one of the project file's `LABEL_ERROR_CODES` (a file may come from Python). */
  error: string | null;
}

/** Optional prices the user enters for a cost estimate. */
export interface LlmPrices {
  input_usd_per_mtok: number | null;
  output_usd_per_mtok: number | null;
}

/** What a run will send and roughly cost, shown before it starts. */
export interface LlmEstimate {
  host: string;
  local: boolean;
  requests: number;
  posts: number;
  characters: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
}

/** What one classification request returned: labels by request key, or why the whole batch failed. */
export interface BatchOutcome {
  labels: Map<string, PostLabel>;
  error: CoreErrorCode | null;
}

export interface ClassificationRun {
  /** Label per post id (one copy per post). */
  labels: Map<string, PostLabel>;
  rule: number;
  cached: number;
  /** Posts the model labeled or was asked to; a shared text is sent once. */
  sent: number;
  requests: number;
  unclassified: number;
  seconds: number;
}

export type LlmStage = "name" | "taxonomy" | "classify";

/** Progress for the UI: `done` of `total` units in this stage. */
export interface LlmProgress {
  stage: LlmStage;
  done: number;
  total: number;
}

/** Compiled no-topic rules: a whole-token laughter pattern and the bare-share words. */
export interface TopicRules {
  laughter: RegExp;
  shareWords: ReadonlySet<string>;
}

/** JSON Schema as sent to providers. */
export type JsonSchema = Record<string, unknown>;
