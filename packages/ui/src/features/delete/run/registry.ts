import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Services } from "../../../state/index.ts";
import type { Platform } from "../../../platform/types.ts";
import { strings } from "../strings.ts";
import { START_VIEW, type MethodAdapter, type RunControls, type RunView, type StartContext } from "../types.ts";

/** What the screen shows of a run. It lives outside React, so leaving the Clean up screen never stops a run. */
export interface RunSlot {
  view: RunView | null;
  controls: RunControls | null;
  /** The error that kept the run from starting (a `CoreError`): shown with its plain-English copy. */
  error: unknown;
  awake: boolean;
}

export type RunStore = StoreApi<RunSlot>;

const slots = new WeakMap<Platform, Map<string, RunStore>>();

export function runSlot(platform: Platform, accountKey: string, methodId: string): RunStore {
  let map = slots.get(platform);
  if (map === undefined) slots.set(platform, (map = new Map()));
  const id = `${accountKey}:${methodId}`;
  let store = map.get(id);
  if (store === undefined) {
    store = createStore<RunSlot>()(() => ({ view: null, controls: null, error: null, awake: true }));
    map.set(id, store);
  }
  return store;
}

export function useRunSlot(store: RunStore): RunSlot {
  return useStore(store);
}

export const isActive = (view: RunView | null): boolean =>
  view !== null && ["starting", "running", "paused", "waiting-limit", "waiting-pace", "waiting-user"].includes(view.phase);

/** Switches "keep my computer awake" for a run that is going. */
export async function setAwake(platform: Platform, store: RunStore, on: boolean): Promise<void> {
  store.setState({ awake: on });
  if (isActive(store.getState().view)) await platform.keepAwake(on).catch(() => false);
}

/**
 * Starts a confirmed run through its method's adapter and keeps the app's side of it: the background task in the
 * shell, the awake lock and the notification at the end. Errors that stop the start are put in the slot.
 */
export async function startRun(options: {
  services: Services;
  store: RunStore;
  adapter: MethodAdapter;
  context: Omit<StartContext, "report">;
}): Promise<void> {
  const { services, store, adapter } = options;
  const platform = services.platform;
  const taskId = `delete-${options.context.account.key}-${adapter.id}`;
  store.setState({ view: { ...START_VIEW }, controls: null, error: null });
  let total = 0;
  const report = (patch: Partial<RunView>): void => {
    const view = { ...(store.getState().view ?? START_VIEW), ...patch };
    store.setState({ view });
    if (view.total > 0) total = view.total;
    services.tasks.getState().update(taskId, {
      progress: total === 0 ? null : (view.done + view.gone + view.failed) / total,
      detail: strings.run.progress(view.done + view.gone, total),
    });
  };
  try {
    const started = await adapter.start({ ...options.context, report });
    store.setState({ controls: started.controls });
    services.tasks.getState().start({ id: taskId, title: strings.run.heading, cancel: started.controls.stop });
    if (store.getState().awake) await platform.keepAwake(true).catch(() => false);
    void started.finished.then(async (view) => {
      store.setState({ view, controls: null });
      services.tasks.getState().finish(taskId);
      await platform.keepAwake(false).catch(() => false);
      const ok = view.phase === "finished";
      await platform
        .notify(ok ? strings.run.notifyTitle : strings.run.notifyStoppedTitle, ok ? strings.run.notifyBody(view.done + view.gone) : strings.run.notifyStoppedBody)
        .catch(() => {});
    });
  } catch (error) {
    store.setState({ view: null, controls: null, error });
  }
}
