import type { ArchiveInput, Fetcher, Origin } from "@erase/core";

/** A file or folder the user chose as their archive. */
export type ArchivePick =
  | { kind: "zip"; name: string; bytes: Uint8Array }
  /** Only the `data/*.js` files are read; keys look like `data/tweets.js`. */
  | { kind: "folder"; name: string; files: Map<string, string | Uint8Array> };

export interface FileEntry {
  /** Name inside the listed folder, no slashes. */
  name: string;
  isDir: boolean;
}

/** Files inside the app's data folder only. Paths are relative, `/`-separated and validated (see `paths.ts`). */
export interface AppFiles {
  exists(path: string): Promise<boolean>;
  /** `null` when the file does not exist. */
  readText(path: string): Promise<string | null>;
  readBytes(path: string): Promise<Uint8Array | null>;
  /** Creates parent folders. With `atomic`, writes `<path>.tmp` then renames over `path`. */
  writeText(path: string, text: string, options?: { atomic?: boolean }): Promise<void>;
  writeBytes(path: string, bytes: Uint8Array, options?: { atomic?: boolean }): Promise<void>;
  appendBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Empty when the folder does not exist. */
  list(dir: string): Promise<FileEntry[]>;
  remove(path: string, options?: { recursive?: boolean }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

/** The OS keychain. Names are validated; values are never logged. */
export interface Secrets {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

export interface SidecarHandle {
  send(message: unknown): Promise<void>;
  onEvent(listener: (event: unknown) => void): () => void;
  onExit(listener: (code: number | null) => void): () => void;
  stop(): Promise<void>;
}

/** The Node sidecar (browser deleter). Not available until it ships. */
export interface Sidecar {
  start(name: "deleter-browser", args?: string[]): Promise<SidecarHandle>;
}

/** Loopback OAuth listener (X's callback is `http://127.0.0.1:<port>/callback`). */
export interface OAuthListener {
  /** Starts a one-shot listener on the first free port; `onUrl` gets the full callback URL. */
  start(options: { ports: number[]; onUrl: (url: string) => void }): Promise<{ port: number }>;
  cancel(port: number): Promise<void>;
}

export interface AppInfo {
  version: string;
  os: "macos" | "windows" | "linux" | "web";
}

export interface FetcherOptions {
  /** Follow up to this many redirects, checking the allowlist on every hop (model download only). Default 0. */
  followRedirects?: number;
}

/**
 * Everything the UI needs from the machine it runs on. Injected through `PlatformProvider`; screens
 * call `usePlatform()` and never import Tauri or browser APIs directly.
 */
export interface Platform {
  /** A fetcher that reaches only `allowed` origins (it wraps the core's `guardFetcher`). */
  fetcher(allowed: readonly Origin[], options?: FetcherOptions): Fetcher;
  secrets: Secrets;
  files: AppFiles;
  /** Opens a picker for the archive's zip (default) or its unzipped folder; `null` when cancelled. */
  pickArchive(kind?: "zip" | "folder"): Promise<ArchivePick | null>;
  /** Called when the user drops an archive on the window. Returns the unsubscribe function. */
  onArchiveDrop(handler: (pick: ArchivePick) => void, onError?: (error: unknown) => void): () => void;
  notify(title: string, body: string): Promise<void>;
  /** Asks where to save a file (share card, exports, backups) and writes it there. */
  saveFile?(suggestedName: string, bytes: Uint8Array, mime: string): Promise<"saved" | "cancelled">;
  /** Shows a file or folder of the app's data folder (relative path) in the system file manager. */
  revealPath?(relativePath: string): Promise<void>;
  /** Keeps the computer awake while a long run is going; resolves to whether it is on. */
  keepAwake(on: boolean): Promise<boolean>;
  /** Opens an https link to a platform or docs host from the source registry in the user's browser; anything else is refused. */
  openExternal(url: string): Promise<void>;
  /** Where the analysis worker reads the downloaded model from (a URL ending in `/`), or `null` when not supported. */
  modelBaseUrl(): Promise<string | null>;
  /** Where the worker reads the ONNX Runtime wasm files from (a path on the app's own origin). */
  wasmPath: string;
  oauth?: OAuthListener;
  sidecar?: Sidecar;
  /**
   * Desktop only: the helper (`sidecar`) can read posts with the native model runtime, many times faster than the
   * in-page model. Absolute folders of the downloaded model and of the runtime's native files.
   */
  nativeEmbedding?: NativeEmbeddingPaths;
  appInfo: AppInfo;
}

export interface NativeEmbeddingPaths {
  paths(): Promise<{ modelDir: string; ortDir: string }>;
}

export type { ArchiveInput };
