export type EmbedKind = "passage" | "query";

export interface EmbedOptions {
  /** e5 prefix: `"passage: "` for posts (default), `"query: "` for descriptions. */
  kind?: EmbedKind;
  /** Called after each batch with the number of texts done so far. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** Turns texts into L2-normalized vectors. */
export interface Embedder {
  readonly modelId: string;
  readonly dim: number;
  /** Row-major `texts.length × dim` matrix, rows in input order. */
  embed(texts: readonly string[], options?: EmbedOptions): Promise<Float32Array>;
  dispose?(): Promise<void>;
}

/** The e5 input for a text: `"passage: " + text` or `"query: " + text`. */
export function e5Input(text: string, kind: EmbedKind = "passage"): string {
  return `${kind}: ${text}`;
}

export { FakeEmbedder } from "./fake.ts";
