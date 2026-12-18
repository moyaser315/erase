import { CoreError } from "@erase/core";
import type { Platform } from "../../../platform/types.ts";
import { sharedSidecar } from "./client.ts";

export interface BrowserStatus {
  /** A browser is installed (Chrome on this computer, or the one erase downloaded). */
  hasBrowser: boolean;
  supportsSource: boolean;
}

/** Starts the helper if needed and asks what browsers it found. */
export async function browserStatus(platform: Platform, sourceId: string): Promise<BrowserStatus> {
  const client = await sharedSidecar(platform);
  return { hasBrowser: client.ready.browsers.chrome || client.ready.browsers.chromium, supportsSource: client.ready.sources.includes(sourceId) };
}

/** Downloads the browser (the user pressed the button). Calls `onProgress` with percent (or null) and a message. */
export async function installBrowser(platform: Platform, onProgress: (percent: number | null, message: string) => void): Promise<void> {
  const client = await sharedSidecar(platform);
  const done = client.waitFor((e) => (e.type === "install-done" ? true : null), Infinity);
  const off = client.on((e) => {
    if (e.type === "install-progress") onProgress(e.percent, e.message);
  });
  try {
    await client.send({ type: "install-browser" });
    await done;
  } finally {
    off();
  }
}

export type SignInOutcome = { status: "signed-in"; handle: string } | { status: "closed" };

/**
 * Opens the sign-in window. The user signs in there; erase only learns the handle once they are signed in.
 * `abort` closes the wait (the window stays the user's).
 */
export async function openSignIn(options: {
  platform: Platform;
  sourceId: string;
  profileDir: string;
  onOpen?: () => void;
}): Promise<SignInOutcome> {
  const client = await sharedSidecar(options.platform);
  const result = client.waitFor<SignInOutcome>(
    (e) => (e.type === "signed-in" ? { status: "signed-in", handle: e.handle } : e.type === "sign-in-closed" ? { status: "closed" } : null),
    Infinity,
  );
  const off = client.on((e) => {
    if (e.type === "sign-in-open") options.onOpen?.();
  });
  try {
    await client.send({ type: "open-sign-in", source: options.sourceId, profileDir: options.profileDir, preferChrome: true });
    return await result;
  } catch (error) {
    if (error instanceof CoreError) throw error;
    throw new CoreError("delete_unexpected_error", "the browser helper failed");
  } finally {
    off();
  }
}
