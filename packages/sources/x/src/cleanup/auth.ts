// OAuth 2.0 authorization code with PKCE (S256) for a public client: the pieces that need no network.
// Web Crypto only (`crypto.subtle`, `crypto.getRandomValues`), so it runs in a worker.

import { CoreError, utf8Encode } from "@erase/core";
import { redirectUri, type XApiSettings } from "./settings.ts";

/** One sign-in attempt. Keep it in memory until the redirect arrives; never persist `verifier`. */
export interface PendingSignIn {
  url: string;
  state: string;
  verifier: string;
}

/** The user's X developer app. A native app has only a client id; a web app also has a secret. */
export interface XCredentials {
  clientId: string;
  clientSecret?: string | null;
}

/** An OAuth 2.0 user token. The app keeps it in the keychain only; never log it. */
export interface XToken {
  accessToken: string;
  refreshToken: string | null;
  /** Seconds since the epoch, or `null` when X gave no lifetime. */
  expiresAt: number | null;
}

/** Bytes as base64url without padding. */
export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(byteCount: number): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(byteCount)));
}

/** The S256 code challenge of a verifier. */
export async function codeChallenge(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

/** X's consent page for this app, with PKCE (S256). */
export function buildAuthorizeUrl(
  settings: XApiSettings,
  credentials: XCredentials | null,
  state: string,
  challenge: string,
): string {
  if (credentials === null || credentials.clientId === "") {
    throw new CoreError("x_credentials_missing", "enter your X developer app's client id first");
  }
  const query = new URLSearchParams({
    response_type: "code",
    client_id: credentials.clientId,
    redirect_uri: redirectUri(settings),
    scope: settings.scopes.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  // X's consent page wants %20, not +, between scopes.
  return `${settings.authorizeUrl}?${query.toString().replace(/\+/g, "%20")}`;
}

/** A fresh verifier (86 characters), state and the consent URL. Nothing is sent. */
export async function beginSignIn(settings: XApiSettings, credentials: XCredentials | null): Promise<PendingSignIn> {
  const verifier = randomToken(64);
  const state = randomToken(24);
  const url = buildAuthorizeUrl(settings, credentials, state, await codeChallenge(verifier));
  return { url, state, verifier };
}

function sameBytes(a: string, b: string): boolean {
  const x = utf8Encode(a);
  const y = utf8Encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * Checks the redirect the loopback listener received and returns its code. The URL must be this app's
 * callback and carry this attempt's `state` (else `x_sign_in_state_mismatch`); an `error` parameter or a
 * missing code is `x_sign_in_failed`. Nothing from the URL goes into an error message.
 */
export function parseRedirect(settings: XApiSettings, redirectUrl: string, expectedState: string): string {
  let parsed: URL;
  const expected = new URL(redirectUri(settings));
  try {
    parsed = new URL(redirectUrl);
  } catch {
    throw new CoreError("x_sign_in_failed", "the sign-in redirect is not a URL");
  }
  if (parsed.origin !== expected.origin || parsed.pathname !== expected.pathname) {
    throw new CoreError("x_sign_in_failed", "the sign-in redirect is not this app's callback");
  }
  if (!sameBytes(parsed.searchParams.get("state") ?? "", expectedState)) {
    throw new CoreError("x_sign_in_state_mismatch", "the sign-in answer did not match this sign-in attempt");
  }
  const code = parsed.searchParams.get("code");
  if (code === null || code === "" || parsed.searchParams.has("error")) {
    throw new CoreError("x_sign_in_failed", "X returned no authorization code");
  }
  return code;
}
