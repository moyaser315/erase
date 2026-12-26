import { CoreError, DEFAULTS, type Origin } from "@erase/core";
import type { Platform } from "../platform/types.ts";

/** Hosts the model download may touch: Hugging Face and the CDN hosts it redirects to. */
export const MODEL_ORIGINS: readonly Origin[] = [
  "https://huggingface.co",
  "https://us.aws.cdn.hf.co",
  "https://eu.aws.cdn.hf.co",
  "https://cdn-lfs.hf.co",
  "https://cdn-lfs-us-1.hf.co",
  "https://cdn-lfs-eu-1.hf.co",
  "https://cas-bridge.xethub.hf.co",
  "https://cdn-lfs.huggingface.co",
];

export interface ModelFile {
  path: string;
  size: number;
  /** `sha256` of the bytes, or the git blob `sha1` for small non-LFS files. */
  hash: { kind: "sha256" | "git-sha1"; hex: string };
}

/** Files of the pinned model revision (q8). Sizes and hashes were checked against Hugging Face's own metadata. */
export const MODEL_FILES: readonly ModelFile[] = [
  { path: "config.json", size: 658, hash: { kind: "git-sha1", hex: "4104f38273cc595fd9500fd243124e9f6cf383dc" } },
  {
    path: "tokenizer_config.json",
    size: 443,
    hash: { kind: "git-sha1", hex: "059214673d9d6d2ee319411e2ffec8c024b816d5" },
  },
  {
    path: "tokenizer.json",
    size: 17_082_730,
    hash: { kind: "sha256", hex: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39" },
  },
  {
    path: "onnx/model_quantized.onnx",
    size: 118_308_185,
    hash: { kind: "sha256", hex: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193" },
  },
];

export const MODEL_ID = DEFAULTS.model_js;
export const MODEL_REVISION = DEFAULTS.model_js_revision;
export const MODEL_TOTAL_BYTES = MODEL_FILES.reduce((n, f) => n + f.size, 0);
export const MODEL_DIR = `models/${MODEL_ID}`;
const MARKER = `${MODEL_DIR}/erase-model.json`;

export interface ModelProgress {
  file: string;
  loadedBytes: number;
  totalBytes: number;
}

export type ModelStatus = "ready" | "missing";

/** Whether the pinned model revision is fully downloaded. */
export async function modelStatus(platform: Pick<Platform, "files">): Promise<ModelStatus> {
  const text = await platform.files.readText(MARKER);
  if (text === null) return "missing";
  try {
    const marker = JSON.parse(text) as { revision?: unknown };
    return marker.revision === MODEL_REVISION ? "ready" : "missing";
  } catch {
    return "missing";
  }
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function digest(file: ModelFile, bytes: Uint8Array): Promise<string> {
  const data = bytes.slice();
  if (file.hash.kind === "sha256") return hex(await crypto.subtle.digest("SHA-256", data));
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const blob = new Uint8Array(header.length + bytes.length);
  blob.set(header);
  blob.set(bytes, header.length);
  return hex(await crypto.subtle.digest("SHA-1", blob));
}

async function readAll(
  response: Awaited<ReturnType<ReturnType<Platform["fetcher"]>>>,
  onChunk: (n: number) => void,
  signal: AbortSignal | undefined,
): Promise<Uint8Array> {
  if (!response.body) {
    const bytes = new TextEncoder().encode(await response.text());
    onChunk(bytes.length);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    if (signal?.aborted) throw new CoreError("network_cancelled", "download stopped");
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
    onChunk(value.length);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Downloads the pinned model into `models/<id>/` in the app's data folder, checking each file's size and
 * hash. Skips files that are already complete; progress counts bytes over all files.
 */
export async function downloadModel(
  platform: Pick<Platform, "files" | "fetcher">,
  options: { onProgress?: (p: ModelProgress) => void; signal?: AbortSignal; files?: readonly ModelFile[]; baseUrl?: string } = {},
): Promise<void> {
  const base = options.baseUrl ?? "https://huggingface.co"; // `baseUrl` is for tests only
  const fetcher = platform.fetcher(options.baseUrl ? [...MODEL_ORIGINS, new URL(base).origin] : MODEL_ORIGINS, { followRedirects: 4 });
  const list = options.files ?? MODEL_FILES;
  const totalBytes = list.reduce((n, f) => n + f.size, 0);
  let done = 0;
  const report = (file: string, extra: number): void =>
    options.onProgress?.({ file, loadedBytes: done + extra, totalBytes });
  for (const file of list) {
    const target = `${MODEL_DIR}/${file.path}`;
    const existing = await platform.files.readBytes(target);
    if (existing !== null && existing.length === file.size && (await digest(file, existing)) === file.hash.hex) {
      done += file.size;
      report(file.path, 0);
      continue;
    }
    const url = `${base}/${MODEL_ID}/resolve/${MODEL_REVISION}/${file.path}`;
    const response = await fetcher({
      url,
      method: "GET",
      ...(options.signal ? { signal: options.signal } : {}),
      timeoutMs: 20 * 60_000,
    });
    if (response.status !== 200) throw new CoreError("network_failed", `model download answered ${response.status}`);
    let received = 0;
    const bytes = await readAll(
      response,
      (n) => {
        received += n;
        report(file.path, received);
      },
      options.signal,
    );
    if (bytes.length !== file.size || (await digest(file, bytes)) !== file.hash.hex) {
      throw new CoreError("network_failed", `${file.path} did not match the expected file`);
    }
    await platform.files.writeBytes(target, bytes, { atomic: true });
    done += file.size;
    report(file.path, 0);
  }
  await platform.files.writeText(MARKER, JSON.stringify({ model: MODEL_ID, revision: MODEL_REVISION }), { atomic: true });
}

/** Removes the downloaded model (Settings, "free up space"). */
export async function removeModel(platform: Pick<Platform, "files">): Promise<void> {
  await platform.files.remove(MODEL_DIR, { recursive: true });
}
