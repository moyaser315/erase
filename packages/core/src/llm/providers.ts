// The three wire protocols: Ollama's native API, OpenAI-compatible servers, and Anthropic's Messages API.

import { CoreError } from "../errors.ts";
import {
  BaseLlmClient,
  isRecord,
  type ChatMessage,
  type ClientOptions,
  type LlmClient,
} from "./client.ts";
import type { LlmSettings } from "./settings.ts";
import type { JsonSchema, LlmConnection } from "./types.ts";
import { pyJson } from "./util.ts";

export const ANTHROPIC_API_VERSION = "2023-06-01";

const SCHEMA_IN_PROMPT = (schema: JsonSchema): string =>
  `\n\nReply with only a JSON object that matches this JSON schema:\n${pyJson(schema)}`;

/** Names of the `data` array of a `/models` listing. */
function modelIds(body: unknown): string[] | null {
  if (!isRecord(body)) return null;
  const data = body["data"] ?? [];
  if (!Array.isArray(data)) return null;
  const ids: string[] = [];
  for (const entry of data) {
    if (!isRecord(entry) || typeof entry["id"] !== "string") return null;
    ids.push(entry["id"]);
  }
  return ids;
}

/** Ollama: `POST /api/chat` with a JSON-schema `format` and thinking off. */
export class OllamaClient extends BaseLlmClient {
  async checkModel(signal?: AbortSignal): Promise<boolean> {
    const wanted = this.connection.model;
    const names = new Set(await this.models(signal));
    return names.has(wanted) || names.has(`${wanted}:latest`);
  }

  async models(signal?: AbortSignal): Promise<string[]> {
    const { text } = await this.request("GET", "/api/tags", null, signal);
    const body = this.parseBody(text);
    const list = isRecord(body) ? (body["models"] ?? []) : null;
    if (!Array.isArray(list)) throw this.unexpected("/api/tags");
    const names: string[] = [];
    for (const m of list) {
      if (!isRecord(m) || typeof m["name"] !== "string") throw this.unexpected("/api/tags");
      names.push(m["name"]);
    }
    return names;
  }

  protected async complete(
    system: string,
    messages: ChatMessage[],
    schema: JsonSchema,
    _name: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const body = {
      model: this.connection.model,
      stream: false,
      // Thinking models such as qwen3 are many times slower with thinking on, for no gain here.
      think: false,
      format: schema,
      options: { temperature: this.settings.temperature, num_ctx: this.settings.numCtx },
      messages: [{ role: "system", content: system }, ...messages],
    };
    const { text } = await this.request("POST", "/api/chat", body, signal);
    const reply = this.parseBody(text);
    const message = isRecord(reply) ? reply["message"] : undefined;
    if (!isRecord(message)) throw this.unexpected("/api/chat");
    const content = message["content"] ?? "";
    if (typeof content !== "string") throw this.unexpected("/api/chat");
    return content;
  }
}

/**
 * OpenAI-compatible servers: `POST {base_url}/chat/completions` with a strict `json_schema` response format.
 * A server that rejects it gets `json_object` mode with the schema in the system prompt (remembered for
 * this client).
 */
export class OpenAiCompatibleClient extends BaseLlmClient {
  private jsonSchemaSupported = true;

  async checkModel(signal?: AbortSignal): Promise<boolean> {
    return (await this.models(signal)).includes(this.connection.model);
  }

  async models(signal?: AbortSignal): Promise<string[]> {
    const { text } = await this.request("GET", "/models", null, signal);
    const ids = modelIds(this.parseBody(text));
    if (ids === null) throw this.unexpected("/models");
    return ids;
  }

  protected override headers(): Record<string, string> {
    const key = this.optionalKey();
    return key === undefined ? super.headers() : { ...super.headers(), authorization: `Bearer ${key}` };
  }

  protected async complete(
    system: string,
    messages: ChatMessage[],
    schema: JsonSchema,
    name: string,
    signal?: AbortSignal,
  ): Promise<string> {
    if (this.jsonSchemaSupported) {
      const format = { type: "json_schema", json_schema: { name, schema, strict: true } };
      const response = await this.request(
        "POST",
        "/chat/completions",
        this.body(system, messages, format),
        signal,
        new Set([400]),
      );
      if (response.status !== 400) return this.content(response.text);
      if (!rejectsJsonSchema(response.text)) {
        throw new CoreError("llm_request_failed", `${this.name}: HTTP 400`);
      }
      this.jsonSchemaSupported = false;
    }
    const prompt = system + SCHEMA_IN_PROMPT(schema);
    const response = await this.request(
      "POST",
      "/chat/completions",
      this.body(prompt, messages, { type: "json_object" }),
      signal,
    );
    return this.content(response.text);
  }

  private body(system: string, messages: ChatMessage[], responseFormat: unknown): unknown {
    return {
      model: this.connection.model,
      temperature: this.settings.temperature,
      response_format: responseFormat,
      messages: [{ role: "system", content: system }, ...messages],
    };
  }

  private content(text: string): string {
    const body = this.parseBody(text);
    const choices = isRecord(body) ? body["choices"] : undefined;
    const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
    const message = isRecord(first) ? first["message"] : undefined;
    if (!isRecord(message)) throw this.unexpected("/chat/completions");
    const content = message["content"] ?? "";
    if (typeof content !== "string") throw this.unexpected("/chat/completions");
    return content;
  }
}

/** True when a 400 is about the response format rather than something else in the request. */
export function rejectsJsonSchema(errorBody: string): boolean {
  const text = errorBody.toLowerCase();
  return text.includes("response_format") || text.includes("json_schema");
}

/** Anthropic Messages API. JSON comes back as the input of one forced tool; the system prompt is cached. */
export class AnthropicClient extends BaseLlmClient {
  constructor(connection: LlmConnection, settings: LlmSettings, options: ClientOptions) {
    super(connection, settings, options);
    this.requireKey();
  }

  async checkModel(signal?: AbortSignal): Promise<boolean> {
    const body = { model: this.connection.model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] };
    await this.request("POST", "/v1/messages", body, signal);
    return true;
  }

  async models(signal?: AbortSignal): Promise<string[]> {
    const { text } = await this.request("GET", "/v1/models", null, signal);
    const ids = modelIds(this.parseBody(text));
    if (ids === null) throw this.unexpected("/v1/models");
    return ids;
  }

  protected override headers(): Record<string, string> {
    return { ...super.headers(), "x-api-key": this.requireKey(), "anthropic-version": ANTHROPIC_API_VERSION };
  }

  protected async complete(
    system: string,
    messages: ChatMessage[],
    schema: JsonSchema,
    name: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const body = {
      model: this.connection.model,
      max_tokens: this.settings.maxOutputTokens,
      temperature: this.settings.temperature,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages,
      tools: [{ name, description: "Record the answer.", input_schema: schema }],
      tool_choice: { type: "tool", name },
    };
    const { text } = await this.request("POST", "/v1/messages", body, signal);
    const reply = this.parseBody(text);
    const blocks = isRecord(reply) ? reply["content"] : undefined;
    if (!Array.isArray(blocks)) throw this.unexpected("/v1/messages");
    for (const block of blocks) {
      if (isRecord(block) && block["type"] === "tool_use" && isRecord(block["input"])) {
        return JSON.stringify(block["input"]);
      }
    }
    // No tool call: an empty object fails validation and goes through the repair round.
    return "{}";
  }
}

/** The client for a connection's wire protocol. `apiKey` is required for Anthropic. */
export function createLlmClient(
  connection: LlmConnection,
  settings: LlmSettings,
  options: ClientOptions,
): LlmClient {
  switch (connection.kind) {
    case "ollama":
      return new OllamaClient(connection, settings, options);
    case "openai_compatible":
      return new OpenAiCompatibleClient(connection, settings, options);
    case "anthropic":
      return new AnthropicClient(connection, settings, options);
  }
}
