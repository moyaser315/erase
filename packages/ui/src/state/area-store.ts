import { createStore, type StateCreator, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { getServices, type Services } from "./services.tsx";

const resetters: Array<() => void> = [];

/**
 * Creates a zustand store for one area (`src/areas/<area>/store.ts`). The initializer gets `services()`
 * to reach the platform, the app store and the task store at call time. Returns a hook:
 * `useTopicsStore((s) => s.query)`; the store itself is `useTopicsStore.store`.
 *
 * Area stores hold screen state (filters, scroll, selection). Anything that must survive a restart
 * belongs in the project (`updateProject`) or in a file through `platform.files`.
 */
export function createAreaStore<T>(
  initializer: (set: StoreApi<T>["setState"], get: StoreApi<T>["getState"], services: () => Services) => T,
) {
  const initial: StateCreator<T> = (set, get) => initializer(set, get, getServices);
  const store = createStore<T>()(initial);
  const baseline = store.getState();
  resetters.push(() => store.setState(baseline, true));
  const hook = <S,>(selector: (state: T) => S): S => useStore(store, selector);
  hook.store = store;
  return hook;
}

/** Puts every area store back to its first state (called when the account changes). */
export function resetAreaStores(): void {
  for (const reset of resetters) reset();
}
