import type { CleanupMethod } from "@erase/core";
import { ApiDeletionBackend } from "./backend.ts";
import { estimateApi, planApiDeletion, createApiRunner } from "./pricing.ts";
import { countDeletions } from "@erase/core";
import { resolveXApiSettings, type XApiSettings } from "./settings.ts";
import { XClient } from "./x-client.ts";
import type { XCredentials, XToken } from "./auth.ts";

/** What the app puts in `CleanupRunnerContext.session` for the X API method (read from the keychain). */
export interface XSession {
  credentials: XCredentials | null;
  token: XToken | null;
  /** Saves a refreshed token (keychain) before it is used: X's refresh tokens are single use. */
  onToken: (token: XToken) => void | Promise<void>;
}

function settingsOf(value: unknown): XApiSettings {
  return resolveXApiSettings((value ?? {}) as Partial<XApiSettings>);
}

function clientOf(context: { fetcher: import("@erase/core").Fetcher; clock: import("@erase/core").Clock; session?: unknown; settings?: unknown }): XClient {
  const session = context.session as XSession;
  return new XClient({
    settings: settingsOf(context.settings),
    fetcher: context.fetcher,
    credentials: session.credentials,
    token: session.token,
    clock: context.clock,
    onToken: session.onToken,
  });
}

/** The X API method: delete posts and replies by id and undo reposts, with the user's own developer app. */
export const xApiCleanup: CleanupMethod = {
  id: "api",
  kind: "api",
  name: "X API",
  summary: "Deletes through X's official API with your own developer app. Paid per request by X, within X's published limits.",
  setupSteps: [
    "Create a developer app on developer.x.com and copy its client id.",
    "Add the callback address shown in erase to the app.",
    "Sign in to X when erase asks you to.",
  ],
  risks: [
    "X charges for each request. erase shows the cost range before anything is sent.",
    "Deleted posts cannot be brought back. Your backup is saved first.",
  ],
  plan: (input) => planApiDeletion(input.selection, input.view, input.entries, settingsOf(input.settings)),
  estimate: (input) =>
    estimateApi(countDeletions(input.selection, input.view, input.entries), settingsOf(input.settings)),
  createBackend: (context) => {
    const settings = settingsOf(context.settings);
    return new ApiDeletionBackend(clientOf(context), settings.lookupBatchSize, (id) => context.view.posts.get(id)?.kind);
  },
  createRunner: (context) =>
    createApiRunner({
      prepared: context.prepared,
      client: clientOf(context),
      view: context.view,
      settings: settingsOf(context.settings),
      clock: context.clock,
      ...(context.random === undefined ? {} : { random: context.random }),
      ...(context.onProgress === undefined ? {} : { onProgress: context.onProgress }),
    }),
};

export const xCleanupMethods: readonly CleanupMethod[] = [xApiCleanup];
