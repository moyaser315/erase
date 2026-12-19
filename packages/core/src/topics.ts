// Built-in topic names (contracts: "Built-in topic names"): each embedding category is named after the built-in topic
// its posts lean to, so topics read "Football" instead of their top words before any AI is set up.
import topicsJson from "../../../resources/topics.json" with { type: "json" };

export interface BuiltinTopic {
  /** Stable id, e.g. "football". */
  id: string;
  /** Display name, e.g. "Football". */
  name: string;
  /** Everyday chatter (daily life, feelings...): browsable like any topic, but never an era or a trend. */
  everyday: boolean;
  en: readonly string[];
  ar: readonly string[];
  arabizi: readonly string[];
}

export const TOPICS: readonly BuiltinTopic[] = Object.freeze(
  topicsJson.topics.map((t) => ({
    id: t.id,
    name: t.name,
    everyday: "everyday" in t && t.everyday === true,
    en: t.en,
    ar: t.ar,
    arabizi: t.arabizi,
  })),
);

/** The example lines to embed, in contract order (per topic: en, ar, arabizi), with the topic index of each. */
export function topicLines(topics: readonly BuiltinTopic[] = TOPICS): { texts: string[]; owner: number[] } {
  const texts: string[] = [];
  const owner: number[] = [];
  topics.forEach((t, i) => {
    for (const line of [...t.en, ...t.ar, ...t.arabizi]) {
      texts.push(line);
      owner.push(i);
    }
  });
  return { texts, owner };
}

/**
 * One unit vector per topic: the sum of its lines' raw embeddings (float64, line order), L2-normalized.
 *
 * @param lineVectors raw embeddings of `topicLines().texts` (`"passage: "` prefix), row-major
 * @returns row-major `topicCount × dim`
 */
export function topicVectors(lineVectors: ArrayLike<number>, dim: number, owner: readonly number[], topicCount: number): Float64Array {
  const out = new Float64Array(topicCount * dim);
  owner.forEach((t, row) => {
    const o = t * dim;
    const r = row * dim;
    for (let d = 0; d < dim; d++) out[o + d]! += lineVectors[r + d]!;
  });
  for (let t = 0; t < topicCount; t++) {
    let norm = 0;
    for (let d = 0; d < dim; d++) norm += out[t * dim + d]! * out[t * dim + d]!;
    norm = Math.sqrt(norm);
    if (norm > 0) for (let d = 0; d < dim; d++) out[t * dim + d]! /= norm;
  }
  return out;
}

/**
 * The built-in topic of each category: the topic with the highest sum, over the category's posts, of the post's
 * relative score `dot(post, topic) - mean over topics`. Raw (not centered) post embeddings. Ties go to the lower
 * topic index; a category with no posts gets -1.
 *
 * @param raw raw post embeddings, row-major, one row per embedded post
 * @param categories category per embedded post (0..m-1; negative ids are skipped)
 * @param vectors topic vectors from `topicVectors`
 * @returns topic index per category id 0..m-1
 */
export function categoryTopics(
  raw: ArrayLike<number>,
  dim: number,
  categories: ArrayLike<number>,
  vectors: Float64Array,
): number[] {
  const topicCount = dim > 0 ? vectors.length / dim : 0;
  let m = 0;
  for (let i = 0; i < categories.length; i++) m = Math.max(m, categories[i]! + 1);
  const scores = new Float64Array(m * topicCount);
  const counts = new Array<number>(m).fill(0);
  const sims = new Float64Array(topicCount);
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i]!;
    if (c < 0 || topicCount === 0) continue;
    counts[c]!++;
    const r = i * dim;
    let mean = 0;
    for (let t = 0; t < topicCount; t++) {
      let s = 0;
      const o = t * dim;
      for (let d = 0; d < dim; d++) s += raw[r + d]! * vectors[o + d]!;
      sims[t] = s;
      mean += s;
    }
    mean /= topicCount;
    const oc = c * topicCount;
    for (let t = 0; t < topicCount; t++) scores[oc + t]! += sims[t]! - mean;
  }
  const out: number[] = [];
  for (let c = 0; c < m; c++) {
    if (counts[c] === 0) {
      out.push(-1);
      continue;
    }
    let best = 0;
    for (let t = 1; t < topicCount; t++) if (scores[c * topicCount + t]! > scores[c * topicCount + best]!) best = t;
    out.push(best);
  }
  return out;
}
