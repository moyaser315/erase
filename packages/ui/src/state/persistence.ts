import { loadProject, saveProject, type ArchiveInput, type ProjectState } from "@erase/core";
import { accountDir, accountFile, accountKey, isAccountKey } from "../platform/paths.ts";
import type { AppFiles, ArchivePick } from "../platform/types.ts";
import type { ArchiveSummary } from "./summary.ts";

const SETTINGS_FILE = "settings.json";

export interface AppSettings {
  version: 1;
  lastAccountKey: string | null;
}

export interface AccountEntry {
  /** Folder name: `<sourceId>-<accountId>`. */
  key: string;
  sourceId: string;
  accountId: string;
  handle: string;
  displayName: string | null;
  postCount: number;
}

export async function loadSettings(files: AppFiles): Promise<AppSettings> {
  const text = await files.readText(SETTINGS_FILE);
  if (text !== null) {
    try {
      const raw = JSON.parse(text) as Partial<AppSettings>;
      if (raw.lastAccountKey === null || (typeof raw.lastAccountKey === "string" && isAccountKey(raw.lastAccountKey))) {
        return { version: 1, lastAccountKey: raw.lastAccountKey ?? null };
      }
    } catch {
      // fall through: a damaged settings file means "nothing remembered"
    }
  }
  return { version: 1, lastAccountKey: null };
}

export async function saveSettings(files: AppFiles, settings: AppSettings): Promise<void> {
  await files.writeText(SETTINGS_FILE, JSON.stringify(settings), { atomic: true });
}

export async function readSummary(files: AppFiles, key: string): Promise<ArchiveSummary | null> {
  const text = await files.readText(accountFile(key, "summary.json"));
  if (text === null) return null;
  try {
    return JSON.parse(text) as ArchiveSummary;
  } catch {
    return null;
  }
}

export async function writeSummary(files: AppFiles, summary: ArchiveSummary): Promise<void> {
  await files.writeText(accountFile(accountKey(summary.sourceId, summary.accountId), "summary.json"), JSON.stringify(summary), { atomic: true });
}

export async function readProject(files: AppFiles, key: string): Promise<ProjectState | null> {
  const text = await files.readText(accountFile(key, "project.json"));
  if (text === null) return null;
  return loadProject(text);
}

export async function writeProject(files: AppFiles, key: string, project: ProjectState): Promise<void> {
  await files.writeText(accountFile(key, "project.json"), saveProject(project), { atomic: true });
}

export async function listAccounts(files: AppFiles): Promise<AccountEntry[]> {
  const entries = await files.list("accounts");
  const out: AccountEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDir || !isAccountKey(entry.name)) continue;
    const summary = await readSummary(files, entry.name);
    if (summary) {
      out.push({
        key: entry.name,
        sourceId: summary.sourceId ?? "x",
        accountId: summary.accountId,
        handle: summary.handle,
        displayName: summary.displayName,
        postCount: summary.postCount,
      });
    }
  }
  return out;
}

const ZIP_FILE = "archive.zip";

/** Keeps a copy of the archive in the account's folder so the app can reopen without asking again. */
export async function storeArchive(files: AppFiles, key: string, pick: ArchivePick): Promise<void> {
  const dir = accountDir(key);
  await files.remove(`${dir}/${ZIP_FILE}`);
  await files.remove(`${dir}/archive`, { recursive: true });
  if (pick.kind === "zip") {
    await files.writeBytes(`${dir}/${ZIP_FILE}`, pick.bytes, { atomic: true });
    return;
  }
  for (const [path, content] of pick.files) {
    const name = path.split("/").pop()!;
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    await files.writeBytes(`${dir}/archive/${name}`, bytes);
  }
}

/** The stored archive as core input, or `null` when none was kept. */
export async function loadStoredArchive(files: AppFiles, key: string): Promise<ArchiveInput | null> {
  const dir = accountDir(key);
  const zip = await files.readBytes(`${dir}/${ZIP_FILE}`);
  if (zip !== null) return zip;
  const names = await files.list(`${dir}/archive`);
  if (names.length === 0) return null;
  const map = new Map<string, Uint8Array>();
  for (const { name } of names) {
    const bytes = await files.readBytes(`${dir}/archive/${name}`);
    if (bytes) map.set(`data/${name}`, bytes);
  }
  return map;
}

/** Deletes everything the app keeps for an account (Settings, "remove my data"). */
export async function removeAccountData(files: AppFiles, key: string): Promise<void> {
  await files.remove(accountDir(key), { recursive: true });
}
