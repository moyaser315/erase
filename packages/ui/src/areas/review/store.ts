import type { Mark } from "@erase/core";
import { createAreaStore } from "../../state/area-store.ts";

/** One step of this session, so it can be undone. `previous` is the mark before (undefined: none). */
export type ReviewStep = { type: "mark"; id: string; mark: Mark; previous: Mark | undefined } | { type: "skip"; id: string };

interface ReviewStore {
  /** Posts skipped this session; they come back at the end. */
  skipped: string[];
  history: ReviewStep[];
  push(step: ReviewStep): void;
  pop(): ReviewStep | undefined;
  unskip(id: string): void;
  clearSkipped(): void;
}

/** Screen-only state. Decisions themselves live in the project (`post_marks`) so they survive a restart. */
export const useReviewStore = createAreaStore<ReviewStore>((set, get) => ({
  skipped: [],
  history: [],
  push: (step) => set((s) => ({ history: [...s.history, step], skipped: step.type === "skip" ? [...s.skipped, step.id] : s.skipped })),
  pop: () => {
    const history = get().history;
    const step = history[history.length - 1];
    if (step !== undefined) set({ history: history.slice(0, -1) });
    return step;
  },
  unskip: (id) => set((s) => ({ skipped: s.skipped.filter((x) => x !== id) })),
  clearSkipped: () => set({ skipped: [] }),
}));
