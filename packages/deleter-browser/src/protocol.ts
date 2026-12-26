// The sidecar's wire protocol: one JSON object per line on stdin (commands) and stdout (events).
// Version 1. Every incoming line is validated strictly: unknown types, unknown keys and wrong types are rejected.
import { createHash, randomBytes } from "node:crypto";
import { ProtocolError } from "./errors.ts";
import { parseSettings, type BrowserSettings, type Limits } from "./limits.ts";

export { ProtocolError };
export const PROTOCOL_VERSION = 1;
export const MAX_LINE_BYTES = 8 * 1024 * 1024;
export const MAX_ITEMS = 200_000;
/** Texts per `embed` command, and characters per text (the model reads at most 512 tokens anyway). */
export const MAX_EMBED_TEXTS = 512;
export const MAX_EMBED_CHARS = 100_000;
export type EmbedKind = "passage" | "query";

export type ItemKind = "post" | "reply" | "repost";
export const ITEM_KINDS: readonly ItemKind[] = ["post", "reply", "repost"];

export interface WorkItem {
  id: string;
  kind: ItemKind;
}

export type Command =
  | { type: "hello"; ref?: string; protocol: number }
  | { type: "install-browser"; ref?: string }
  | { type: "open-sign-in"; ref?: string; source: string; profileDir: string; preferChrome: boolean }
  | {
      type: "run";
      ref?: string;
      source: string;
      handle: string;
      profileDir: string;
      preferChrome: boolean;
      items: WorkItem[];
      settings: BrowserSettings;
      execute: boolean;
      confirmToken?: string;
      /** Epoch seconds of earlier browser actions, so the hour and day caps hold across restarts. */
      history: number[];
    }
  /**
   * Reads `texts` with the native model runtime; `modelDir` holds the model files. The runtime's native files are
   * found by the helper itself, next to its own executable: the app never names a folder to load code from.
   */
  | { type: "embed"; ref: string; kind: EmbedKind; texts: string[]; modelDir: string }
  | { type: "pause"; ref?: string }
  | { type: "resume"; ref?: string }
  | { type: "stop"; ref?: string }
  | { type: "quit"; ref?: string };

export type ItemStatus = "done" | "gone" | "failed" | "dry_run" | "skipped";
export type NeedsUserReason = "login";
export type StopReason =
  | "finished"
  | "user"
  | "rate_limited"
  | "challenge"
  | "error_page"
  | "unexpected_page"
  | "too_many_errors"
  | "wrong_account"
  | "browser_closed"
  | "browser_failed"
  | "browser_missing";
export type RunState = "running" | "paused" | "waiting-user" | "waiting-pace";

export interface Counts {
  total: number;
  done: number;
  gone: number;
  failed: number;
}

export type Event =
  | { type: "ready"; ref?: string; protocol: number; version: string; sea: boolean; nonce: string; sources: string[]; browsers: { chrome: boolean; chromium: boolean } }
  | ({ type: "progress"; state: RunState; current?: string; nextActionAt?: number; dryRun: boolean } & Counts)
  | { type: "item"; id: string; kind: ItemKind; status: ItemStatus; code?: string; at: number }
  | { type: "needs-user"; reason: NeedsUserReason; code: string; itemId: string }
  | ({ type: "stopped"; reason: StopReason; code?: string } & Counts)
  | { type: "install-progress"; ref?: string; percent: number | null; message: string }
  | { type: "install-done"; ref?: string }
  | { type: "sign-in-open"; ref?: string }
  | { type: "signed-in"; ref?: string; handle: string }
  | { type: "sign-in-closed"; ref?: string }
  /** `vectors`: base64 of `count × dim` little-endian float32, rows in the order of `texts`. */
  | { type: "embed-result"; ref: string; dim: number; count: number; vectors: string }
  | { type: "error"; ref?: string; code: string; message: string };


const X_ID = /^[0-9]{1,20}$/;
const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const SOURCE_ID = /^[a-z][a-z0-9_-]{0,31}$/;
export const isXId = (v: unknown): v is string => typeof v === "string" && X_ID.test(v);
export const isXHandle = (v: unknown): v is string => typeof v === "string" && X_HANDLE.test(v);

const bad = (message: string): never => {
  throw new ProtocolError("bad_command", message);
};

function obj(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return bad(`${what} must be an object`);
  return v as Record<string, unknown>;
}

function onlyKeys(o: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(`${what} has an unknown field "${k}"`);
}

function str(o: Record<string, unknown>, key: string, max = 4096): string {
  const v = o[key];
  if (typeof v !== "string" || v.length === 0 || v.length > max) return bad(`"${key}" must be a non-empty string`);
  return v;
}

function optStr(o: Record<string, unknown>, key: string, max = 4096): string | undefined {
  return o[key] === undefined ? undefined : str(o, key, max);
}

function bool(o: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = o[key];
  if (v === undefined) return fallback;
  if (typeof v !== "boolean") return bad(`"${key}" must be true or false`);
  return v;
}

function absPath(o: Record<string, unknown>, key: string): string {
  const v = str(o, key);
  if (!(v.startsWith("/") || /^[A-Za-z]:[\\/]/.test(v) || v.startsWith("\\\\"))) bad(`"${key}" must be an absolute path`);
  if (v.split(/[\\/]/).includes("..")) bad(`"${key}" must not contain ".."`);
  return v;
}

function source(o: Record<string, unknown>): string {
  const v = str(o, "source", 32);
  if (!SOURCE_ID.test(v)) bad('"source" is not a valid source id');
  return v;
}

/** What the app must send to start a real run: sha256 of this process's nonce (from `ready`) and the exact list of ids. */
export function confirmTokenFor(ids: readonly string[], nonce: string): string {
  return `v2:${ids.length}:${createHash("sha256").update(`${nonce}\n${ids.join("\n")}`).digest("hex")}`;
}

/** A fresh per-process secret the sidecar hands out in its `ready` event: a real run's token is bound to it. */
export function newNonce(): string {
  return randomBytes(16).toString("hex");
}

function parseItems(v: unknown): WorkItem[] {
  if (!Array.isArray(v) || v.length === 0) return bad('"items" must be a non-empty list');
  if (v.length > MAX_ITEMS) bad(`"items" has more than ${MAX_ITEMS} entries`);
  const seen = new Set<string>();
  return v.map((raw, i) => {
    const o = obj(raw, `items[${i}]`);
    onlyKeys(o, ["id", "kind"], `items[${i}]`);
    if (!isXId(o.id)) return bad(`items[${i}].id is not an X post id`);
    if (typeof o.kind !== "string" || !ITEM_KINDS.includes(o.kind as ItemKind)) return bad(`items[${i}].kind must be post, reply or repost`);
    if (seen.has(o.id)) bad(`items[${i}].id is listed twice`);
    seen.add(o.id);
    return { id: o.id, kind: o.kind as ItemKind };
  });
}

function parseTexts(v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_EMBED_TEXTS) return bad(`"texts" must be a list of 1 to ${MAX_EMBED_TEXTS} strings`);
  return v.map((t, i) => {
    if (typeof t !== "string" || t.length > MAX_EMBED_CHARS) return bad(`texts[${i}] must be a string of at most ${MAX_EMBED_CHARS} characters`);
    return t;
  });
}

function parseHistory(v: unknown): number[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 100_000) return bad('"history" must be a list of epoch seconds');
  return v.map((t) => {
    if (typeof t !== "number" || !Number.isFinite(t) || t < 0) return bad('"history" must hold epoch seconds');
    return t;
  });
}

/** Parses and validates one line. Throws `ProtocolError` with a code the app can show or log. */
export function parseCommand(line: string, limits: Limits, nonce: string): Command {
  if (Buffer.byteLength(line) > MAX_LINE_BYTES) throw new ProtocolError("line_too_long", "the line is too long");
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new ProtocolError("bad_json", "the line is not valid JSON");
  }
  const o = obj(raw, "a command");
  const type = o.type;
  if (typeof type !== "string") return bad('a command needs a string "type"');
  const ref = optStr(o, "ref", 128);
  const base = ref === undefined ? {} : { ref };
  switch (type) {
    case "hello": {
      onlyKeys(o, ["type", "ref", "protocol"], type);
      if (o.protocol !== PROTOCOL_VERSION) throw new ProtocolError("unsupported_protocol", `this sidecar speaks protocol ${PROTOCOL_VERSION}`);
      return { type, ...base, protocol: PROTOCOL_VERSION };
    }
    case "install-browser": {
      onlyKeys(o, ["type", "ref"], type);
      return { type, ...base };
    }
    case "open-sign-in": {
      onlyKeys(o, ["type", "ref", "source", "profileDir", "preferChrome"], type);
      return { type, ...base, source: source(o), profileDir: absPath(o, "profileDir"), preferChrome: bool(o, "preferChrome", true) };
    }
    case "run": {
      onlyKeys(o, ["type", "ref", "source", "handle", "profileDir", "preferChrome", "items", "settings", "execute", "confirmToken", "history"], type);
      const handle = str(o, "handle", 15);
      if (!isXHandle(handle)) bad('"handle" is not an X handle');
      const items = parseItems(o.items);
      const execute = bool(o, "execute", false);
      const confirmToken = optStr(o, "confirmToken", 256);
      if (execute && confirmToken !== confirmTokenFor(items.map((i) => i.id), nonce)) {
        throw new ProtocolError("not_confirmed", "a real run needs the confirmation token for exactly these items");
      }
      return {
        type,
        ...base,
        source: source(o),
        handle,
        profileDir: absPath(o, "profileDir"),
        preferChrome: bool(o, "preferChrome", true),
        items,
        settings: parseSettings(o.settings, limits),
        execute,
        ...(confirmToken === undefined ? {} : { confirmToken }),
        history: parseHistory(o.history),
      };
    }
    case "embed": {
      onlyKeys(o, ["type", "ref", "kind", "texts", "modelDir"], type);
      if (ref === undefined) return bad('"embed" needs a "ref"');
      if (o.kind !== "passage" && o.kind !== "query") return bad('"kind" must be passage or query');
      return {
        type,
        ref,
        kind: o.kind,
        texts: parseTexts(o.texts),
        modelDir: absPath(o, "modelDir"),
      };
    }
    case "pause":
    case "resume":
    case "stop":
    case "quit":
      onlyKeys(o, ["type", "ref"], type);
      return { type, ...base };
    default:
      throw new ProtocolError("unknown_command", `unknown command "${type}"`);
  }
}

export function encodeEvent(ev: Event): string {
  return JSON.stringify(ev) + "\n";
}
