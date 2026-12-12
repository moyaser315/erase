import { DEFAULTS } from "./resources.ts";
import { labelTokens } from "./text.ts";
import { compareCodePoints } from "./util.ts";

export interface LabelOptions {
  /** Terms per category. Default `top_terms` from defaults.json. */
  topTerms?: number;
}

export interface TermScore {
  term: string;
  score: number;
}

/**
 * c-TF-IDF terms per category (spec §5).
 * `score(t, c) = tf(t, c) * log(1 + A / f(t))`, where `tf` is t's count in c over c's token
 * count, `f(t)` is t's count over all categories and `A` is the average token count per category.
 * Ties are broken alphabetically (by code point). Category -1 is ignored.
 *
 * @param texts one clean_text per item
 * @param categories category id per item (same length), 0..m-1 or -1
 * @returns scored terms per category id 0..m-1
 */
export function cTfIdf(
  texts: readonly string[],
  categories: ArrayLike<number>,
  options: LabelOptions = {},
): TermScore[][] {
  const topTerms = options.topTerms ?? DEFAULTS.top_terms;
  let m = 0;
  for (let i = 0; i < categories.length; i++) m = Math.max(m, categories[i]! + 1);
  const counts: Array<Map<string, number>> = Array.from({ length: m }, () => new Map());
  const totals = new Float64Array(m);
  const overall = new Map<string, number>();
  for (let i = 0; i < texts.length; i++) {
    const c = categories[i]!;
    if (c < 0) continue;
    const map = counts[c]!;
    for (const tok of labelTokens(texts[i]!)) {
      map.set(tok, (map.get(tok) ?? 0) + 1);
      overall.set(tok, (overall.get(tok) ?? 0) + 1);
      totals[c]!++;
    }
  }
  let sumTotals = 0;
  for (const t of totals) sumTotals += t;
  const avg = m > 0 ? sumTotals / m : 0;
  return counts.map((map, c) => {
    const total = totals[c]!;
    const scored: TermScore[] = [];
    for (const [term, count] of map) {
      scored.push({ term, score: (count / total) * Math.log(1 + avg / overall.get(term)!) });
    }
    scored.sort((a, b) => b.score - a.score || compareCodePoints(a.term, b.term));
    return scored.slice(0, topTerms);
  });
}

/** Top terms per category id 0..m-1. */
export function labelCategories(
  texts: readonly string[],
  categories: ArrayLike<number>,
  options: LabelOptions = {},
): string[][] {
  return cTfIdf(texts, categories, options).map((list) => list.map((t) => t.term));
}

/** Short display label from top terms, e.g. `code · rust · build`. */
export function labelText(terms: readonly string[], count = 3): string {
  return terms.slice(0, count).join(" · ");
}
