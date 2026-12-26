import { CoreError } from "@erase/core";
import type { Platform } from "../../platform/types.ts";
import { secretNameFor, type AiChoice } from "./config.ts";

const KEY_RE = /^[\x21-\x7e]{8,4096}$/;

/** True when a pasted key looks usable: printable characters only, no spaces, at least 8 long. */
export function looksLikeKey(key: string): boolean {
  return KEY_RE.test(key.trim());
}

/** Saves a key in the OS keychain under the choice's own entry. It is never written anywhere else. */
export async function saveKey(platform: Platform, choice: AiChoice, key: string): Promise<void> {
  const name = secretNameFor(choice);
  if (name === null) throw new CoreError("llm_not_configured", "this provider needs no key");
  const clean = key.trim();
  if (!KEY_RE.test(clean)) throw new CoreError("llm_auth_failed", "the key has spaces or unusual characters");
  await platform.secrets.set(name, clean);
}

export async function readKey(platform: Platform, choice: AiChoice): Promise<string | null> {
  const name = secretNameFor(choice);
  return name === null ? null : platform.secrets.get(name);
}

export async function removeKey(platform: Platform, choice: AiChoice): Promise<void> {
  const name = secretNameFor(choice);
  if (name !== null) await platform.secrets.delete(name);
}

/** "Key saved, ends in 4f2a": the tail only, so a saved key is never shown in full again. */
export async function keyHint(platform: Platform, choice: AiChoice): Promise<string | null> {
  const key = await readKey(platform, choice);
  if (key === null || key === "") return null;
  return key.length <= 8 ? "••••" : `••••${key.slice(-4)}`;
}
