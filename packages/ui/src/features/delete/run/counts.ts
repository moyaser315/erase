import type { DeletionQueue } from "@erase/core";
import type { RunView } from "../types.ts";

/** done / gone / failed / remaining for the selected ids, straight from the queue (the file is the truth). */
export function countsFrom(queue: DeletionQueue, selectedIds: readonly string[]): Pick<RunView, "total" | "done" | "gone" | "failed" | "remaining"> {
  const selected = new Set(selectedIds);
  const out = { total: selected.size, done: 0, gone: 0, failed: 0, remaining: 0 };
  for (const entry of queue.entries()) {
    if (!selected.has(entry.id)) continue;
    if (entry.state === "done") out.done += 1;
    else if (entry.state === "gone") out.gone += 1;
    else if (entry.state === "failed") out.failed += 1;
    else out.remaining += 1;
  }
  return out;
}
