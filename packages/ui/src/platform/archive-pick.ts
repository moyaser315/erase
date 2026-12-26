import { CoreError } from "@erase/core";
import type { ArchivePick } from "./types.ts";

const DATA_NAME_RE = /^(tweets?|like|account|deleted-tweets)(-part\d+)?\.js$/;
const MAX_FILE_BYTES = 1024 * 1024 * 1024;

/** True for the archive files the core reads (`tweets.js`, `tweets-part1.js`, `like.js`, `account.js`, `deleted-tweets.js`). */
export function isArchiveDataName(name: string): boolean {
  return DATA_NAME_RE.test(name);
}

function tooBig(): never {
  throw new CoreError("archive_too_large", "the file is too large");
}

async function bytesOf(file: File): Promise<Uint8Array> {
  if (file.size > MAX_FILE_BYTES) tooBig();
  return new Uint8Array(await file.arrayBuffer());
}

/**
 * Turns files from a picker or a drop into an archive pick: one `.zip`, or the `data/*.js` files of an
 * unzipped archive (from a folder, with `webkitRelativePath`, or the files themselves).
 */
export async function pickFromFiles(files: readonly File[]): Promise<ArchivePick | null> {
  if (files.length === 0) return null;
  const zip = files.find((f) => f.name.toLowerCase().endsWith(".zip"));
  if (zip !== undefined) return { kind: "zip", name: zip.name, bytes: await bytesOf(zip) };
  const map = new Map<string, string | Uint8Array>();
  let root = "";
  for (const file of files) {
    if (!isArchiveDataName(file.name)) continue;
    const relative = file.webkitRelativePath || file.name;
    if (root === "") root = relative.includes("/") ? (relative.split("/")[0] ?? "") : "";
    map.set(`data/${file.name}`, await bytesOf(file));
  }
  if (map.size === 0) throw new CoreError("archive_invalid", "no archive files found");
  return { kind: "folder", name: root || "archive", files: map };
}

/** Opens the browser's own file chooser for a zip or a folder. */
export function pickArchiveInBrowser(folder = false): Promise<ArchivePick | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    if (folder) input.webkitdirectory = true;
    else input.accept = ".zip,application/zip";
    input.onchange = () => {
      pickFromFiles(Array.from(input.files ?? [])).then(resolve, reject);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

interface DirEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?(ok: (f: File) => void, fail: (e: unknown) => void): void;
  createReader?(): { readEntries(ok: (e: DirEntry[]) => void, fail: (e: unknown) => void): void };
}

async function collect(entry: DirEntry, out: File[], depth: number): Promise<void> {
  if (entry.isFile && entry.file) {
    out.push(await new Promise<File>((ok, fail) => entry.file!(ok, fail)));
  } else if (entry.isDirectory && entry.createReader && depth < 3) {
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise<DirEntry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (batch.length === 0) break;
      for (const child of batch) await collect(child, out, depth + 1);
    }
  }
}

/** Handles a browser drop of a zip, a folder or the data files. */
export async function pickFromDataTransfer(dt: DataTransfer): Promise<ArchivePick | null> {
  const files: File[] = [];
  const entries = Array.from(dt.items ?? [])
    .map((item) => item.webkitGetAsEntry?.() as unknown as DirEntry | null | undefined)
    .filter((e): e is DirEntry => e != null);
  if (entries.length > 0) for (const entry of entries) await collect(entry, files, 0);
  else files.push(...Array.from(dt.files));
  return pickFromFiles(files);
}

/** Listens for archive drops on the window (browser version). */
export function listenForBrowserDrops(
  handler: (pick: ArchivePick) => void,
  onError?: (error: unknown) => void,
): () => void {
  const over = (e: DragEvent): void => e.preventDefault();
  const drop = (e: DragEvent): void => {
    e.preventDefault();
    if (!e.dataTransfer) return;
    pickFromDataTransfer(e.dataTransfer).then((pick) => {
      if (pick) handler(pick);
    }, onError);
  };
  window.addEventListener("dragover", over);
  window.addEventListener("drop", drop);
  return () => {
    window.removeEventListener("dragover", over);
    window.removeEventListener("drop", drop);
  };
}
