// Shared data files from the repo-level `resources/` folder (also used by the Python prototype).
// Imported, not copied, so both implementations always use the same values.
import defaultsJson from "../../../resources/defaults.json" with { type: "json" };
import arabiziJson from "../../../resources/arabizi.json" with { type: "json" };
import stopwordsEnJson from "../../../resources/stopwords-en.json" with { type: "json" };
import stopwordsArJson from "../../../resources/stopwords-ar.json" with { type: "json" };

export interface Defaults {
  model: string;
  /** Hugging Face commit the Python model is pinned to. */
  model_revision: string;
  model_js: string;
  /** Hugging Face commit the transformers.js model is pinned to. */
  model_js_revision: string;
  embedding_dim: number;
  k_default: number;
  k_min: number;
  k_max: number;
  tau: number;
  delta: number;
  top_terms: number;
  era_min_posts: number;
  /** Share of a quarter's counted posts the leading topic needs for the quarter to count toward an era. */
  era_min_share: number;
  /** Quarters without a clear lead an era may bridge. */
  era_max_gap: number;
  /** Fewest calendar quarters an era spans. */
  era_min_quarters: number;
  /** Smallest lang_class group that gets its own centering mean. */
  center_min_group: number;
  /** Most posts Ward clustering runs on; the rest join the nearest cluster centroid. */
  cluster_sample_cap: number;
}

export const DEFAULTS: Readonly<Defaults> = Object.freeze({
  model: defaultsJson.model,
  model_revision: defaultsJson.model_revision,
  model_js: defaultsJson.model_js,
  model_js_revision: defaultsJson.model_js_revision,
  embedding_dim: defaultsJson.embedding_dim,
  k_default: defaultsJson.k_default,
  k_min: defaultsJson.k_min,
  k_max: defaultsJson.k_max,
  tau: defaultsJson.tau,
  delta: defaultsJson.delta,
  top_terms: defaultsJson.top_terms,
  era_min_posts: defaultsJson.era_min_posts,
  era_min_share: defaultsJson.era_min_share,
  era_max_gap: defaultsJson.era_max_gap,
  era_min_quarters: defaultsJson.era_min_quarters,
  center_min_group: defaultsJson.center_min_group,
  cluster_sample_cap: defaultsJson.cluster_sample_cap,
});

export const ARABIZI_WORDS: readonly string[] = arabiziJson;
export const STOPWORDS_EN: readonly string[] = stopwordsEnJson;
export const STOPWORDS_AR: readonly string[] = stopwordsArJson;
