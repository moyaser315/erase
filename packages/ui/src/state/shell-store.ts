import { createStore, type StoreApi } from "zustand/vanilla";

export type StepId = "story" | "topics" | "review" | "cleanup";

export interface ShellState {
  /** Small count next to a step in the sidebar when it has something to do. */
  badges: Partial<Record<StepId, number>>;
  /** Drives "Removing N of M posts" in the sidebar; `null` hides it. */
  removal: { selected: number; total: number } | null;
  setBadge(step: StepId, count: number | null): void;
  setRemoval(removal: { selected: number; total: number } | null): void;
}

export type ShellStore = StoreApi<ShellState>;

export function createShellStore(): ShellStore {
  return createStore<ShellState>()((set) => ({
    badges: {},
    removal: null,
    setBadge: (step, count) =>
      set((s) => {
        const badges = { ...s.badges };
        if (count === null || count <= 0) delete badges[step];
        else badges[step] = count;
        return { badges };
      }),
    setRemoval: (removal) => set({ removal }),
  }));
}
