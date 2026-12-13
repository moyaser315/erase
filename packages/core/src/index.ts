export type * from "./types.ts";
export { DEFAULTS, ARABIZI_WORDS, STOPWORDS_EN, STOPWORDS_AR, type Defaults } from "./resources.ts";
export { CoreError, type CoreErrorCode } from "./errors.ts";
export {
  parseArchive,
  parseYtd,
  normalizeTweet,
  sortPosts,
  readFileList,
  type ArchiveInput,
  type ArchiveLimits,
} from "./archive.ts";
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
export {
  exportFilteredArchive,
  buildSelection,
  selectionToJson,
  exportCsv,
  exportMarkdown,
  exportBackup,
  markdownText,
  postUrl,
  type SelectionFile,
  type SelectionItem,
  type CsvOptions,
  type MarkdownOptions,
  type BackupOptions,
} from "./export.ts";
export {
  newProject,
  saveProject,
  loadProject,
  projectMatches,
  archiveFingerprint,
  applyMerges,
  selectedForDeletion,
  type ProjectState,
  type Decision,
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
export { compareIds, isXHandle, isXId, parseXDate, quarterOf, round6, utf8Encode, utf8Decode, webUrl } from "./util.ts";
