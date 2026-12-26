import { useMemo } from "react";
import { unclassified } from "@erase/core";
import { useApp } from "../../state/services.tsx";
import { choiceOf, isLocalChoice, presetByName } from "./config.ts";
import { useAiStore } from "./store.ts";

export type AiPhase = "none" | "configured" | "running" | "partial" | "done";

export interface AiStatus {
  phase: AiPhase;
  labeled: number;
  total: number;
  /** Preset name, or null when none is chosen. */
  provider: string | null;
  local: boolean;
}

/** Where the AI topics stand for the open account, for banners and the settings screen. */
export function useAiStatus(): AiStatus {
  const project = useApp((s) => s.project);
  const summary = useApp((s) => s.summary);
  const analysis = useApp((s) => s.analysis);
  const runPhase = useAiStore((s) => s.run.phase);
  return useMemo(() => {
    const choice = choiceOf(project);
    const total = analysis?.archive.posts.length ?? summary?.postCount ?? 0;
    let labeled = 0;
    if (project !== null) for (const id of Object.keys(project.labels)) if (project.labels[id]!.source !== "unclassified") labeled++;
    const provider = choice !== null && presetByName(choice.preset) !== null ? choice.preset : null;
    const local = choice !== null && isLocalChoice(choice);
    let phase: AiPhase;
    if (runPhase === "running") phase = "running";
    else if (project === null || choice === null) phase = "none";
    else if (labeled === 0 && project.taxonomy === null) phase = "configured";
    else if (total > 0 && analysis !== null && unclassified(analysis.archive.posts.map((p) => p.id), project).length === 0) phase = "done";
    else if (total > 0 && labeled >= total) phase = "done";
    else phase = labeled === 0 ? "configured" : "partial";
    return { phase, labeled, total, provider, local };
  }, [project, summary, analysis, runPhase]);
}
