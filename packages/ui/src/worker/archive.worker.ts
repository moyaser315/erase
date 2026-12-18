// Reads an archive and reports who it belongs to and how big it is, off the main thread.
import type { ArchiveInput } from "@erase/core";
import { sourceRegistry } from "../sources/engine.ts";
import { summarizeArchive, type ArchiveSummary } from "../state/summary.ts";

interface SummarizeRequest {
  id: number;
  type: "summarize";
  input: ArchiveInput;
}

export type ArchiveWorkerRequest = SummarizeRequest;
export type ArchiveWorkerResponse =
  | { id: number; type: "result"; result: ArchiveSummary }
  | { id: number; type: "error"; message: string; code?: string };

const scope = globalThis as unknown as {
  onmessage: ((event: { data: SummarizeRequest }) => void) | null;
  postMessage(message: ArchiveWorkerResponse): void;
};

scope.onmessage = async (event) => {
  const { id, type, input } = event.data;
  if (type !== "summarize") return;
  try {
    scope.postMessage({ id, type: "result", result: summarizeArchive(await sourceRegistry.parse(input)) });
  } catch (error) {
    const code = (error as { code?: string }).code;
    scope.postMessage({
      id,
      type: "error",
      message: error instanceof Error ? error.message : String(error),
      ...(code ? { code } : {}),
    });
  }
};
