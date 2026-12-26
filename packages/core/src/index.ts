export type * from "./types.ts";
export { DEFAULTS, ARABIZI_WORDS, STOPWORDS_EN, STOPWORDS_AR, type Defaults } from "./resources.ts";
export { CoreError, type CoreErrorCode } from "./errors.ts";
export {
  cleanText,
  langClass,
  labelTokens,
  normalizeArabic,
  unescapeEntities,
  collapseWhitespace,
  countLetters,
  looksArabizi,
  STOPWORDS,
  REPOST_RE,
} from "./text.ts";
export { e5Input, FakeEmbedder, type Embedder, type EmbedOptions, type EmbedKind } from "./embed/index.ts";
export {
  cachedEmbedder,
  embeddingKey,
  EMBEDDING_KEY_PATTERN,
  MemoryEmbeddingCache,
  type CachedEmbedderOptions,
  type EmbeddingCache,
} from "./embed/cache.ts";
export { fallbackEmbedder, NATIVE_BATCH, NativeEmbedder, type NativeEmbed } from "./embed/native.ts";
export {
  TransformersEmbedder,
  configureEnvironment,
  type TransformersEnv,
  type TransformersEmbedderOptions,
  type ModelEnvironment,
  type FeatureExtractor,
  type LoadProgress,
} from "./embed/transformers.ts";
export {
  buildLinkage,
  checkLinkageSize,
  linkageBytes,
  DEFAULT_CLUSTER_MAX_BYTES,
  wardLinkage,
  euclideanDistances,
  condensedIndex,
  cutTree,
  renumberBySize,
  linkageRows,
  linkageFromRows,
  type DistancePrecision,
  type DistanceMatrix,
  type BuildLinkageOptions,
} from "./cluster.ts";
export { cTfIdf, labelCategories, labelText, type LabelOptions, type TermScore } from "./label.ts";
export {
  computeCentroids,
  scoreVectors,
  primaryOf,
  nearestCategory,
  brandAlignment,
  percentileRank,
  type Centroids,
  type ScoreOptions,
  type BrandAlignment,
} from "./score.ts";
export {
  computeEras,
  languageMix,
  rhythm,
  vocabularyDrift,
  embeddableLikes,
  likesVsPosts,
  type Era,
  type EraOptions,
  type QuarterLanguageMix,
  type Rhythm,
  type VocabularyDrift,
  type WordShift,
  type CategoryShare,
} from "./insights.ts";
export { TOPICS, categoryTopics, topicLines, topicVectors, type BuiltinTopic } from "./topics.ts";
export {
  exportCsv,
  exportMarkdown,
  markdownText,
  type CsvOptions,
  type MarkdownOptions,
} from "./export.ts";
export {
  newProject,
  touchProject,
  saveProject,
  loadProject,
  projectMatches,
  archiveFingerprint,
  applyMerges,
  nullRecord,
  NO_TOPIC,
  PROJECT_VERSION,
  MAX_PROJECT_CHARS,
  RELEVANCES,
  CONFIDENCES,
  LABEL_SOURCES,
  LABEL_ERROR_CODES,
  type ProjectState,
  type Decision,
  type Mark,
  type Relevance,
  type Confidence,
  type LabelSource,
  type Category,
  type NamedGroup,
  type Taxonomy,
  type PostLabel,
} from "./project.ts";
export {
  languageMeans,
  centerVectors,
  meanFor,
  centeringToJson,
  pairwiseSum,
  GLOBAL,
  type Centering,
} from "./center.ts";
export {
  analyze,
  likeCategories,
  embedArchive,
  categorize,
  rescore,
  alignBrand,
  embeddableIndices,
  type AnalyzeOptions,
  type CategorizeOptions,
  type Analysis,
  type EmbeddedArchive,
  type Categorization,
  type ProgressEvent,
  type Stage,
} from "./pipeline.ts";
export {
  createWorkerHandler,
  parseWorkerRequest,
  type AnalyzeRequestOptions,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerProgress,
  type EmbedderConfig,
  type WorkerHandlerDeps,
} from "./worker-handler.ts";
export { adjustedRandIndex, cosine } from "./metrics.ts";
export { compareIds, isNumericId, isoSeconds, quarterOf, round6, utf8Encode, utf8Decode, webUrl } from "./util.ts";
export * from "./sources/index.ts";
export {
  guardFetcher,
  fetcherFrom,
  headerRecord,
  originOf,
  LOCAL_LLM_ORIGINS,
  CLOUD_LLM_ORIGINS,
  type Fetcher,
  type FetchRequest,
  type FetchResponse,
  type HttpMethod,
  type Origin,
} from "./net.ts";
export { isLabelName, isLine, labelDescription, labelName, pyStrip, LABEL_DESCRIPTION_MAX, LABEL_NAME_MAX } from "./validation.ts";
export {
  UNLABELED,
  aiLens,
  clusterLens,
  topicIds,
  casefold,
  foldForSearch,
  filterPosts,
  categoryProfiles,
  type CategoryLens,
  type CategoryProfile,
  type LensSource,
  type PostFilter,
  type PostSort,
} from "./browse.ts";
export {
  localTime,
  hourWeekday,
  trends,
  eraTopPost,
  highlights,
  type EraSpan,
  type StoryHighlights,
  type TopicTrend,
} from "./story.ts";
export {
  setTaxonomy,
  applyLabels,
  unclassified,
  renameCategory,
  mergeCategories,
  dropCategory,
  categorySummaries,
  reviewQueue,
  decide,
  selectedForDeletion,
  hasCategoryEdits,
  resetCategories,
  mergeClusters,
  decideClusters,
  borderline,
  type CategorySummary,
} from "./review.ts";
export * from "./delete/index.ts";
export * from "./llm/index.ts";
export { createHostClient, serveWorkerHost, serveWorkerHttp, type HostClient, type HostReply, type HostRequest, type ServeOptions, type WorkerPort } from "./worker-host.ts";
export type {
  BuildTopicsResult,
  DiscoverResult,
  EstimateResult,
  EstimateScope,
  LlmJobConfig,
  LlmSettingsOverrides,
  LlmWorkerRequest,
  LlmWorkerResult,
} from "./worker-llm.ts";
