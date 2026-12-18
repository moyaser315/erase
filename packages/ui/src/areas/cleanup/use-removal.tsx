import { selectedForDeletion } from "@erase/core";
import { useEffect, useMemo } from "react";
import { useApp, useServices } from "../../state/index.ts";
import { decisionsFor } from "./plan.ts";

/**
 * The one source of the sidebar counter "Removing N of M". Mount it once in a component that is always
 * on screen (the Shell); Topics, Review and Clean up then show the same numbers because they all
 * read decisions through core, and it updates after any mark change anywhere.
 */
export function useRemovalCounter(): void {
  const { shell } = useServices();
  const analysis = useApp((s) => s.analysis);
  const project = useApp((s) => s.project);
  const counts = useMemo(() => {
    if (!analysis || !project) return null;
    const ids = analysis.archive.posts.map((p) => p.id);
    return { selected: selectedForDeletion(ids, decisionsFor(analysis, project)).length, total: ids.length };
  }, [analysis, project]);
  const selected = counts?.selected;
  const total = counts?.total;
  useEffect(() => {
    shell.getState().setRemoval(selected === undefined || total === undefined ? null : { selected, total });
  }, [shell, selected, total]);
}

/** Renders nothing; mounts {@link useRemovalCounter} (for the Shell and for tests). */
export function RemovalCounter(): null {
  useRemovalCounter();
  return null;
}
