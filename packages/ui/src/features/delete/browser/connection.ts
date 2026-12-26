import { accountFile } from "../../../platform/paths.ts";
import type { Platform } from "../../../platform/types.ts";

/** Who is signed in to the browser window. The handle is not secret; cookies stay in the browser's own profile folder. */
export interface BrowserConnection {
  handle: string;
  at: number;
}

const file = (key: string): string => accountFile(key, "delete/browser-connection.json");

export async function loadConnection(platform: Platform, key: string): Promise<BrowserConnection | null> {
  try {
    const text = await platform.files.readText(file(key));
    if (text === null) return null;
    const v = JSON.parse(text) as Record<string, unknown>;
    return typeof v["handle"] === "string" && typeof v["at"] === "number" ? { handle: v["handle"], at: v["at"] } : null;
  } catch {
    return null;
  }
}

export async function saveConnection(platform: Platform, key: string, connection: BrowserConnection): Promise<void> {
  await platform.files.writeText(file(key), JSON.stringify(connection), { atomic: true });
}

export async function clearConnection(platform: Platform, key: string): Promise<void> {
  await platform.files.remove(file(key));
}

/**
 * The browser's profile folder must be an absolute path inside the app data folder. The desktop platform resolves
 * it through the optional `absolutePath` (see the request to lead); tests set `env.profileDir`.
 */
export async function resolveProfileDir(platform: Platform, override: string | undefined): Promise<string | null> {
  if (override !== undefined) return override;
  const resolver = (platform as Platform & { absolutePath?: (relative: string) => Promise<string> }).absolutePath;
  return typeof resolver === "function" ? resolver.call(platform, "browser-profile") : null;
}
