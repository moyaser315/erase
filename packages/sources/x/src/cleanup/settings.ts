// X API settings. Limits can only be lowered: a value above X's published limit is clamped to it,
// never honoured. Prices are the user-visible estimate inputs and carry their verification date.

import { CoreError } from "@erase/core";
import { isLoopback } from "./urls.ts";

/** X's published limit for the delete and unrepost endpoints: 50 requests per 15 minutes per user. */
export const X_PUBLISHED_REQUESTS_PER_WINDOW = 50;
export const X_PUBLISHED_WINDOW_S = 900;
/** `GET /2/tweets?ids=` takes up to 100 ids. */
export const X_LOOKUP_MAX_IDS = 100;
export const X_MAX_CONSECUTIVE_ERRORS = 5;

export interface XApiSettings {
  apiBase: string;
  authorizeUrl: string;
  tokenPath: string;
  revokePath: string;
  callbackHost: string;
  callbackPort: number;
  callbackPath: string;
  scopes: readonly string[];
  requestTimeoutS: number;
  /** Refresh the access token this long before it expires. */
  tokenRefreshMarginS: number;
  deleteUsd: number;
  unrepostUsd: number;
  lookupUsdPerPost: number;
  meUsd: number;
  pricesVerified: string;
  pricingUrl: string;
  /** At most 50. */
  requestsPerWindow: number;
  /** At least 900. */
  windowS: number;
  /** At most 100. */
  lookupBatchSize: number;
  /** Extra seconds waited after a rate limit reset time (at least 1). */
  resetMarginS: number;
  /** At most 5. */
  maxConsecutiveErrors: number;
  /** First wait after a 5xx or network error; doubles. */
  backoffBaseS: number;
  backoffMaxS: number;
  /** Random extra share of a backoff wait, 0 to 1. Only ever lengthens a wait. */
  backoffJitter: number;
}

export const DEFAULT_X_API_SETTINGS: XApiSettings = {
  apiBase: "https://api.x.com",
  authorizeUrl: "https://x.com/i/oauth2/authorize",
  tokenPath: "/2/oauth2/token",
  revokePath: "/2/oauth2/revoke",
  callbackHost: "127.0.0.1",
  callbackPort: 53682,
  callbackPath: "/callback",
  scopes: ["tweet.read", "tweet.write", "users.read", "offline.access"],
  requestTimeoutS: 30,
  tokenRefreshMarginS: 60,
  deleteUsd: 0.01,
  unrepostUsd: 0.01,
  lookupUsdPerPost: 0.005,
  meUsd: 0.01,
  pricesVerified: "2026-12-13",
  pricingUrl: "https://docs.x.com/x-api/getting-started/pricing",
  requestsPerWindow: X_PUBLISHED_REQUESTS_PER_WINDOW,
  windowS: X_PUBLISHED_WINDOW_S,
  lookupBatchSize: X_LOOKUP_MAX_IDS,
  resetMarginS: 5,
  maxConsecutiveErrors: X_MAX_CONSECUTIVE_ERRORS,
  backoffBaseS: 2,
  backoffMaxS: 300,
  backoffJitter: 0.2,
};

/** The settings and the names of the fields that were out of range and clamped. */
export interface ResolvedSettings {
  settings: XApiSettings;
  clamped: string[];
}

type NumberKey = {
  [K in keyof XApiSettings]: XApiSettings[K] extends number ? K : never;
}[keyof XApiSettings];

interface Bounds {
  min?: number;
  max?: number;
  integer?: boolean;
}

// The bounds that make "settings can only lower the limits" true.
const BOUNDS: Record<NumberKey, Bounds> = {
  callbackPort: { min: 1, max: 65535, integer: true },
  requestTimeoutS: { min: 1 },
  tokenRefreshMarginS: { min: 0 },
  deleteUsd: { min: 0 },
  unrepostUsd: { min: 0 },
  lookupUsdPerPost: { min: 0 },
  meUsd: { min: 0 },
  requestsPerWindow: { min: 1, max: X_PUBLISHED_REQUESTS_PER_WINDOW, integer: true },
  windowS: { min: X_PUBLISHED_WINDOW_S },
  lookupBatchSize: { min: 1, max: X_LOOKUP_MAX_IDS, integer: true },
  resetMarginS: { min: 1 },
  maxConsecutiveErrors: { min: 1, max: X_MAX_CONSECUTIVE_ERRORS, integer: true },
  backoffBaseS: { min: 1 },
  backoffMaxS: { min: 1 },
  backoffJitter: { min: 0, max: 1 },
};

function clampNumber(key: NumberKey, value: unknown, fallback: number): { value: number; clamped: boolean } {
  const bounds = BOUNDS[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return { value: fallback, clamped: true };
  let out = bounds.integer === true ? Math.floor(value) : value;
  if (bounds.min !== undefined) out = Math.max(bounds.min, out);
  if (bounds.max !== undefined) out = Math.min(bounds.max, out);
  return { value: out, clamped: out !== value };
}

function checkEndpoint(url: string, testLoopback: boolean): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new CoreError("delete_settings_invalid", "an X endpoint is not a valid URL");
  }
  const xHost = parsed.hostname === "x.com" || parsed.hostname === "api.x.com";
  const ok =
    parsed.username === "" &&
    parsed.password === "" &&
    ((parsed.protocol === "https:" && xHost) || (testLoopback && parsed.protocol === "http:" && isLoopback(parsed.hostname)));
  if (!ok) throw new CoreError("delete_settings_invalid", "X endpoints must be https on api.x.com or x.com");
}

function checkPath(path: string): void {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("://")) {
    throw new CoreError("delete_settings_invalid", "endpoint paths must start with a single /");
  }
}

/** Settings this module resolved itself: they passed every check, so resolving them again changes nothing. */
const RESOLVED = new WeakSet<object>();

export interface ResolveOptions {
  /**
   * Tests only: also accept `http` on a loopback host for `apiBase` and `authorizeUrl` (the fake X server). The app never
   * passes it and no setting can switch it on: production endpoints are https on x.com / api.x.com.
   */
  testLoopback?: boolean;
}

/**
 * Merges `overrides` into the defaults. Numbers outside what X allows are clamped (limits can only be
 * lowered, never raised), and `clamped` names them so the app can tell the user. A bad URL or path throws
 * `delete_settings_invalid`: endpoints are https on x.com / api.x.com (http on a loopback host only with `testLoopback`).
 */
export function resolveXApiSettingsReport(overrides: Partial<XApiSettings> = {}, options: ResolveOptions = {}): ResolvedSettings {
  if (RESOLVED.has(overrides)) return { settings: overrides as XApiSettings, clamped: [] };
  const merged: XApiSettings = { ...DEFAULT_X_API_SETTINGS, ...stripUndefined(overrides) };
  const clamped: string[] = [];
  for (const key of Object.keys(BOUNDS) as NumberKey[]) {
    const result = clampNumber(key, merged[key], DEFAULT_X_API_SETTINGS[key]);
    merged[key] = result.value;
    if (result.clamped) clamped.push(key);
  }
  if (merged.backoffMaxS < merged.backoffBaseS) {
    merged.backoffMaxS = merged.backoffBaseS;
    clamped.push("backoffMaxS");
  }
  checkEndpoint(merged.apiBase, options.testLoopback === true);
  checkEndpoint(merged.authorizeUrl, options.testLoopback === true);
  for (const path of [merged.tokenPath, merged.revokePath, merged.callbackPath]) checkPath(path);
  if (!isLoopback(merged.callbackHost)) {
    throw new CoreError("delete_settings_invalid", "callbackHost must be a loopback address");
  }
  RESOLVED.add(merged);
  return { settings: merged, clamped };
}

/** Like `resolveXApiSettingsReport`, settings only. */
export function resolveXApiSettings(overrides: Partial<XApiSettings> = {}, options: ResolveOptions = {}): XApiSettings {
  return resolveXApiSettingsReport(overrides, options).settings;
}

/** The callback URL to register in the X app. */
export function redirectUri(settings: XApiSettings): string {
  return `http://${settings.callbackHost}:${settings.callbackPort}${settings.callbackPath}`;
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(value) as Array<keyof T>) {
    if (value[key] !== undefined) out[key] = value[key];
  }
  return out;
}
