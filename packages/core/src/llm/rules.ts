// The rule-based no-topic check that runs before the model. It only says "no topic" when it is sure.

import noTopicJson from "../../../../resources/no-topic.json" with { type: "json" };
import { normalizeArabic, simpleTokens } from "../text.ts";
import type { Post } from "../types.ts";
import { NO_TOPIC, type PostLabel, type TopicRules } from "./types.ts";

const MENTION_RE = /@[A-Za-z0-9_]+/g;
const HASHTAG_RE = /#[^\s#]+/g;
const LETTER_RE = /\p{L}/u;

export interface NoTopicWords {
  /** Regexes matched against one whole token after lowercasing and Arabic normalization. */
  laughter: readonly string[];
  /** Words that, left alone after removing links and mentions, make a bare share. */
  share_words: readonly string[];
}

/** The shared `resources/no-topic.json`. */
export const NO_TOPIC_WORDS: NoTopicWords = {
  laughter: noTopicJson.laughter,
  share_words: noTopicJson.share_words,
};

/** Compiles the laughter patterns into one whole-token regex. */
export function compileTopicRules(words: NoTopicWords = NO_TOPIC_WORDS): TopicRules {
  const alternatives = words.laughter.map((p) => `(?:${p})`).join("|");
  return {
    // An empty list must match nothing, not everything.
    laughter: new RegExp(alternatives === "" ? "(?!)" : `^(?:${alternatives})$`, "u"),
    shareWords: new Set(words.share_words.map((w) => normalizeArabic(w.toLowerCase()))),
  };
}

/**
 * False when the post is only links, mentions, hashtags, emoji, punctuation, digits, laughter or a bare share.
 * Everything else may have a topic and goes to the model. `cleanText` is already cleaned (URLs, an RT prefix
 * and a reply's leading mentions removed).
 */
export function textHasTopic(cleanText: string, rules: TopicRules): boolean {
  const text = cleanText.replace(MENTION_RE, " ").replace(HASHTAG_RE, " ");
  const words = simpleTokens(normalizeArabic(text.toLowerCase())).filter((t) => LETTER_RE.test(t));
  return words.some((w) => !rules.laughter.test(w) && !rules.shareWords.has(w));
}

/** {@link textHasTopic} for a post. */
export function hasTopic(post: Pick<Post, "clean_text">, rules: TopicRules): boolean {
  return textHasTopic(post.clean_text, rules);
}

/** The label a post gets when the rule says it has no topic. */
export function noTopicLabel(): PostLabel {
  return {
    categories: [NO_TOPIC],
    has_topic: false,
    relevance: null,
    confidence: null,
    source: "rule",
    error: null,
  };
}
