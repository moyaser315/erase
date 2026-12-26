import { createAreaStore } from "../../state/area-store.ts";

export type RunPhase = "idle" | "running" | "cancelled" | "done" | "error";

export interface RunState {
  phase: RunPhase;
  /** Posts sorted in this run, of `total` that still needed it. */
  done: number;
  total: number;
  /** Posts the AI could not sort in the last run (they stay in "Not sorted yet"). */
  failed: number;
  detail: string;
  /** Anything thrown; shown by `ErrorMessage`. */
  error: unknown;
}

export const IDLE_RUN: RunState = { phase: "idle", done: 0, total: 0, failed: 0, detail: "", error: null };

/** Screen state of the AI setup and labeling run. Not saved: the labels themselves live in the project. */
export const useAiStore = createAreaStore<{ run: RunState; setRun(patch: Partial<RunState>): void; resetRun(): void }>((set) => ({
  run: IDLE_RUN,
  setRun: (patch) => set((s) => ({ run: { ...s.run, ...patch } })),
  resetRun: () => set({ run: IDLE_RUN }),
}));
