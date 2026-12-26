import { DEFAULT_SOURCE_ID } from "../../sources/registry.ts";
import type { ArchivePick } from "../../platform/types.ts";
import { createAreaStore } from "../../state/area-store.ts";
import type { ArchiveSummary } from "../../state/summary.ts";

/** Where "choose a platform" goes next. */
export type PlatformNext = "guide" | "archive";

export interface OnboardingState {
  /** The platform the user picked (the only enabled one until more ship). */
  sourceId: string;
  /** The archive the user chose and its summary, kept in memory until it has been saved. */
  pick: ArchivePick | null;
  summary: ArchiveSummary | null;
  /** True once the demo archive was chosen (skips "Is this you?"). */
  demo: boolean;
  /** Set when processing finished: the story screen shows the "Topics are on their way" banner. */
  showBanner: boolean;
  setSource(sourceId: string): void;
  setArchive(pick: ArchivePick, summary: ArchiveSummary, demo?: boolean): void;
  clearArchive(): void;
  finish(): void;
  hideBanner(): void;
}

/** Screen state of the first-run flow. Nothing here is saved to disk. */
export const useOnboardingStore = createAreaStore<OnboardingState>((set) => ({
  sourceId: DEFAULT_SOURCE_ID,
  pick: null,
  summary: null,
  demo: false,
  showBanner: false,
  setSource: (sourceId) => set({ sourceId }),
  setArchive: (pick, summary, demo = false) => set({ pick, summary, demo }),
  clearArchive: () => set({ pick: null, summary: null, demo: false }),
  finish: () => set({ pick: null, summary: null, demo: false, showBanner: true }),
  hideBanner: () => set({ showBanner: false }),
}));
