import type { ArchiveInput } from "@erase/core";
import type { ArchivePick } from "../platform/types.ts";
import type { Services } from "./services.tsx";
import type { ArchiveSummary } from "./summary.ts";

/** The core's archive input for a pick (the zip's bytes, or the folder's `data/*.js` map). */
export function inputOf(pick: ArchivePick): ArchiveInput {
  return pick.kind === "zip" ? pick.bytes : pick.files;
}

/** Reads a pick in the archive worker and returns who it belongs to and how big it is. Nothing is saved yet. */
export async function summarizePick(services: Services, pick: ArchivePick, signal?: AbortSignal): Promise<ArchiveSummary> {
  // The worker gets a copy, so the pick stays usable for `startAccount` (which keeps the archive).
  const input = pick.kind === "zip" ? pick.bytes.slice() : new Map(pick.files);
  return services.archiveWorker().summarize(input, {
    ...(signal ? { signal } : {}),
    ...(pick.kind === "zip" ? { transfer: [(input as Uint8Array).buffer as ArrayBuffer] } : {}),
  });
}

/** After the user confirmed "Is this you?": saves the account and its archive, and makes it the open one. */
export async function confirmArchive(services: Services, summary: ArchiveSummary, pick: ArchivePick): Promise<void> {
  await services.app.getState().startAccount(summary, pick);
}
