// Inputs and the PersonalContext model. Inputs are structural so core's `Post`, `CategoryLens`,
// `Era` and `ProjectState` fit without this package importing the engine.

export const CONTEXT_FORMAT = "erase.personal-context";
export const CONTEXT_VERSION = 1;

export type SensitiveCategory = "religion" | "politics" | "health" | "sexuality";
export const SENSITIVE_CATEGORIES: readonly SensitiveCategory[] = ["religion", "politics", "health", "sexuality"];

export type ContextLang = "arabic" | "arabizi" | "latin" | "none";

/** The part of a normalized post the builder reads. Only numbers and flags leave the builder. */
export interface ContextPost {
  id: string;
  /** UTC `YYYY-MM-DDTHH:MM:SSZ`. */
  created_at: string;
  kind: "post" | "reply" | "repost";
  clean_text: string;
  /** Only used to detect emoji; falls back to `clean_text`. */
  text?: string;
  lang_class: ContextLang;
}

/** Shape-compatible with core's `CategoryLens`. */
export interface ContextLens {
  /** Category id per post id. */
  primary: Readonly<Record<string, number>>;
  /** Display name per category id. */
  names: Readonly<Record<string, string>>;
  /** Ids with no real topic. */
  builtin: readonly number[];
}

/** Shape-compatible with core's `Era`. */
export interface ContextEra {
  /** Quarter like 2021Q1. */
  start: string;
  end: string;
  category: number;
  share: number;
}

/** One account's reviewed data, already normalized by core. */
export interface ContextInput {
  sourceId: string;
  /** The user's own account key, like `x-123`; shown in provenance when given. */
  accountKey?: string;
  posts: readonly ContextPost[];
  lens: ContextLens;
  eras?: readonly ContextEra[];
  /** Liked items per topic name; counts only, no like text. */
  likes?: { total: number; byTopic: Readonly<Record<string, number>> };
  project?: {
    /** What the user says the account is about (user-written). */
    llm_focus?: string;
    /** Mark per AI category name. `delete` puts the topic in "moved past". */
    llm_category_marks?: Readonly<Record<string, "keep" | "delete">>;
  };
  /** Relevance per post id; topics mostly `off_topic` count as moved past. */
  labels?: Readonly<Record<string, { relevance?: string | null }>>;
}

export interface BuildOptions {
  /** Written by the user. Never inferred. */
  about?: string;
  /** Stamp for the file; null keeps output a pure function of the inputs. */
  generatedAt?: string | null;
  /** Hours added to UTC for the posting-rhythm line. Default 0. */
  utcOffsetHours?: number;
  /** Topics with fewer posts are left out. Default 3. */
  minTopicPosts?: number;
  /** Topics kept in the model, most posts first. Default 30. */
  maxTopics?: number;
  /** Sensitive topic names the user ticked. Matching ignores case. */
  sensitiveEnabled?: readonly string[];
  /** Extra topic names to treat as sensitive, with their category. */
  sensitiveNames?: Readonly<Record<string, SensitiveCategory>>;
  /** Item ids the user already switched off. */
  disabledIds?: readonly string[];
}

export interface Provenance {
  sources: string[];
  accounts: string[];
  data: "user" | "posts" | "likes" | "eras" | "project";
  /** YYYY-MM-DD, null when not date-bound. */
  from: string | null;
  to: string | null;
}

export interface ItemBase {
  id: string;
  /** Only enabled items are rendered. */
  enabled: boolean;
  provenance: Provenance;
  /** Set when the text matched a special category. */
  sensitive: SensitiveCategory | null;
}

export interface AboutItem extends ItemBase {
  text: string;
}
export interface FocusItem extends ItemBase {
  kind: "declared" | "latest_era";
  text: string;
}
export type Trend = "rising" | "steady" | "fading";
export interface TopicItem extends ItemBase {
  name: string;
  /** Share of all topic posts, 0 to 1, 4 decimals. */
  weight: number;
  posts: number;
  /** YYYY-MM */
  firstSeen: string;
  lastSeen: string;
  trend: Trend;
}
export interface EraItem extends ItemBase {
  start: string;
  end: string;
  topics: string[];
  summary: string;
}
export type VoiceFacet = "languages" | "mix" | "length" | "emoji" | "rhythm" | "kinds";
export interface VoiceItem extends ItemBase {
  facet: VoiceFacet;
  summary: string;
  values: Record<string, number | string>;
}
export interface InterestItem extends ItemBase {
  topic: string;
  likes: number;
  /** Share of topic-tagged likes, 4 decimals. */
  share: number;
}
export interface MovedPastItem extends ItemBase {
  topic: string;
  reason: "marked_delete" | "off_topic";
}
export interface SensitiveItem extends ItemBase {
  topic: string;
  category: SensitiveCategory;
  weight: number;
  posts: number;
  firstSeen: string;
  lastSeen: string;
}

export interface SourceSummary {
  sourceId: string;
  accountKey: string | null;
  posts: number;
  from: string | null;
  to: string | null;
}

export interface PersonalContext {
  format: typeof CONTEXT_FORMAT;
  version: typeof CONTEXT_VERSION;
  generatedAt: string | null;
  sources: SourceSummary[];
  about: AboutItem | null;
  focus: FocusItem[];
  topics: TopicItem[];
  eras: EraItem[];
  voice: VoiceItem[];
  interests: InterestItem[];
  movedPast: MovedPastItem[];
  sensitive: SensitiveItem[];
}

export type SectionKey = "focus" | "topics" | "eras" | "voice" | "interests" | "movedPast" | "sensitive";
export const SECTION_KEYS: readonly SectionKey[] = ["focus", "topics", "eras", "voice", "interests", "movedPast", "sensitive"];
export type AnyItem = AboutItem | FocusItem | TopicItem | EraItem | VoiceItem | InterestItem | MovedPastItem | SensitiveItem;
