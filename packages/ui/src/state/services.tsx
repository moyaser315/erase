import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useStore } from "zustand";
import type { Platform } from "../platform/types.ts";
import { createCoreWorker, createArchiveWorker, type ArchiveWorker, type CoreWorker } from "../worker/clients.ts";
import { createAppStore, type AppActions, type AppState, type AppStore, type AppStoreOptions } from "./store.ts";
import { createShellStore, type ShellState, type ShellStore } from "./shell-store.ts";
import { createTaskStore, type TaskState, type TaskStore } from "./tasks.ts";

/** Everything long-lived the screens share. Built once per launch from the platform. */
export interface Services {
  platform: Platform;
  app: AppStore;
  tasks: TaskStore;
  shell: ShellStore;
  /** Created on first use, so tests and screens that never analyze don't start a worker. */
  coreWorker(): CoreWorker;
  archiveWorker(): ArchiveWorker;
  dispose(): void;
}

export interface ServicesOptions extends AppStoreOptions {
  coreWorker?: () => CoreWorker;
  archiveWorker?: () => ArchiveWorker;
}

export function createServices(platform: Platform, options: ServicesOptions = {}): Services {
  let core: CoreWorker | null = null;
  let archive: ArchiveWorker | null = null;
  return {
    platform,
    app: createAppStore(platform, options),
    tasks: createTaskStore(),
    shell: createShellStore(),
    coreWorker: () => (core ??= (options.coreWorker ?? (() => createCoreWorker()))()),
    archiveWorker: () => (archive ??= (options.archiveWorker ?? (() => createArchiveWorker()))()),
    dispose() {
      core?.dispose();
      archive?.dispose();
      core = null;
      archive = null;
    },
  };
}

let current: Services | null = null;

/** The services of the running app, for area stores that live outside React. Throws before the app mounts. */
export function getServices(): Services {
  if (current === null) throw new Error("the app has not started yet");
  return current;
}

const ServicesContext = createContext<Services | null>(null);

export function ServicesProvider({ services, children }: { services: Services; children: ReactNode }) {
  useEffect(() => {
    current = services;
    return () => {
      if (current === services) current = null;
    };
  }, [services]);
  // Set during render too, so a child's first store call already finds it.
  current = services;
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (services === null) throw new Error("needs a <ServicesProvider>");
  return services;
}

export function useApp<T>(selector: (state: AppState & AppActions) => T): T {
  return useStore(useServices().app, selector);
}

export function useTasks<T>(selector: (state: TaskState) => T): T {
  return useStore(useServices().tasks, selector);
}

export function useShell<T>(selector: (state: ShellState) => T): T {
  return useStore(useServices().shell, selector);
}

/** Actions never change, so this does not re-render. */
export function useAppActions(): AppActions {
  const app = useServices().app;
  return useMemo(() => app.getState(), [app]);
}
