// Types of the browser deleter's wire protocol (version 1). Copied from `packages/deleter-browser/src/protocol.ts`
// (decisions/deleter-browser--protocol.md) so the UI never imports Node code. One JSON object per line each way.

export type ItemKind = "post" | "reply" | "repost";

export interface BrowserSettingsMsg {
  minDelayS?: number;
  maxDelayS?: number;
  maxPerHour?: number;
  maxPerDay?: number;
}

export type SidecarCommand =
  | { type: "hello"; protocol: 1; ref?: string }
  | { type: "install-browser"; ref?: string }
  | { type: "open-sign-in"; source: string; profileDir: string; preferChrome?: boolean; ref?: string }
  | {
      type: "run";
      source: string;
      handle: string;
      profileDir: string;
      preferChrome?: boolean;
      items: Array<{ id: string; kind: ItemKind }>;
      settings?: BrowserSettingsMsg;
      execute: boolean;
      confirmToken?: string;
      history?: number[];
      ref?: string;
    }
  | { type: "embed"; ref: string; kind: "passage" | "query"; texts: string[]; modelDir: string; ortDir?: string }
  | { type: "pause" | "resume" | "stop" | "quit"; ref?: string };

export type SidecarEvent =
  | { type: "ready"; protocol: number; version: string; sea: boolean; nonce: string; sources: string[]; browsers: { chrome: boolean; chromium: boolean }; ref?: string }
  | {
      type: "progress";
      state: "running" | "paused" | "waiting-user" | "waiting-pace";
      current?: string;
      nextActionAt?: number;
      dryRun: boolean;
      total: number;
      done: number;
      gone: number;
      failed: number;
    }
  | { type: "item"; id: string; kind: ItemKind; status: "done" | "gone" | "failed" | "dry_run" | "skipped"; code?: string; at: number }
  | { type: "needs-user"; reason: "login"; code: string; itemId: string }
  | { type: "stopped"; reason: "challenge" | (string & {}); code?: string; total: number; done: number; gone: number; failed: number }
  | { type: "install-progress"; percent: number | null; message: string; ref?: string }
  | { type: "install-done"; ref?: string }
  | { type: "sign-in-open"; ref?: string }
  | { type: "signed-in"; handle: string; ref?: string }
  | { type: "sign-in-closed"; ref?: string }
  | { type: "embed-result"; ref: string; dim: number; count: number; vectors: string }
  | { type: "error"; code: string; message: string; ref?: string };

const TYPES = new Set([
  "ready",
  "progress",
  "item",
  "needs-user",
  "stopped",
  "install-progress",
  "install-done",
  "sign-in-open",
  "signed-in",
  "sign-in-closed",
  "embed-result",
  "error",
]);

/** Keeps only objects with a known `type`; everything else a sidecar prints is ignored. */
export function asEvent(value: unknown): SidecarEvent | null {
  if (typeof value !== "object" || value === null) return null;
  const type = (value as { type?: unknown }).type;
  return typeof type === "string" && TYPES.has(type) ? (value as SidecarEvent) : null;
}

/**
 * `v2:<count>:<sha256 hex of the sidecar's nonce, a newline, and the ids joined by newlines>`: what a real run must send,
 * computed only after the typed confirmation. The nonce comes in the sidecar's `ready` event and is new for every process.
 */
export async function confirmTokenFor(ids: readonly string[], nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${nonce}\n${ids.join("\n")}`));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `v2:${ids.length}:${hex}`;
}
