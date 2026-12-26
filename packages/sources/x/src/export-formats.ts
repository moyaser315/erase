import type { ExportFormat, SourceArchive } from "@erase/core";
import { exportBackup, exportFilteredArchive } from "./export.ts";
import type { XArchive } from "./types.ts";

function asX(archive: SourceArchive): XArchive {
  if (archive.sourceId !== "x") throw new Error("not an X archive");
  return archive as XArchive;
}

export const xExportFormats: readonly ExportFormat[] = [
  {
    id: "filtered-archive",
    label: "Filtered X archive",
    description: "Only the posts you picked, in X's own archive format (tweets.js).",
    extension: "js",
    mime: "text/javascript",
    build: (archive, ids) => exportFilteredArchive(asX(archive), ids),
  },
  {
    id: "backup",
    label: "Backup of your posts",
    description: "A .zip that erase can read again: the original posts and your account name, no email.",
    extension: "zip",
    mime: "application/zip",
    build: (archive, ids, options) =>
      exportBackup(asX(archive), { ids, ...(options?.generatedAt === undefined ? {} : { generatedAt: options.generatedAt }) }),
  },
];
