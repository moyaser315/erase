import type {
  Analysis,
  AnalyzeRequestOptions,
  ArchiveInput,
  BrandAlignment,
  Categorization,
  CategorizeOptions,
  EmbedderConfig,
  WorkerProgress,
  WorkerRequest,
  WorkerResponse,
} from "@erase/core";
import type { ArchiveSummary } from "../state/summary.ts";
import { WorkerBridge, type RequestOptions, type WorkerLike } from "./bridge.ts";
import type { ArchiveWorkerRequest, ArchiveWorkerResponse } from "./archive.worker.ts";

/** The analysis worker with the messages the core handles today. Use `.bridge.request()` for newer ones. */
export interface CoreWorker {
  readonly bridge: WorkerBridge<WorkerRequest, WorkerResponse, WorkerProgress>;
  analyze(input: ArchiveInput, options?: AnalyzeRequestOptions, request?: RequestOptions<WorkerProgress>): Promise<Analysis>;
  categorize(options: CategorizeOptions, request?: RequestOptions<WorkerProgress>): Promise<Categorization>;
  rescore(
    options: Pick<CategorizeOptions, "rejected" | "tau" | "delta">,
    request?: RequestOptions<WorkerProgress>,
  ): Promise<Categorization>;
  brand(description: string, request?: RequestOptions<WorkerProgress>): Promise<BrandAlignment | null>;
  dispose(): void;
}

export function createCoreWorker(create: () => WorkerLike = defaultCoreWorker): CoreWorker {
  const bridge = new WorkerBridge<WorkerRequest, WorkerResponse, WorkerProgress>(create);
  return {
    bridge,
    analyze: (input, options, request) =>
      bridge.request<Analysis>({ type: "analyze", input, ...(options ? { options } : {}) }, request),
    categorize: (options, request) => bridge.request<Categorization>({ type: "categorize", options }, request),
    rescore: (options, request) => bridge.request<Categorization>({ type: "rescore", options }, request),
    brand: (description, request) => bridge.request<BrandAlignment | null>({ type: "brand", description }, request),
    dispose: () => bridge.dispose(),
  };
}

export interface ArchiveWorker {
  summarize(input: ArchiveInput, request?: RequestOptions<never>): Promise<ArchiveSummary>;
  dispose(): void;
}

export function createArchiveWorker(create: () => WorkerLike = defaultArchiveWorker): ArchiveWorker {
  const bridge = new WorkerBridge<ArchiveWorkerRequest & { id: number }, ArchiveWorkerResponse, never>(create);
  return {
    summarize: (input, request) => bridge.request<ArchiveSummary>({ type: "summarize", input }, request),
    dispose: () => bridge.dispose(),
  };
}

/** Embedder settings for the packaged app: wasm files from the app, the model from the data folder, nothing remote. */
export function embedderConfig(wasmPath: string, modelBaseUrl: string | null, base: EmbedderConfig = {}): EmbedderConfig {
  return {
    dtype: "q8",
    device: "wasm",
    ...base,
    environment: {
      wasmPaths: wasmPath,
      allowLocalModels: true,
      allowRemoteModels: false,
      useBrowserCache: false,
      ...(modelBaseUrl !== null ? { localModelPath: modelBaseUrl } : {}),
      ...base.environment,
    },
  };
}

function defaultCoreWorker(): WorkerLike {
  return new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
}

function defaultArchiveWorker(): WorkerLike {
  return new Worker(new URL("./archive.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
}

/** The analysis worker with the hash-based embedder: for development in a browser, no model needed. */
export function createFakeCoreWorker(): CoreWorker {
  return createCoreWorker(
    () => new Worker(new URL("./fake-analysis.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike,
  );
}
