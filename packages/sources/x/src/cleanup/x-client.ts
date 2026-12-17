// X API v2 with the user's own developer app: token exchange and refresh, revoke, me, delete, lookup, unrepost.
// One request per call and no retries here: the runner paces every request and decides what to retry.
// Tokens and codes never go into logs or error messages.

import {
  CoreError,
  guardFetcher,
  NO_RATE,
  originOf,
  type Clock,
  type CoreErrorCode,
  type Fetcher,
  type FetchResponse,
  type HttpMethod,
  type RateLimitInfo,
  type StepOutcome,
} from "@erase/core";
import { X_ORIGINS } from "../origins.ts";
import { isXHandle, isXId } from "../ids.ts";
import { beginSignIn, parseRedirect, type PendingSignIn, type XCredentials, type XToken } from "./auth.ts";
import { redirectUri, type XApiSettings } from "./settings.ts";
import type { XCallResult } from "./types.ts";

export interface XClientOptions {
  settings: XApiSettings;
  /** The raw transport (Tauri's HTTP plugin, a fake in tests); the client guards it itself. */
  fetcher: Fetcher;
  credentials: XCredentials | null;
  token: XToken | null;
  clock: Clock;
  /** Saves a new token (keychain) BEFORE it is used: X's refresh tokens are single use. */
  onToken: (token: XToken) => void | Promise<void>;
}

type Json = Record<string, unknown>;

/** The X API client. */
export class XClient {
  private readonly settings: XApiSettings;
  private readonly fetcher: Fetcher;
  private readonly credentials: XCredentials | null;
  private readonly clock: Clock;
  private readonly onToken: (token: XToken) => void | Promise<void>;
  private token: XToken | null;
  private refreshing: Promise<XToken> | null = null;

  constructor(options: XClientOptions) {
    this.settings = options.settings;
    this.credentials = options.credentials;
    this.token = options.token;
    this.clock = options.clock;
    this.onToken = options.onToken;
    this.fetcher = guardFetcher(options.fetcher, new Set([...X_ORIGINS, originOf(options.settings.apiBase)]));
  }

  /** The callback URL to register in the X app. */
  get redirectUri(): string {
    return redirectUri(this.settings);
  }

  /** The token in use (the newest after a refresh). */
  currentToken(): XToken | null {
    return this.token;
  }

  /** `ok` when credentials and a usable token are present. Sends nothing: every X request is billed. */
  health(): "ok" | "unavailable" {
    if (this.credentials === null || this.token === null) return "unavailable";
    if (this.token.refreshToken === null && this.expiring(this.token)) return "unavailable";
    return "ok";
  }

  /** Starts a sign-in: the consent URL to open in the user's browser, and the attempt to keep in memory. */
  startSignIn(): Promise<PendingSignIn> {
    return beginSignIn(this.settings, this.credentials);
  }

  /** Finishes a sign-in with the redirect URL the loopback listener got: checks `state`, exchanges the code at once. */
  async completeSignIn(redirectUrl: string, pending: PendingSignIn): Promise<XToken> {
    const code = parseRedirect(this.settings, redirectUrl, pending.state);
    return this.exchangeCode(code, pending.verifier);
  }

  /** Trades an authorization code for a token (code valid 30 seconds). */
  exchangeCode(code: string, verifier: string): Promise<XToken> {
    return this.tokenRequest(
      { grant_type: "authorization_code", code, redirect_uri: this.redirectUri, code_verifier: verifier },
      "x_sign_in_failed",
    );
  }

  /** Trades the refresh token for a new token. Overlapping calls make one request. */
  refresh(): Promise<XToken> {
    return this.refreshFrom(this.token);
  }

  /** Revokes a token at X. A failure returns `false`: signing out goes on locally. */
  async revoke(token: string, hint: "access_token" | "refresh_token"): Promise<boolean> {
    if (this.credentials === null) return false;
    try {
      const response = await this.postForm(this.settings.revokePath, { token, token_type_hint: hint });
      return response.status === 200;
    } catch (error) {
      if (isCancel(error)) throw error;
      return false;
    }
  }

  /** `GET /2/users/me`: the signed-in user. */
  async me(): Promise<XCallResult> {
    const { json, result } = await this.call("GET", "/2/users/me");
    if (result.outcome !== "ok") return result;
    const data = asRecord(json?.["data"]);
    if (data !== null && isXId(data["id"]) && isXHandle(data["username"])) {
      return { ...result, user: { id: data["id"], username: data["username"] } };
    }
    return rejected(result);
  }

  /** `DELETE /2/tweets/:id` for a post or reply the user owns. */
  async deletePost(postId: string): Promise<XCallResult> {
    requireIds(postId);
    const { json, result } = await this.call("DELETE", `/2/tweets/${postId}`);
    if (result.outcome !== "ok") return result;
    return flag(json, "deleted") === true ? result : notDeleted(result);
  }

  /** `GET /2/tweets?ids=`: the post each repost points to. Billed per post returned. */
  async lookupReposts(repostIds: readonly string[]): Promise<XCallResult> {
    requireIds(...repostIds);
    const query = { ids: repostIds.join(","), "tweet.fields": "referenced_tweets" };
    const { json, result } = await this.call("GET", "/2/tweets", query);
    if (result.outcome !== "ok") return result;
    const found = json === null ? null : parseLookup(json);
    if (found === null) return rejected(result);
    return { ...result, sourceIds: found.sources, foundIds: found.ids, billedItems: found.ids.length };
  }

  /** `DELETE /2/users/:id/retweets/:source_tweet_id`. */
  async unrepost(userId: string, sourceId: string): Promise<XCallResult> {
    requireIds(userId, sourceId);
    const { json, result } = await this.call("DELETE", `/2/users/${userId}/retweets/${sourceId}`);
    if (result.outcome !== "ok") return result;
    return flag(json, "retweeted") === false ? result : notDeleted(result);
  }

  private async call(
    method: HttpMethod,
    path: string,
    query?: Record<string, string>,
  ): Promise<{ json: Json | null; result: XCallResult }> {
    // `json` is null when the request did not succeed or its body is not a JSON object.
    // `json` is null when the request did not succeed or its body is not a JSON object.
    const accessToken = await this.accessToken();
    const search = query === undefined ? "" : `?${new URLSearchParams(query).toString()}`;
    let response: FetchResponse;
    try {
      response = await this.fetcher({
        url: `${this.settings.apiBase}${path}${search}`,
        method,
        headers: { authorization: `Bearer ${accessToken}` },
        timeoutMs: this.settings.requestTimeoutS * 1000,
      });
    } catch (error) {
      return { json: null, result: transportFailure(error) };
    }
    const result = classify(response);
    if (result.outcome !== "ok") return { json: null, result };
    return { json: await readJson(response), result };
  }

  private async accessToken(): Promise<string> {
    let token = this.token;
    if (token === null) throw new CoreError("x_sign_in_required", "sign in to X first");
    if (this.expiring(token)) token = await this.refreshFrom(token);
    return token.accessToken;
  }

  private expiring(token: XToken): boolean {
    if (token.expiresAt === null) return false;
    return this.clock.now() / 1000 >= token.expiresAt - this.settings.tokenRefreshMarginS;
  }

  /** Refreshes unless another caller already replaced `seen`, the token this caller found stale. */
  private refreshFrom(seen: XToken | null): Promise<XToken> {
    if (this.refreshing !== null) return this.refreshing;
    const current = this.token;
    if (current !== null && current !== seen) return Promise.resolve(current);
    if (current === null || current.refreshToken === null) {
      return Promise.reject(new CoreError("x_sign_in_required", "your X sign-in expired: sign in again"));
    }
    const refreshToken = current.refreshToken;
    const attempt = this.tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken }, "x_sign_in_required");
    const guarded = attempt.finally(() => {
      this.refreshing = null;
    });
    this.refreshing = guarded;
    return guarded;
  }

  /** A form POST to an OAuth endpoint: client id in the form and, for a web app, the secret as Basic auth. */
  private postForm(path: string, form: Record<string, string>): Promise<FetchResponse> {
    const credentials = this.credentials;
    if (credentials === null) throw new CoreError("x_credentials_missing", "enter your X developer app's client id first");
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (credentials.clientSecret !== undefined && credentials.clientSecret !== null && credentials.clientSecret !== "") {
      const pair = utf8ToBase64(`${credentials.clientId}:${credentials.clientSecret}`);
      headers["authorization"] = `Basic ${pair}`;
    }
    return this.fetcher({
      url: `${this.settings.apiBase}${path}`,
      method: "POST",
      headers,
      body: new URLSearchParams({ ...form, client_id: credentials.clientId }).toString(),
      timeoutMs: this.settings.requestTimeoutS * 1000,
    });
  }

  private async tokenRequest(form: Record<string, string>, failure: CoreErrorCode): Promise<XToken> {
    if (this.credentials === null) throw new CoreError("x_credentials_missing", "enter your X developer app's client id first");
    let response: FetchResponse;
    try {
      response = await this.postForm(this.settings.tokenPath, form);
    } catch (error) {
      if (isCancel(error)) throw error;
      throw new CoreError(failure, "the token request failed");
    }
    if (response.status !== 200) throw new CoreError(failure, `the token request answered ${response.status}`);
    const body = await readJson(response);
    const access = body?.["access_token"];
    if (typeof access !== "string" || access === "") throw new CoreError(failure, "the token answer is unreadable");
    const refresh = body?.["refresh_token"];
    const lifetime = body?.["expires_in"];
    const token: XToken = {
      accessToken: access,
      refreshToken: typeof refresh === "string" && refresh !== "" ? refresh : (this.token?.refreshToken ?? null),
      expiresAt: typeof lifetime === "number" && lifetime > 0 ? this.clock.now() / 1000 + lifetime : null,
    };
    // Saved before it is used: X's refresh tokens are single use, so an unsaved one would be lost on a crash.
    await this.onToken(token);
    this.token = token;
    return token;
  }
}

function utf8ToBase64(text: string): string {
  let binary = "";
  for (const b of new TextEncoder().encode(text)) binary += String.fromCharCode(b);
  return btoa(binary);
}

function isCancel(error: unknown): boolean {
  return error instanceof CoreError && (error.code === "network_cancelled" || error.code === "network_host_not_allowed");
}

function transportFailure(error: unknown): XCallResult {
  if (error instanceof CoreError) {
    if (error.code === "network_failed" || error.code === "network_timeout") return empty("transient_error", null, null);
    if (error.code === "network_redirect") return empty("failed", null, "x_request_rejected");
  }
  throw error;
}

function empty(outcome: StepOutcome, httpStatus: number | null, error: CoreErrorCode | null, rate = NO_RATE): XCallResult {
  return { outcome, httpStatus, error, rate, billedItems: 0, user: null, sourceIds: new Map(), foundIds: [] };
}

const STATUS_OUTCOMES: Record<number, [StepOutcome, CoreErrorCode | null]> = {
  401: ["unauthorized", null],
  402: ["blocked", "x_payment_required"],
  403: ["failed", "x_forbidden"],
  404: ["gone", null],
  429: ["rate_limited", null],
};

function classify(response: FetchResponse): XCallResult {
  const status = response.status;
  const rate = rateLimit(response.headers);
  if (status >= 200 && status < 300) return empty("ok", status, null, rate);
  const known = STATUS_OUTCOMES[status];
  if (known !== undefined) return empty(known[0], status, known[1], rate);
  if (status >= 500) return empty("transient_error", status, null, rate);
  return empty("failed", status, "x_request_rejected", rate);
}

function rateLimit(headers: Record<string, string>): RateLimitInfo {
  const remaining = number(headers["x-rate-limit-remaining"]);
  return {
    remaining: remaining === null ? null : Math.trunc(remaining),
    reset_at: number(headers["x-rate-limit-reset"]),
    retry_after_s: number(headers["retry-after"]),
  };
}

function number(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

async function readJson(response: FetchResponse): Promise<Json | null> {
  try {
    return asRecord(JSON.parse(await response.text()));
  } catch {
    return null;
  }
}

function flag(json: Json | null, key: string): unknown {
  return asRecord(json?.["data"])?.[key];
}

function rejected(result: XCallResult): XCallResult {
  return { ...result, outcome: "failed", error: "x_request_rejected" };
}

function notDeleted(result: XCallResult): XCallResult {
  return { ...result, outcome: "failed", error: "x_not_deleted" };
}

function requireIds(...ids: string[]): void {
  if (!ids.every((id) => isXId(id))) throw new CoreError("x_id_invalid", "an id is not a valid X id");
}

/** Repost id to source id, or `null` when the body holds any invalid id (the whole answer is refused). */
function parseLookup(json: Json): { sources: Map<string, string>; ids: string[] } | null {
  const data = json["data"] ?? [];
  if (!Array.isArray(data)) return null;
  const sources = new Map<string, string>();
  const ids: string[] = [];
  for (const raw of data) {
    const post = asRecord(raw);
    if (post === null || !isXId(post["id"])) return null;
    ids.push(post["id"]);
    const refs = post["referenced_tweets"] ?? [];
    if (!Array.isArray(refs)) return null;
    for (const rawRef of refs) {
      const ref = asRecord(rawRef);
      if (ref === null || typeof ref["type"] !== "string" || !isXId(ref["id"])) return null;
      if (ref["type"] === "retweeted") sources.set(post["id"], ref["id"]);
    }
  }
  return { sources, ids };
}
