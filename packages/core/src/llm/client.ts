// One LLM provider behind one interface. `BaseLlmClient` holds what every provider shares: the request
// loop (retry on 429, 529 and 5xx honoring `Retry-After`, shared back-off so parallel requests wait
// together, timeouts, cancellation), JSON extraction, validation and the one repair round.
//
// All network goes through the `Fetcher` the caller passes in (wrapped with `guardFetcher`); this file
// never calls `fetch`. The API key is held privately, sent only as a header, and never put in an error.

import { CoreError, type CoreErrorCode } from "../errors.ts";
import type { Fetcher, FetchResponse } from "../net.ts";
import { providerId } from "./settings.ts";
import type { LlmSettings } from "./settings.ts";
import { describeIssues, SchemaIssues } from "./schema.ts";
import type { JsonSchema, LlmCheck, LlmConnection } from "./types.ts";
import { cancelled, defaultSleep, throwIfAborted, type Sleep } from "./util.ts";

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface CompleteOptions {
  /** Names the schema for providers that need one (OpenAI's json_schema name, Anthropic's tool name). */
  name?: string;
  signal?: AbortSignal;
}

/** One LLM provider. */
export interface LlmClient {
  readonly connection: LlmConnection;
  /** `kind@host/model`, safe to log. */
  readonly name: string;
  /**
   * Asks for JSON matching `schema`; `validate` turns the parsed reply into a typed value or throws
   * `SchemaIssues`. An invalid reply is sent back once with the problems; a second failure is `llm_output_invalid`.
   */
  completeJson<T>(
    system: string,
    user: string,
    schema: JsonSchema,
    validate: (value: unknown) => T,
    options?: CompleteOptions,
  ): Promise<T>;
  /** True when the provider answers and serves the configured model. Throws a `CoreError` when unreachable. */
  checkModel(signal?: AbortSignal): Promise<boolean>;
  /** Model names the provider lists. */
  models(signal?: AbortSignal): Promise<string[]>;
  /** `ok` when the provider answers and has the model. */
  health(signal?: AbortSignal): Promise<"ok" | "unavailable">;
}

export interface ClientOptions {
  fetcher: Fetcher;
  /** API key; omitted for local servers. Never stored, logged or put in an error. */
  apiKey?: string | undefined;
  /** For tests: waits instead of really sleeping. */
  sleep?: Sleep;
  /** For tests: a clock in milliseconds. */
  now?: () => number;
}

/** Retried: 529 is Anthropic's "overloaded". */
/** The most an LLM host may send back in one reply. */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const RETRYABLE = new Set([429, 500, 502, 503, 504, 529]);
const RATE_LIMITED = new Set([429, 529]);

const REPAIR_PROMPT = (errors: string): string =>
  `Your reply did not match the required JSON schema. Problems:\n${errors}\n\n` +
  "Reply again with only the corrected JSON object, covering everything the first message asked for.";

export interface HttpResult {
  status: number;
  text: string;
}

export abstract class BaseLlmClient implements LlmClient {
  readonly connection: LlmConnection;
  readonly name: string;
  protected readonly settings: LlmSettings;
  private readonly fetcher: Fetcher;
  private readonly key: string | undefined;
  private readonly sleep: Sleep;
  private readonly now: () => number;
  private readonly baseUrl: string;
  /** After a 429 every request waits until this time, so parallel requests back off together. */
  private notBefore = 0;

  constructor(connection: LlmConnection, settings: LlmSettings, options: ClientOptions) {
    this.connection = connection;
    this.settings = settings;
    this.name = `${providerId(connection)}/${connection.model}`;
    this.fetcher = options.fetcher;
    this.key = options.apiKey === undefined || options.apiKey === "" ? undefined : options.apiKey;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => Date.now());
    this.baseUrl = connection.base_url.replace(/\/+$/, "");
  }

  abstract checkModel(signal?: AbortSignal): Promise<boolean>;
  abstract models(signal?: AbortSignal): Promise<string[]>;
  /** One request constrained to the JSON schema; returns the answer's JSON text. */
  protected abstract complete(
    system: string,
    messages: ChatMessage[],
    schema: JsonSchema,
    name: string,
    signal?: AbortSignal,
  ): Promise<string>;

  async completeJson<T>(
    system: string,
    user: string,
    schema: JsonSchema,
    validate: (value: unknown) => T,
    options: CompleteOptions = {},
  ): Promise<T> {
    const name = options.name ?? "Answer";
    const messages: ChatMessage[] = [{ role: "user", content: user }];
    let raw = await this.complete(system, messages, schema, name, options.signal);
    let errors: string;
    try {
      return validate(parseJsonObject(raw));
    } catch (error) {
      if (!(error instanceof SchemaIssues)) throw error;
      errors = describeIssues(error);
    }
    messages.push({ role: "assistant", content: raw }, { role: "user", content: REPAIR_PROMPT(errors) });
    raw = await this.complete(system, messages, schema, name, options.signal);
    try {
      return validate(parseJsonObject(raw));
    } catch (error) {
      if (!(error instanceof SchemaIssues)) throw error;
      throw new CoreError("llm_output_invalid", `${this.name}: the repaired reply still had schema errors`);
    }
  }

  async health(signal?: AbortSignal): Promise<"ok" | "unavailable"> {
    try {
      return (await this.checkModel(signal)) ? "ok" : "unavailable";
    } catch (error) {
      if (error instanceof CoreError && error.code !== "network_cancelled") return "unavailable";
      throw error;
    }
  }

  /** The API key, or `llm_key_missing`. For subclasses building headers. */
  protected requireKey(): string {
    if (this.key === undefined) throw new CoreError("llm_key_missing", `${this.name}: this provider needs an API key`);
    return this.key;
  }

  protected optionalKey(): string | undefined {
    return this.key;
  }

  protected headers(): Record<string, string> {
    return { "content-type": "application/json" };
  }

  /**
   * Sends with retries on 429, 529 and 5xx. Statuses in `passthrough` are returned to the caller instead of
   * raising. Connection failures and timeouts are not retried (a refused connection will not heal in seconds,
   * and a slow model will not get faster).
   */
  protected async request(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    signal?: AbortSignal,
    passthrough: ReadonlySet<number> = new Set(),
  ): Promise<HttpResult> {
    const attempts = this.settings.maxAttempts;
    for (let attempt = 0; attempt < attempts; attempt++) {
      throwIfAborted(signal);
      await this.waitTurn(signal);
      const response = await this.send(method, path, body, signal);
      const status = response.status;
      if (status < 400 || passthrough.has(status)) return { status, text: await this.readCapped(response) };
      if (RETRYABLE.has(status)) {
        const waited = retryAfterSeconds(response.headers["retry-after"], this.now());
        const delay = waited ?? this.backoff(attempt);
        if (attempt + 1 === attempts || delay > this.settings.maxWaitS) {
          throw new CoreError(
            RATE_LIMITED.has(status) ? "llm_rate_limited" : "llm_request_failed",
            `${this.name}: HTTP ${status} (attempt ${attempt + 1} of ${attempts})`,
          );
        }
        this.defer(delay);
        continue;
      }
      throw new CoreError(statusCode(status), `${this.name}: HTTP ${status}`);
    }
    throw new CoreError("llm_request_failed", `${this.name}: no attempts left`);
  }

  /** The reply's text, but never more than `MAX_RESPONSE_BYTES`: a host that streams without end cannot fill memory. */
  private async readCapped(response: FetchResponse): Promise<string> {
    const tooLarge = (): CoreError => new CoreError("llm_response_too_large", `${this.name}: the reply is larger than ${MAX_RESPONSE_BYTES} bytes`);
    const declared = Number(response.headers["content-length"]);
    if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw tooLarge();
    }
    if (response.body === undefined || response.body === null) {
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) throw tooLarge(); // UTF-16 units: never smaller than the byte count / 3, still bounded
      return text;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      all.set(c, at);
      at += c.byteLength;
    }
    return new TextDecoder().decode(all);
  }

  private async send(method: "GET" | "POST", path: string, body: unknown, signal?: AbortSignal) {
    const headers = this.headers();
    try {
      return await this.fetcher({
        url: `${this.baseUrl}${path}`,
        method,
        headers,
        ...(body === null || body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal === undefined ? {} : { signal }),
        timeoutMs: this.settings.timeoutS * 1000,
      });
    } catch (error) {
      if (signal?.aborted === true) throw cancelled();
      if (error instanceof CoreError) {
        // Transport failures from the guard become LLM codes; its policy errors (host not allowed, redirect,
        // cancelled) pass through unchanged.
        if (error.code === "network_failed") throw new CoreError("llm_unavailable", `${this.name}: unreachable`);
        if (error.code === "network_timeout") throw new CoreError("llm_timeout", `${this.name}: timed out`);
        throw error;
      }
      throw new CoreError("llm_unavailable", `${this.name}: unreachable`);
    }
  }

  private backoff(attempt: number): number {
    return Math.min(this.settings.backoffMaxS, this.settings.backoffBaseS * 2 ** attempt);
  }

  /** No request from this client before `delaySeconds` from now. */
  private defer(delaySeconds: number): void {
    this.notBefore = Math.max(this.notBefore, this.now() + delaySeconds * 1000);
  }

  private async waitTurn(signal?: AbortSignal): Promise<void> {
    const wait = this.notBefore - this.now();
    if (wait > 0) await this.sleep(wait, signal);
  }

  /** The response as JSON, or `llm_request_failed` when it is not the shape the caller expects. */
  protected parseBody(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      throw new CoreError("llm_request_failed", `${this.name}: the response was not JSON`);
    }
  }

  protected unexpected(path: string): CoreError {
    return new CoreError("llm_request_failed", `${this.name}: unexpected ${path} response`);
  }
}

/** Connection test: when the model is missing, also lists what the provider has. */
export async function checkConnection(client: LlmClient, signal?: AbortSignal): Promise<LlmCheck> {
  try {
    if (await client.checkModel(signal)) return { status: "ok", error: null, models: [] };
  } catch (error) {
    if (error instanceof CoreError && error.code !== "network_cancelled") {
      return { status: "unavailable", error: error.code, models: [] };
    }
    throw error;
  }
  let models: string[] = [];
  try {
    models = await client.models(signal);
  } catch (error) {
    if (!(error instanceof CoreError) || error.code === "network_cancelled") throw error;
  }
  return { status: "unavailable", error: "llm_model_not_found", models };
}

/** The outermost `{...}` of a reply, dropping code fences or text a model put around it, parsed. */
export function parseJsonObject(raw: string): unknown {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  const text = start >= 0 && start < end ? raw.slice(start, end + 1) : raw;
  try {
    return JSON.parse(text);
  } catch {
    throw new SchemaIssues(["(top level): the reply is not valid JSON"]);
  }
}

/** Seconds from a `Retry-After` header in seconds or HTTP-date form; null when absent or unreadable. */
export function retryAfterSeconds(value: string | undefined, nowMs: number): number | null {
  if (value === undefined || value === "") return null;
  if (/^\s*\d+(\.\d+)?\s*$/.test(value)) return Math.max(0, Number(value));
  const when = Date.parse(value);
  return Number.isNaN(when) ? null : Math.max(0, (when - nowMs) / 1000);
}

function statusCode(status: number): CoreErrorCode {
  if (status === 401 || status === 403) return "llm_auth_failed";
  if (status === 404) return "llm_model_not_found";
  return "llm_request_failed";
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
