import { CoreError } from "@erase/core";
import { describeError } from "../../components/errors.ts";
import type { ArchivePick } from "../../platform/types.ts";
import { SOURCES, getSource } from "../../sources/registry.ts";
import { summarizePick } from "../../state/open-archive.ts";
import type { Services } from "../../state/services.tsx";
import type { ArchiveSummary } from "../../state/summary.ts";
import { strings } from "./strings.ts";
import { listZipNames, looksLikePhotos } from "./zip-names.ts";

/** What went wrong with a chosen archive, in words a person can act on. */
export interface ArchiveProblem {
  title: string;
  message: string;
}

export class ArchiveProblemError extends Error {
  readonly problem: ArchiveProblem;
  constructor(problem: ArchiveProblem) {
    super(problem.title);
    this.name = "ArchiveProblemError";
    this.problem = problem;
  }
}

/** The plain-English problem for anything thrown while checking an archive. */
export function problemOf(error: unknown): ArchiveProblem {
  if (error instanceof ArchiveProblemError) return error.problem;
  const copy = describeError(error);
  const code = error instanceof CoreError ? error.code : "";
  if (code === "archive_unrecognized") {
    return { title: "That doesn't look like a supported archive", message: copy.message };
  }
  return { title: copy.title, message: copy.message };
}

/**
 * Reads the chosen archive and checks it is a real archive of a supported platform (and the platform the
 * user chose). Returns its summary; throws `ArchiveProblemError` or a `CoreError` otherwise.
 */
export async function checkArchive(
  services: Services,
  pick: ArchivePick,
  expectedSourceId: string,
  signal?: AbortSignal,
): Promise<ArchiveSummary> {
  if (pick.kind === "zip" && looksLikePhotos(listZipNames(pick.bytes))) {
    throw new ArchiveProblemError(strings.problemPhotos);
  }
  const summary = await summarizePick(services, pick, signal);
  const found = SOURCES.find((s) => s.id === summary.sourceId);
  if (found === undefined || !found.enabled) {
    throw new ArchiveProblemError(strings.problemUnsupportedPlatform(found?.name ?? summary.sourceId));
  }
  if (summary.sourceId !== expectedSourceId) {
    throw new ArchiveProblemError(strings.problemOtherPlatform(found.name, getSource(expectedSourceId).name));
  }
  if (summary.accountId === "") throw new ArchiveProblemError(strings.problemNoAccount);
  if (summary.postCount === 0) throw new ArchiveProblemError(strings.problemEmpty);
  return summary;
}
