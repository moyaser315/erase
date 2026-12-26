import { createStore, type StoreApi } from "zustand/vanilla";

export interface BackgroundTaskInfo {
  id: string;
  title: string;
  /** 0 to 1, or `null` when the amount of work is not known. */
  progress: number | null;
  /** Short line under the bar, e.g. "Reading your posts". */
  detail: string;
  startedAt: number;
  /** Estimated seconds left, or `null` until there is enough data. */
  etaSeconds: number | null;
  cancel?: () => void;
}

export interface TaskState {
  tasks: BackgroundTaskInfo[];
  start(task: Pick<BackgroundTaskInfo, "id" | "title"> & Partial<Pick<BackgroundTaskInfo, "detail" | "cancel">>): void;
  update(id: string, patch: { progress?: number | null; detail?: string }): void;
  finish(id: string): void;
}

/** Seconds left when `done` of `total` took `elapsedSeconds`; `null` before 3% or when finished. */
export function estimateEta(elapsedSeconds: number, done: number, total: number): number | null {
  if (total <= 0 || done <= 0 || done >= total) return null;
  const fraction = done / total;
  if (fraction < 0.03 || elapsedSeconds < 2) return null;
  return Math.round((elapsedSeconds / fraction) * (1 - fraction));
}

/** "about 2 min", "30 s"; plain words for the UI. */
export function formatDuration(seconds: number): string {
  if (seconds < 45) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `about ${hours} h` : `about ${hours} h ${rest} min`;
}

export type TaskStore = StoreApi<TaskState>;

export function createTaskStore(now: () => number = Date.now): TaskStore {
  return createStore<TaskState>()((set) => ({
    tasks: [],
    start: (task) =>
      set((s) => ({
        tasks: [
          ...s.tasks.filter((t) => t.id !== task.id),
          { progress: null, detail: "", etaSeconds: null, startedAt: now(), ...task },
        ],
      })),
    update: (id, patch) =>
      set((s) => ({
        tasks: s.tasks.map((t) => {
          if (t.id !== id) return t;
          const progress = patch.progress === undefined ? t.progress : patch.progress;
          const eta =
            progress === null ? null : estimateEta((now() - t.startedAt) / 1000, progress, 1);
          return { ...t, progress, detail: patch.detail ?? t.detail, etaSeconds: eta };
        }),
      })),
    finish: (id) => set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),
  }));
}
