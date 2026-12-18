import type { XToken } from "@erase/source-x";
import type { Platform } from "../../../platform/types.ts";

// Everything sensitive lives in the OS keychain through `platform.secrets`. Nothing here is ever written to a file,
// a log, the project or an error message.
const CLIENT_ID = "x-api:client-id";
const sessionName = (accountKey: string): string => `x-api:session:${accountKey}`;

/** The saved sign-in of one X account: the token X gave, and who it belongs to (from the ownership check). */
export interface StoredSession {
  token: XToken;
  userId: string | null;
  username: string | null;
}

export async function loadClientId(platform: Platform): Promise<string | null> {
  const value = await platform.secrets.get(CLIENT_ID);
  return value === null || value === "" ? null : value;
}

export function saveClientId(platform: Platform, clientId: string): Promise<void> {
  return platform.secrets.set(CLIENT_ID, clientId);
}

function isToken(value: unknown): value is XToken {
  if (typeof value !== "object" || value === null) return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t["accessToken"] === "string" &&
    (t["refreshToken"] === null || typeof t["refreshToken"] === "string") &&
    (t["expiresAt"] === null || typeof t["expiresAt"] === "number")
  );
}

export async function loadSession(platform: Platform, accountKey: string): Promise<StoredSession | null> {
  const raw = await platform.secrets.get(sessionName(accountKey));
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!isToken(parsed["token"])) return null;
    const userId = parsed["userId"];
    const username = parsed["username"];
    return {
      token: parsed["token"],
      userId: typeof userId === "string" ? userId : null,
      username: typeof username === "string" ? username : null,
    };
  } catch {
    return null;
  }
}

export function saveSession(platform: Platform, accountKey: string, session: StoredSession): Promise<void> {
  return platform.secrets.set(sessionName(accountKey), JSON.stringify(session));
}

export function clearSession(platform: Platform, accountKey: string): Promise<void> {
  return platform.secrets.delete(sessionName(accountKey));
}

/** Keeps the saved user while a refreshed token replaces the old one. Saved before the token is used. */
export function tokenSaver(platform: Platform, accountKey: string): (token: XToken) => Promise<void> {
  return async (token) => {
    const current = await loadSession(platform, accountKey);
    await saveSession(platform, accountKey, { token, userId: current?.userId ?? null, username: current?.username ?? null });
  };
}

/** A Client ID is a long run of letters, digits, `-` and `_`. Anything else is refused before it is saved. */
export function looksLikeClientId(value: string): boolean {
  return /^[A-Za-z0-9_-]{16,128}$/.test(value.trim());
}
