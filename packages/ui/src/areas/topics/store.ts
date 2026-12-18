import type { PostKind, PostSort, Relevance } from "@erase/core";
import { createAreaStore } from "../../state/area-store.ts";

/** Screen state only (what is typed and filtered). Marks and edits live in the project. */
export interface TopicsUiState {
  /** "Search every post" on the topics grid. */
  globalQuery: string;
  /** "Search in this topic" on a topic page. */
  topicQuery: string;
  kinds: PostKind[];
  relevance: Relevance[];
  sort: PostSort;
  setGlobalQuery(query: string): void;
  setTopicQuery(query: string): void;
  toggleKind(kind: PostKind): void;
  toggleRelevance(level: Relevance): void;
  setSort(sort: PostSort): void;
  /** Clears the filters of a topic page (not the global search). */
  resetTopicFilters(): void;
}

const toggle = <T,>(list: readonly T[], value: T): T[] => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

export const useTopicsStore = createAreaStore<TopicsUiState>((set) => ({
  globalQuery: "",
  topicQuery: "",
  kinds: [],
  relevance: [],
  sort: "newest",
  setGlobalQuery: (globalQuery) => set({ globalQuery }),
  setTopicQuery: (topicQuery) => set({ topicQuery }),
  toggleKind: (kind) => set((s) => ({ kinds: toggle(s.kinds, kind) })),
  toggleRelevance: (level) => set((s) => ({ relevance: toggle(s.relevance, level) })),
  setSort: (sort) => set({ sort }),
  resetTopicFilters: () => set({ topicQuery: "", kinds: [], relevance: [], sort: "newest" }),
}));
