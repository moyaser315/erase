import type { Platform } from "../../platform/types.ts";

/** A save-as dialog, when the platform has one (see the request to lead). */
type SaveFile = (suggestedName: string, bytes: Uint8Array, mime: string) => Promise<"saved" | "cancelled">;

export type SaveResult =
  | { status: "saved"; where: string }
  | { status: "cancelled" }
  | { status: "exists" };

export function exportFolder(accountKey: string): string {
  return `accounts/${accountKey}/exports`;
}

/**
 * Saves one export. With a native save dialog the user picks the place; without one the file goes into
 * the account's `exports/` folder in the app data folder. An existing file is never replaced unless
 * `overwrite` is true (the screen asks first).
 */
export async function saveExport(
  platform: Platform,
  accountKey: string,
  file: { filename: string; mime: string; bytes: Uint8Array },
  options: { overwrite?: boolean } = {},
): Promise<SaveResult> {
  const saveFile = (platform as Platform & { saveFile?: SaveFile }).saveFile;
  if (typeof saveFile === "function") {
    const outcome = await saveFile.call(platform, file.filename, file.bytes, file.mime);
    return outcome === "saved" ? { status: "saved", where: file.filename } : { status: "cancelled" };
  }
  const path = `${exportFolder(accountKey)}/${file.filename}`;
  if (!options.overwrite && (await platform.files.exists(path))) return { status: "exists" };
  await platform.files.writeBytes(path, file.bytes, { atomic: true });
  return { status: "saved", where: `exports/${file.filename}` };
}

/** True when saving asks the user where to put the file (so no overwrite check is ours to make). */
export function hasSaveDialog(platform: Platform): boolean {
  return typeof (platform as Platform & { saveFile?: SaveFile }).saveFile === "function";
}
