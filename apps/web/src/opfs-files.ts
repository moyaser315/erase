import { CoreError } from "@erase/core";
import { validateDataPath, type AppFiles, type FileEntry } from "@erase/ui";

// The app's data folder in the browser: the origin private file system (OPFS). Same layout as the desktop app
// (`accounts/<key>/...`, `models/...`). Nothing here is visible to other sites or to the user's own files.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type DirHandle = FileSystemDirectoryHandle;

function isNotFound(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "NotFoundError" || error.name === "TypeMismatchError");
}

/** Walks to the folder that holds `path`'s last segment. `null` when a folder on the way does not exist. */
async function parentDir(root: DirHandle, path: string, create: boolean): Promise<{ dir: DirHandle; name: string } | null> {
  const segments = validateDataPath(path).split("/");
  const name = segments.pop()!;
  let dir = root;
  for (const segment of segments) {
    try {
      dir = await dir.getDirectoryHandle(segment, { create });
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }
  return { dir, name };
}

async function fileHandle(root: DirHandle, path: string, create: boolean): Promise<FileSystemFileHandle | null> {
  const parent = await parentDir(root, path, create);
  if (parent === null) return null;
  try {
    return await parent.dir.getFileHandle(parent.name, { create });
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function writeAll(handle: FileSystemFileHandle, bytes: Uint8Array, append: boolean): Promise<void> {
  // `createWritable` writes to a swap file and replaces the real one on `close`, so a crash never leaves a half file.
  const writable = await handle.createWritable({ keepExistingData: append });
  try {
    if (append) await writable.seek((await handle.getFile()).size);
    await writable.write(bytes.slice());
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => undefined);
    throw error;
  }
}

/** One write at a time per path, so two quick saves of the same file land in order. */
function serializer(): <T>(path: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>();
  return (path, task) => {
    const run = (tails.get(path) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(path, tail);
    void tail.then(() => {
      if (tails.get(path) === tail) tails.delete(path);
    });
    return run;
  };
}

/** `AppFiles` over an OPFS root folder. `root` is injectable so tests can use a fake. */
export function createOpfsFiles(root: DirHandle): AppFiles {
  const queue = serializer();
  const write = (path: string, bytes: Uint8Array, append: boolean): Promise<void> =>
    queue(path, async () => {
      const handle = await fileHandle(root, path, true);
      if (handle === null) throw new CoreError("project_invalid", "could not create the file");
      await writeAll(handle, bytes, append);
    });
  const readBytes = async (path: string): Promise<Uint8Array | null> => {
    const handle = await fileHandle(root, path, false);
    if (handle === null) return null;
    return new Uint8Array(await (await handle.getFile()).arrayBuffer());
  };
  return {
    async exists(path) {
      const parent = await parentDir(root, path, false);
      if (parent === null) return false;
      try {
        await parent.dir.getFileHandle(parent.name);
        return true;
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
      try {
        await parent.dir.getDirectoryHandle(parent.name);
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
    readBytes,
    async readText(path) {
      const bytes = await readBytes(path);
      return bytes === null ? null : decoder.decode(bytes);
    },
    writeBytes: (path, bytes) => write(path, bytes, false),
    writeText: (path, text) => write(path, encoder.encode(text), false),
    appendBytes: (path, bytes) => write(path, bytes, true),
    async list(dir): Promise<FileEntry[]> {
      validateDataPath(dir);
      let handle = root;
      try {
        for (const segment of dir.split("/")) handle = await handle.getDirectoryHandle(segment);
      } catch (error) {
        if (isNotFound(error)) return [];
        throw error;
      }
      const entries: FileEntry[] = [];
      for await (const [name, child] of handle.entries()) entries.push({ name, isDir: child.kind === "directory" });
      return entries.sort((a, b) => a.name.localeCompare(b.name));
    },
    async remove(path, options) {
      const parent = await parentDir(root, path, false);
      if (parent === null) return;
      try {
        await parent.dir.removeEntry(parent.name, { recursive: options?.recursive ?? false });
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    },
    async rename(from, to) {
      const bytes = await readBytes(from);
      if (bytes === null) throw new CoreError("project_invalid", "file not found");
      // Same-volume move when the browser has it; otherwise copy then delete (the swap-file write is atomic).
      const source = await fileHandle(root, from, false);
      const target = await parentDir(root, to, true);
      const mover = source as (FileSystemFileHandle & { move?: (dir: DirHandle, name: string) => Promise<void> }) | null;
      if (mover?.move !== undefined && target !== null) {
        await mover.move(target.dir, target.name);
        return;
      }
      await write(to, bytes, false);
      await this.remove(from);
    },
  };
}

/** The OPFS root of this origin, or a plain error the UI can show when the browser has none (some private modes). */
export async function openOpfsRoot(): Promise<DirHandle> {
  try {
    return await navigator.storage.getDirectory();
  } catch {
    throw new CoreError("project_invalid", "this browser cannot store files for this site (private window?)");
  }
}
