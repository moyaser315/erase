// The one door to the network. The core never calls `fetch` itself: the app passes a `Fetcher`
// (Tauri's HTTP plugin on desktop, a local fake server in tests), and `guardFetcher` checks every
// request against an allowlist of origins before it leaves, and refuses redirects.

import { CoreError } from "./errors.ts";

export type HttpMethod = "GET" | "POST" | "DELETE";

export interface FetchRequest {
  url: string;
  method: HttpMethod;
  /** Header names in any case. */
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** Whole-request timeout; the guard turns it into an abort. */
  timeoutMs?: number;
}

export interface FetchResponse {
  status: number;
  /** Header names lowercased. */
  headers: Record<string, string>;
  text(): Promise<string>;
  /** Present when the transport can stream (Ollama NDJSON). */
  body?: ReadableStream<Uint8Array> | null;
}

/** Sends exactly one request. Must not follow redirects (Tauri: `maxRedirections: 0`). */
export type Fetcher = (request: FetchRequest) => Promise<FetchResponse>;

/** `scheme://host[:port]` as `URL.origin` gives it, e.g. `http://127.0.0.1:11434`, `https://api.x.com`. */
export type Origin = string;

/** Origins an LLM may use. A source lists its own platform origins. */
export const LOCAL_LLM_ORIGINS: readonly Origin[] = [
  "http://localhost:11434",
  "http://127.0.0.1:11434",
  "http://localhost:1234",
  "http://127.0.0.1:1234",
];
export const CLOUD_LLM_ORIGINS: readonly Origin[] = [
  "https://api.openai.com",
  "https://api.anthropic.com",
  "https://openrouter.ai",
  "https://api.groq.com",
  "https://api.deepseek.com",
  "https://api.z.ai",
];

/** The origin of a URL, or a `network_host_not_allowed` error for anything that isn't http(s). */
export function originOf(url: string): Origin {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new CoreError("network_host_not_allowed", "not a valid URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new CoreError("network_host_not_allowed", `scheme ${parsed.protocol} is not allowed`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new CoreError("network_host_not_allowed", "credentials in URLs are not allowed");
  }
  return parsed.origin;
}

function isCancel(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (!(error instanceof Error)) return false;
  // Tauri's HTTP plugin rejects with a plain Error("Request cancelled"), not an AbortError.
  return error.name === "AbortError" || error.name === "TimeoutError" || error.message === "Request cancelled";
}

/**
 * Wraps a fetcher so it only reaches `allowed` origins, never follows a redirect (3xx is an error),
 * honours `timeoutMs`, and reports cancellation and transport failures as `CoreError`s.
 * Error messages carry the origin only, never the path, query or body.
 */
export function guardFetcher(inner: Fetcher, allowed: Iterable<Origin>): Fetcher {
  const allow = new Set(allowed);
  return async (request) => {
    const origin = originOf(request.url);
    if (!allow.has(origin)) {
      throw new CoreError("network_host_not_allowed", `${origin} is not in the allowed hosts`);
    }
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    if (request.signal?.aborted) controller.abort();
    request.signal?.addEventListener("abort", onAbort, { once: true });
    const timer =
      request.timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(), request.timeoutMs);
    try {
      const response = await inner({ ...request, signal: controller.signal });
      if (response.status >= 300 && response.status < 400) {
        throw new CoreError("network_redirect", `${origin} answered with a redirect (${response.status})`);
      }
      return response;
    } catch (error) {
      if (error instanceof CoreError) throw error;
      if (isCancel(error, controller.signal)) {
        const timedOut = request.signal?.aborted !== true && request.timeoutMs !== undefined;
        throw new CoreError(timedOut ? "network_timeout" : "network_cancelled", `request to ${origin} stopped`);
      }
      throw new CoreError("network_failed", `request to ${origin} failed`);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
    }
  };
}

/** Lowercases header names; for fetchers built on the standard `Headers` class. */
export function headerRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    out[name.toLowerCase()] = value;
  });
  return out;
}

/** A `Fetcher` over a standard `fetch` (the global one in tests, Tauri's plugin in the app). */
export function fetcherFrom(fetchFn: typeof fetch, extra: Record<string, unknown> = {}): Fetcher {
  return async (request) => {
    const init: RequestInit & Record<string, unknown> = {
      method: request.method,
      redirect: "manual",
      ...extra,
    };
    if (request.headers !== undefined) init.headers = request.headers;
    if (request.body !== undefined) init.body = request.body;
    if (request.signal !== undefined) init.signal = request.signal;
    const response = await fetchFn(request.url, init);
    return {
      status: response.status,
      headers: headerRecord(response.headers),
      text: () => response.text(),
      body: response.body,
    };
  };
}
