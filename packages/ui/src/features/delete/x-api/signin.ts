import {
  CoreError,
  originOf,
  systemClock,
  type Clock,
  type Fetcher,
} from "@erase/core";
import { resolveXApiSettings, X_ORIGINS, XClient, type XApiSettings } from "@erase/source-x";
import type { Platform } from "../../../platform/types.ts";
import type { DeleteEnv } from "../types.ts";
import { clearSession, loadClientId, loadSession, saveSession, tokenSaver } from "./session.ts";

export const SIGN_IN_TIMEOUT_MS = 3 * 60 * 1000;

export function settingsOf(env: DeleteEnv): XApiSettings {
  return resolveXApiSettings(env.xSettings ?? {});
}

/** The origins the X client may reach: X itself, or a local fake in tests. */
export function fetcherFor(platform: Platform, settings: XApiSettings): Fetcher {
  return platform.fetcher([...X_ORIGINS, originOf(settings.apiBase)]);
}

export interface SignInResult {
  username: string;
  userId: string;
}

/**
 * Sign in with X: opens X's consent page with PKCE in the user's browser and waits for the redirect on the
 * loopback listener (`platform.oauth`). The code is exchanged at once; the token is saved to the keychain before
 * use. Then one `me` request shows who signed in; if it is not the archive's account, nothing is kept.
 * Throws `CoreError`: `x_sign_in_failed` (timeout, cancel, no listener), `x_sign_in_state_mismatch`,
 * `x_owner_mismatch`, `x_credentials_missing`.
 */
export async function signInWithX(options: {
  platform: Platform;
  accountKey: string;
  archiveAccountId: string | null;
  env: DeleteEnv;
  signal?: AbortSignal;
}): Promise<SignInResult> {
  const { platform, accountKey, env } = options;
  const oauth = platform.oauth;
  if (oauth === undefined) throw new CoreError("x_sign_in_failed", "this app cannot listen for the sign-in redirect");
  const clientId = await loadClientId(platform);
  if (clientId === null) throw new CoreError("x_credentials_missing", "no client id");
  const settings = settingsOf(env);
  const clock: Clock = env.clock ?? systemClock;
  const client = new XClient({
    settings,
    fetcher: fetcherFor(platform, settings),
    credentials: { clientId },
    token: null,
    clock,
    onToken: tokenSaver(platform, accountKey),
  });
  const pending = await client.startSignIn();

  let deliver: (url: string) => void = () => {};
  const redirect = new Promise<string>((resolve) => {
    deliver = resolve;
  });
  const { port } = await oauth.start({ ports: [settings.callbackPort], onUrl: (url) => deliver(url) });
  const timeout = new AbortController();
  const stop = (): void => timeout.abort();
  options.signal?.addEventListener("abort", stop, { once: true });
  try {
    if (port !== settings.callbackPort) {
      throw new CoreError("x_sign_in_failed", "the callback port is taken, so X cannot send you back");
    }
    await platform.openExternal(pending.url);
    const url = await Promise.race([
      redirect,
      waitFor(env.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS, timeout.signal),
    ]);
    if (url === null) throw new CoreError("x_sign_in_failed", options.signal?.aborted === true ? "cancelled" : "timed out");
    await client.completeSignIn(url, pending);
  } finally {
    options.signal?.removeEventListener("abort", stop);
    timeout.abort();
    await oauth.cancel(port).catch(() => {});
  }

  const me = await client.me();
  const user = me.user;
  if (user === null) {
    await clearSession(platform, accountKey);
    throw new CoreError(me.outcome === "unauthorized" ? "x_sign_in_failed" : (me.error ?? "x_sign_in_failed"), "could not check who signed in");
  }
  if (options.archiveAccountId === null || user.id !== options.archiveAccountId) {
    await discard(platform, accountKey, client);
    throw new OwnerMismatch(user.username);
  }
  const current = client.currentToken();
  if (current === null) throw new CoreError("x_sign_in_failed", "no token");
  await saveSession(platform, accountKey, { token: current, userId: user.id, username: user.username });
  return { username: user.username, userId: user.id };
}

/** Resolves `null` after `ms` of real time, or at once when `signal` aborts. */
function waitFor(ms: number, signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve(null);
      },
      { once: true },
    );
  });
}

/** The signed-in account is not the archive's. Carries the handle so the screen can name it. */
export class OwnerMismatch extends CoreError {
  readonly signedInAs: string;
  constructor(signedInAs: string) {
    super("x_owner_mismatch", "the signed-in account does not own this archive");
    this.signedInAs = signedInAs;
  }
}

async function discard(platform: Platform, accountKey: string, client: XClient): Promise<void> {
  const token = client.currentToken();
  if (token !== null) {
    await client.revoke(token.accessToken, "access_token").catch(() => false);
    if (token.refreshToken !== null) await client.revoke(token.refreshToken, "refresh_token").catch(() => false);
  }
  await clearSession(platform, accountKey);
}

/** Signs out: revokes the token at X when possible (a failure does not matter) and removes it from the keychain. */
export async function disconnectX(platform: Platform, accountKey: string, env: DeleteEnv): Promise<void> {
  const [clientId, session] = await Promise.all([loadClientId(platform), loadSession(platform, accountKey)]);
  if (clientId !== null && session !== null) {
    const settings = settingsOf(env);
    const client = new XClient({
      settings,
      fetcher: fetcherFor(platform, settings),
      credentials: { clientId },
      token: session.token,
      clock: env.clock ?? systemClock,
      onToken: () => {},
    });
    await discard(platform, accountKey, client);
  } else {
    await clearSession(platform, accountKey);
  }
}
