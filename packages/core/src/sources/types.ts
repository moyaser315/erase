// The source (platform plug-in) interface. Everything specific to one platform (X, later Bluesky, Instagram,
// Facebook, LinkedIn, Reddit) sits behind `SourceDefinition`; the engine and the screens only see these types.
// Platform-neutral: nothing in this folder may name a platform.

import type { DeletionBackend, DeletionEstimate, DeletionPlan, DeleteSelection, ArchiveView, PreparedRun, DeletionRunner, QueueEntry, RunProgress } from "../delete/index.ts";
import type { Clock } from "../delete/clock.ts";
import type { Fetcher } from "../net.ts";
import type { DeletedPost, Like, Post, PostKind } from "../types.ts";

/** Short lowercase id of a platform: `"x"`, later `"bluesky"`, `"instagram"`, ... */
export type SourceId = string;

/**
 * Archive input: the export's bytes (zip), or a map / record of archive paths to file contents
 * (e.g. from a folder upload, using `webkitRelativePath`).
 */
export type ArchiveInput =
  | Uint8Array
  | ArrayBuffer
  | Map<string, string | Uint8Array>
  | Record<string, string | Uint8Array>;

/** Caps on what an archive may make a parser read. */
export interface ArchiveLimits {
  /** Most bytes the data files read may hold in total. Default 1 GiB. */
  maxUnpackedBytes?: number;
  /** Most members a zip may have. Default 100,000. */
  maxMembers?: number;
}

/** Whose archive it is. `handle` is shown with `@` by the UI where the platform uses it. */
export interface SourceAccount {
  /** The platform's own account id. */
  id: string;
  handle: string;
  name?: string | null;
  createdAt?: string | null;
}

/**
 * What an importer returns. The engine reads only these fields; `raw` is private to the source that made it
 * (for example the original records its exporter writes back out).
 */
export interface SourceArchive {
  sourceId: SourceId;
  account: SourceAccount | null;
  /** Normalized posts, sorted by created_at, then id. */
  posts: Post[];
  likes: Like[];
  /** Posts the platform already lists as deleted. */
  deleted: DeletedPost[];
  /** Plain-English notes about things skipped or unreadable; never post text. */
  warnings: string[];
  raw?: unknown;
}

/** How a person requests their export, shown in onboarding. */
export interface ExportGuide {
  title: string;
  /** Where to start (a page of the platform). Its host must be in the source's `hosts`. */
  url: string | null;
  steps: readonly string[];
  /** Plain words, e.g. "usually a day or two". */
  waitTime: string;
  /** What the downloaded file looks like, e.g. "a .zip file". */
  fileHint: string;
}

/** A file the user can save from the app: a filtered archive in the source's own format, a backup, ... */
export interface ExportFormat {
  id: string;
  label: string;
  description: string;
  /** File extension without dot. */
  extension: string;
  mime: string;
  /** Builds the file for the selected post ids. */
  build(archive: SourceArchive, ids: readonly string[], options?: { generatedAt?: Date }): Uint8Array | string;
}

export type CleanupKind = "api" | "browser" | "export" | "manual";

/** Everything a cleanup method needs from the app to estimate or plan, besides its own settings. */
export interface CleanupPlanInput {
  selection: DeleteSelection;
  view: ArchiveView;
  entries: readonly QueueEntry[];
  /** The method's own settings (limits, prices). Only ever lower limits. */
  settings?: unknown;
}

/** What `createRunner` gets from the app. Secrets come in through `session`, never through files. */
export interface CleanupRunnerContext {
  prepared: PreparedRun;
  view: ArchiveView;
  clock: Clock;
  fetcher: Fetcher;
  /** Method-specific sign-in state (tokens, credentials) read from the keychain by the app. */
  session?: unknown;
  settings?: unknown;
  random?: () => number;
  onProgress?: (progress: RunProgress) => void;
}

/**
 * One way to clean up a platform: an official API, a browser, an export-and-reimport, or a manual guide.
 * Same rules for every method: dry run by default, typed confirmation, published rate limits, settings only
 * lower limits.
 */
export interface CleanupMethod {
  id: string;
  kind: CleanupKind;
  name: string;
  /** One or two plain sentences. */
  summary: string;
  /** What the user must do before the first run. */
  setupSteps: readonly string[];
  /** Plain-English risks shown before the user accepts. */
  risks: readonly string[];
  /** Dry run: the estimate and each step, nothing is sent. Absent for guide-only methods. */
  plan?(input: CleanupPlanInput): DeletionPlan;
  /** Estimate only. */
  estimate?(input: CleanupPlanInput): DeletionEstimate;
  /** The step-by-step backend of an automated method (what the generic runner drives). */
  createBackend?(context: Omit<CleanupRunnerContext, "prepared">): DeletionBackend;
  /** A ready runner for a prepared run. */
  createRunner?(context: CleanupRunnerContext): DeletionRunner;
}

export interface SourceImporter {
  /** Is this export from this platform? Reads only file names. */
  detect(paths: readonly string[]): boolean;
  parse(input: ArchiveInput, limits?: ArchiveLimits): SourceArchive | Promise<SourceArchive>;
  guide: ExportGuide;
}

export interface SourceDefinition {
  id: SourceId;
  /** Display name: "X". */
  name: string;
  /** Hostnames the app may open for this source (exact, https only). */
  hosts: readonly string[];
  importer: SourceImporter;
  ids: {
    isItemId(id: string | null | undefined): boolean;
    isHandle(handle: string | null | undefined): boolean;
  };
  links: {
    /** Link to one post, or null unless handle and id both validate. */
    itemUrl(post: Pick<Post, "id">, account: Pick<SourceAccount, "handle"> | null): string | null;
    profileUrl(handle: string | null | undefined): string | null;
  };
  /** Words for each post kind on this platform: "post", "reply", "repost" / "boost" / "share". */
  kinds: Record<PostKind, string>;
  cleanup: readonly CleanupMethod[];
  exports: readonly ExportFormat[];
}
