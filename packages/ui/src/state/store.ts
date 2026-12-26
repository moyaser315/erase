import {
  CoreError,
  DEFAULTS,
  newProject,
  projectMatches,
  touchProject,
  type Analysis,
  type ProjectState,
} from "@erase/core";
import { createStore, type StoreApi } from "zustand/vanilla";
import { accountKey } from "../platform/paths.ts";
import type { ArchivePick, Platform } from "../platform/types.ts";
import {
  listAccounts,
  loadSettings,
  loadStoredArchive,
  readProject,
  readSummary,
  removeAccountData,
  saveSettings,
  storeArchive,
  writeProject,
  writeSummary,
  type AccountEntry,
} from "./persistence.ts";
import type { ArchiveSummary } from "./summary.ts";
import { UndoStack, type UndoEntry } from "./undo.ts";

export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";

/** Who the open archive belongs to. `key` names its folder (`accounts/<key>/`). */
export interface AccountRef {
  sourceId: string;
  accountId: string;
  handle: string;
  key: string;
}

export function accountRefOf(summary: ArchiveSummary): AccountRef {
  return { sourceId: summary.sourceId, accountId: summary.accountId, handle: summary.handle, key: accountKey(summary.sourceId, summary.accountId) };
}

export interface AppState {
  /** `booting` until the last account (if any) has been looked for. */
  phase: "booting" | "ready";
  accounts: AccountEntry[];
  /** The open account, or null. Several accounts can be saved (`accounts`); one is open at a time. */
  account: AccountRef | null;
  summary: ArchiveSummary | null;
  project: ProjectState | null;
  /** Result of the analysis worker for this session; never saved (the archive is re-read). */
  analysis: Analysis | null;
  saveStatus: SaveStatus;
  saveError: string | null;
  undoLabel: string | null;
  redoLabel: string | null;
}

export interface AppActions {
  /** Looks for the remembered account and opens it. Call once at launch. */
  boot(): Promise<void>;
  /** Opens a saved account (summary + project). Resolves false when it has no saved data. */
  openAccount(key: string): Promise<boolean>;
  /**
   * Starts (or restarts) an account from a freshly read archive: saves its summary and a copy of the
   * archive, keeps an existing project for the same archive, else creates one, and remembers it.
   */
  startAccount(summary: ArchiveSummary, pick?: ArchivePick): Promise<void>;
  /** Forgets the open account (back to the welcome screen). Saved data stays. */
  closeAccount(): Promise<void>;
  /** Deletes an account's saved data. */
  removeAccount(key: string): Promise<void>;
  /** The archive kept for the open account, as core input. */
  storedArchive(): ReturnType<typeof loadStoredArchive>;
  setAnalysis(analysis: Analysis | null): void;
  /**
   * Changes the project through `mutate` on a draft (records are shallow-copied: replace entries, never
   * edit nested objects in place). Saved automatically. With a `label` the change can be undone.
   */
  updateProject(label: string | null, mutate: (draft: ProjectState) => void): void;
  /** Pushes a custom undo step (for state outside the project). */
  pushUndo(entry: UndoEntry): void;
  undo(): void;
  redo(): void;
  /** Writes any pending change now; resolves when it is on disk. */
  flush(): Promise<void>;
}

export type AppStore = StoreApi<AppState & AppActions>;

export interface AppStoreOptions {
  /** Wait after the last change before writing. Default 600 ms. */
  saveDelayMs?: number;
}

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.slice() as T;
  if (value !== null && typeof value === "object") return Object.assign(Object.create(Object.getPrototypeOf(value)), value) as T;
  return value;
}

function sameShallow(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  return ka.every((k) => Object.hasOwn(rb, k) && ra[k] === rb[k]);
}

function plainProject(project: ProjectState): ProjectState {
  const draft = { ...project } as Record<string, unknown>;
  for (const key of Object.keys(draft)) draft[key] = cloneValue(draft[key]);
  return draft as unknown as ProjectState;
}

export function createAppStore(platform: Pick<Platform, "files">, options: AppStoreOptions = {}): AppStore {
  const delay = options.saveDelayMs ?? 600;
  const files = platform.files;
  const undoStack = new UndoStack();
  let lastSaved: ProjectState | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> = Promise.resolve();

  const store: AppStore = createStore<AppState & AppActions>()((set, get) => {
    const syncUndo = (): void => set({ undoLabel: undoStack.undoLabel, redoLabel: undoStack.redoLabel });

    const applyKeys = (patch: Partial<ProjectState>): void => {
      const current = get().project;
      if (!current) return;
      const next = { ...current, ...patch } as ProjectState;
      touchProject(next);
      set({ project: next });
    };

    const write = (): Promise<void> => {
      const { project, account } = get();
      if (!project || !account || project === lastSaved) return writing;
      set({ saveStatus: "saving" });
      const snapshot = project;
      writing = writing
        .catch(() => undefined)
        .then(async () => {
          try {
            await writeProject(files, account.key, snapshot);
            lastSaved = snapshot;
            set({ saveStatus: get().project === snapshot ? "saved" : "dirty", saveError: null });
          } catch (error) {
            set({ saveStatus: "error", saveError: error instanceof Error ? error.message : String(error) });
          }
        });
      return writing;
    };

    const resetSession = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      undoStack.clear();
      lastSaved = null;
    };

    return {
      phase: "booting",
      accounts: [],
      account: null,
      summary: null,
      project: null,
      analysis: null,
      saveStatus: "idle",
      saveError: null,
      undoLabel: null,
      redoLabel: null,

      async boot() {
        const accounts = await listAccounts(files);
        set({ accounts });
        const { lastAccountKey } = await loadSettings(files);
        if (lastAccountKey !== null) await get().openAccount(lastAccountKey);
        set({ phase: "ready" });
      },

      async openAccount(key) {
        await get().flush();
        const summary = await readSummary(files, key);
        if (summary === null) return false;
        let project: ProjectState | null;
        try {
          project = await readProject(files, key);
        } catch (error) {
          if (!(error instanceof CoreError)) throw error;
          project = null; // a damaged project file: start over rather than refuse to open
        }
        resetSession();
        project ??= newProject({
          k: DEFAULTS.k_default,
          account_id: summary.accountId,
          username: summary.handle,
          fingerprint: summary.fingerprint,
          post_count: summary.postCount,
        });
        lastSaved = project;
        set({ account: accountRefOf(summary), summary, project, analysis: null, saveStatus: "idle", saveError: null });
        syncUndo();
        await saveSettings(files, { version: 1, lastAccountKey: key });
        return true;
      },

      async startAccount(summary, pick) {
        if (summary.accountId === "") throw new CoreError("archive_invalid", "the archive has no account id");
        await get().flush();
        const ref = accountRefOf(summary);
        await writeSummary(files, summary);
        if (pick) await storeArchive(files, ref.key, pick);
        let project: ProjectState | null = null;
        try {
          project = await readProject(files, ref.key);
        } catch (error) {
          if (!(error instanceof CoreError)) throw error;
        }
        const matches =
          project !== null &&
          project.fingerprint === summary.fingerprint &&
          project.post_count === summary.postCount &&
          project.fingerprint !== "";
        if (!matches) {
          project = newProject({
            k: DEFAULTS.k_default,
            account_id: summary.accountId,
            username: summary.handle,
            fingerprint: summary.fingerprint,
            post_count: summary.postCount,
          });
          await writeProject(files, ref.key, project);
        }
        resetSession();
        lastSaved = project;
        set({
          account: ref,
          summary,
          project,
          analysis: null,
          saveStatus: "saved",
          saveError: null,
          accounts: await listAccounts(files),
        });
        syncUndo();
        await saveSettings(files, { version: 1, lastAccountKey: ref.key });
      },

      async closeAccount() {
        await get().flush();
        resetSession();
        set({ account: null, summary: null, project: null, analysis: null, saveStatus: "idle" });
        syncUndo();
        await saveSettings(files, { version: 1, lastAccountKey: null });
      },

      async removeAccount(key) {
        if (get().account?.key === key) await get().closeAccount();
        await removeAccountData(files, key);
        set({ accounts: await listAccounts(files) });
      },

      async storedArchive() {
        const account = get().account;
        return account === null ? null : loadStoredArchive(files, account.key);
      },

      setAnalysis: (analysis) => set({ analysis }),

      updateProject(label, mutate) {
        const prev = get().project;
        if (!prev) throw new CoreError("project_invalid", "no project is open");
        const draft = plainProject(prev);
        mutate(draft);
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        const prevRec = prev as unknown as Record<string, unknown>;
        const draftRec = draft as unknown as Record<string, unknown>;
        for (const key of Object.keys(draftRec)) {
          if (key === "updated_at") continue;
          if (sameShallow(prevRec[key], draftRec[key])) {
            draftRec[key] = prevRec[key]; // unchanged: keep identity so selectors don't re-render
          } else {
            before[key] = prevRec[key];
            after[key] = draftRec[key];
          }
        }
        if (Object.keys(after).length === 0) return;
        touchProject(draft);
        set({ project: draft });
        if (label !== null) {
          undoStack.push({
            label,
            undo: () => applyKeys(before as Partial<ProjectState>),
            redo: () => applyKeys(after as Partial<ProjectState>),
          });
          syncUndo();
        }
      },

      pushUndo(entry) {
        undoStack.push(entry);
        syncUndo();
      },
      undo() {
        undoStack.undo();
        syncUndo();
      },
      redo() {
        undoStack.redo();
        syncUndo();
      },

      async flush() {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        await write();
        await writing;
      },
    };
  });

  store.subscribe((state, prev) => {
    if (state.project !== prev.project && state.project !== null && state.project !== lastSaved) {
      scheduleSave();
    }
  });

  function scheduleSave(): void {
    if (timer !== undefined) clearTimeout(timer);
    store.setState({ saveStatus: "dirty" });
    timer = setTimeout(() => {
      timer = undefined;
      void store.getState().flush();
    }, delay);
  }

  return store;
}
