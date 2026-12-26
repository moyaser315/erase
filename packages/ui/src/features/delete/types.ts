import type { ArchiveView, CleanupMethod, Clock, DeleteSelection, DeletionQueue, SourceArchive, SourceDefinition } from "@erase/core";
import type { Platform } from "../../platform/types.ts";
import type { AccountRef } from "../../state/index.ts";
import type { XApiSettings } from "@erase/source-x";

/** The selection the cleanup screen hands over (published by `cleanup` in `DeleteSlotProps`). */
export interface DeleteSelectionProps {
  /** Post ids to delete, in archive order. */
  ids: readonly string[];
  counts: { post: number; reply: number; repost: number; total: number };
  keptCount: number;
  totalCount: number;
}

/**
 * Things only tests (and the dev entry) change: where the X API lives, the clock, the sign-in timeout.
 * The app never sets these; real runs use X's published endpoints and limits.
 */
export interface DeleteEnv {
  xSettings?: Partial<XApiSettings>;
  clock?: Clock;
  random?: () => number;
  /** How long the browser sign-in (OAuth) waits for the redirect. Default 3 minutes. */
  signInTimeoutMs?: number;
  /** Absolute folder for the browser profile; the desktop platform resolves it when this is not set. */
  profileDir?: string;
}

/** What the run flow needs to know about a run, whichever method makes it. */
export type RunPhase = "starting" | "running" | "paused" | "waiting-limit" | "waiting-pace" | "waiting-user" | "finished" | "stopped" | "halted";

export interface RunView {
  phase: RunPhase;
  total: number;
  done: number;
  gone: number;
  failed: number;
  remaining: number;
  etaS: number | null;
  /** Approximate cost so far; `null` for a free method. */
  spentUsd: number | null;
  /** Seconds since the epoch while waiting for a limit or for the pace. */
  waitingUntil: number | null;
  /** Code of the error that stopped the run (never a message with ids or tokens). */
  stopCode: string | null;
  /** The user must act in the browser window first. */
  needsUser: "login" | null;
}

export const START_VIEW: RunView = {
  phase: "starting",
  total: 0,
  done: 0,
  gone: 0,
  failed: 0,
  remaining: 0,
  etaS: null,
  spentUsd: null,
  waitingUntil: null,
  stopCode: null,
  needsUser: null,
};

export interface RunControls {
  pause(): void;
  resume(): void;
  stop(): void;
}

/** What `RunFlow` gives a method to start a confirmed run. */
export interface StartContext {
  platform: Platform;
  account: AccountRef;
  source: SourceDefinition;
  method: CleanupMethod;
  archive: SourceArchive;
  selection: DeleteSelection;
  view: ArchiveView;
  queue: DeletionQueue;
  /** The execute switch: without it the core refuses the run (dry run only). */
  execute: boolean;
  typedPhrase: string;
  confirmedSelection: string;
  riskAccepted: boolean;
  backup: (request: { ids: string[] }) => Promise<void>;
  env: DeleteEnv;
  now: () => number;
  /** Reports progress. */
  report(patch: Partial<RunView>): void;
}

export interface StartedRun {
  controls: RunControls;
  /** Resolves with the final view when the run ends for any reason; never rejects. */
  finished: Promise<RunView>;
}

/** The UI half of one cleanup method: its setup screen and how a confirmed run starts. */
export interface MethodAdapter {
  /** Same as `CleanupMethod.id` / `kind`. */
  id: string;
  kind: "api" | "browser";
  /** `null` when this build can run it, else the plain reason it cannot. */
  unavailable(platform: Platform, env: DeleteEnv): string | null;
  start(context: StartContext): Promise<StartedRun>;
}

export interface SetupProps {
  account: AccountRef;
  archiveAccountId: string | null;
  platform: Platform;
  env: DeleteEnv;
  /** Called when the method can run (signed in, opted in). */
  onReady(ready: boolean): void;
}
