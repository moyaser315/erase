import { copyLabel, type LabelCache, type PostLabel } from "@erase/core";
import type { AppFiles } from "../../platform/types.ts";

const SOURCES = new Set(["rule", "llm", "unclassified"]);
const RELEVANCE = new Set(["keep", "borderline", "off_topic"]);
const CONFIDENCE = new Set(["high", "medium", "low"]);

function parseLabel(v: unknown): PostLabel | null {
  if (v === null || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const cats = o["categories"];
  if (!Array.isArray(cats) || cats.length > 2 || !cats.every((c) => typeof c === "string" && c.length <= 200)) return null;
  if (typeof o["has_topic"] !== "boolean") return null;
  if (typeof o["source"] !== "string" || !SOURCES.has(o["source"])) return null;
  const relevance = o["relevance"] ?? null;
  const confidence = o["confidence"] ?? null;
  const error = o["error"] ?? null;
  if (relevance !== null && (typeof relevance !== "string" || !RELEVANCE.has(relevance))) return null;
  if (confidence !== null && (typeof confidence !== "string" || !CONFIDENCE.has(confidence))) return null;
  if (error !== null && (typeof error !== "string" || error.length > 80)) return null;
  return {
    categories: cats as string[],
    has_topic: o["has_topic"],
    relevance: relevance as PostLabel["relevance"],
    confidence: confidence as PostLabel["confidence"],
    source: o["source"] as PostLabel["source"],
    error,
  };
}

/** One line as the Python prototype writes it (`CachedLabel`): key, then label with fields in this order. */
export function cacheLine(key: string, label: PostLabel): string {
  return `${JSON.stringify({
    key,
    label: {
      categories: label.categories,
      has_topic: label.has_topic,
      relevance: label.relevance,
      confidence: label.confidence,
      source: label.source,
      error: label.error,
    },
  })}\n`;
}

/** Parses the file; lines cut short by a crash or otherwise unreadable are skipped. */
export function parseCache(text: string): Map<string, PostLabel> {
  const out = new Map<string, PostLabel>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const o = JSON.parse(line) as { key?: unknown; label?: unknown };
      const label = parseLabel(o.label);
      if (typeof o.key === "string" && o.key.length <= 128 && label !== null) out.set(o.key, label);
    } catch {
      /* a line cut short */
    }
  }
  return out;
}

/**
 * Model labels cached in `accounts/<key>/cache/llm-labels.jsonl`: append-only, same lines as the prototype's
 * `ClassificationRepository`, so a run that stopped or crashed continues without re-sending finished batches.
 */
export class FileLabelCache implements LabelCache {
  private data: Map<string, PostLabel> | null = null;
  /** The file ends in a line cut short: start the next write on a new line. */
  private needsNewline = false;

  private readonly files: AppFiles;
  private readonly path: string;

  constructor(files: AppFiles, path: string) {
    this.files = files;
    this.path = path;
  }

  private async load(): Promise<Map<string, PostLabel>> {
    if (this.data === null) {
      const text = (await this.files.readText(this.path)) ?? "";
      this.needsNewline = text !== "" && !text.endsWith("\n");
      this.data = parseCache(text);
    }
    return this.data;
  }

  async get(key: string): Promise<PostLabel | undefined> {
    const label = (await this.load()).get(key);
    return label === undefined ? undefined : copyLabel(label);
  }

  async getMany(keys: readonly string[]): Promise<Map<string, PostLabel>> {
    const data = await this.load();
    const found = new Map<string, PostLabel>();
    for (const key of keys) {
      const label = data.get(key);
      if (label !== undefined) found.set(key, copyLabel(label));
    }
    return found;
  }

  async setMany(entries: ReadonlyMap<string, PostLabel>): Promise<void> {
    if (entries.size === 0) return;
    const data = await this.load();
    let text = this.needsNewline ? "\n" : "";
    this.needsNewline = false;
    for (const [key, label] of entries) {
      text += cacheLine(key, label);
      data.set(key, copyLabel(label));
    }
    await this.files.appendBytes(this.path, new TextEncoder().encode(text));
  }

  get size(): number {
    return this.data?.size ?? 0;
  }
}
