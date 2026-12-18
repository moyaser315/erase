import { exportCsv, exportMarkdown, utf8Encode, type ExportFormat, type SourceArchive } from "@erase/core";
import { sourceRegistry } from "../../sources/engine.ts";
import type { CleanupPlan } from "./plan.ts";

export type ExportId = string;

export interface ExportFile {
  /** `csv`, `markdown`, or the id of one of the source's own formats (`filtered-archive`, `backup`). */
  id: ExportId;
  title: string;
  description: string;
  filename: string;
  mime: string;
  /** Posts inside the file. */
  count: number;
  bytes: Uint8Array;
}

/** Titles for the source's own formats, in plain words. Unknown formats use the source's own label. */
const OWN_COPY: Record<string, { title: string; description: string; filename: string }> = {
  "filtered-archive": {
    title: "Cleaned archive",
    description: "The posts that stay, in the same format as your original archive, for other tools.",
    filename: "posts-that-stay",
  },
  backup: {
    title: "Backup of removed posts",
    description: "A full copy of everything that will be removed, so nothing is lost for good.",
    filename: "removed-posts-backup",
  },
};

const textOf = (value: Uint8Array | string): Uint8Array => (typeof value === "string" ? utf8Encode(value) : value);

/**
 * The files the Export section offers: the source's own formats (the backup holds the removed posts, every
 * other format the posts that stay), then CSV and Markdown, which every source gets from core.
 */
export function buildExports(archive: SourceArchive, plan: CleanupPlan, handle: string): ExportFile[] {
  const source = sourceRegistry.find(archive.sourceId);
  const account = { handle: handle || archive.account?.handle || "" };
  const itemUrl = (post: { id: string }): string | null => source?.links.itemUrl(post, account) ?? null;
  const keepSet = new Set(plan.keepIds);
  const files: ExportFile[] = [];

  for (const format of source?.exports ?? []) {
    const removed = format.id === "backup";
    const ids = removed ? plan.deleteIds : plan.keepIds;
    const copy = OWN_COPY[format.id];
    files.push({
      id: format.id,
      title: copy?.title ?? format.label,
      description: copy?.description ?? format.description,
      filename: `${copy?.filename ?? format.id}.${format.extension}`,
      mime: format.mime,
      count: ids.length,
      bytes: textOf(buildFormat(format, archive, ids)),
    });
  }

  files.push(
    {
      id: "csv",
      title: "Spreadsheet (CSV)",
      description: "Every post with its topic and whether it is removed. Opens in Excel, Numbers or Sheets.",
      filename: "posts.csv",
      mime: "text/csv",
      count: plan.total,
      bytes: utf8Encode(exportCsv(archive.posts, { primary: plan.csvPrimary, labels: plan.csvLabels, itemUrl, deleteIds: plan.deleteIds })),
    },
    {
      id: "markdown",
      title: "Threads (Markdown)",
      description: "The posts that stay, with your own reply threads joined together, as readable text.",
      filename: "threads.md",
      mime: "text/markdown",
      count: archive.posts.filter((p) => p.kind !== "repost" && keepSet.has(p.id)).length,
      bytes: utf8Encode(exportMarkdown(archive.posts, { ids: plan.keepIds, itemUrl, title: handle ? `@${handle}` : "Posts", linkLabel: `View on ${source?.name ?? "the original site"}` })),
    },
  );
  return files;
}

function buildFormat(format: ExportFormat, archive: SourceArchive, ids: readonly string[]): Uint8Array | string {
  return format.build(archive, ids);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
