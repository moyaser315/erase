import { fetcherFrom, type Fetcher } from "@erase/core";
import {
  isAllowedExternalUrl,
  isArchiveDataName,
  makeFetcher,
  validateDataPath,
  validateSecretName,
  type AppFiles,
  type ArchivePick,
  type FileEntry,
  type OAuthListener,
  type Platform,
  type Secrets,
  type Sidecar,
  type SidecarHandle,
} from "@erase/ui";
import { CoreError } from "@erase/core";
import { getVersion } from "@tauri-apps/api/app";
import { appDataDir, join, resourceDir } from "@tauri-apps/api/path";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { exists, mkdir, readDir, readFile, remove, rename, writeFile, BaseDirectory } from "@tauri-apps/plugin-fs";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { Command, type Child } from "@tauri-apps/plugin-shell";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { cancel as cancelOAuth, onUrl, start as startOAuth } from "@fabianlars/tauri-plugin-oauth";
import { deletePasswords, getPasswords, setPasswords } from "tauri-plugin-keyring-store-api";

const BASE = { baseDir: BaseDirectory.AppData } as const;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function parentOf(path: string): string | null {
  const i = path.lastIndexOf("/");
  return i === -1 ? null : path.slice(0, i);
}

async function ensureParent(path: string): Promise<void> {
  const parent = parentOf(path);
  if (parent !== null) await mkdir(parent, { ...BASE, recursive: true });
}

function createFiles(): AppFiles {
  const writeBytes = async (path: string, bytes: Uint8Array, atomic: boolean | undefined): Promise<void> => {
    validateDataPath(path);
    await ensureParent(path);
    if (atomic) {
      const tmp = `${path}.tmp`;
      await writeFile(tmp, bytes, BASE);
      await rename(tmp, path, { oldPathBaseDir: BaseDirectory.AppData, newPathBaseDir: BaseDirectory.AppData });
    } else {
      await writeFile(path, bytes, BASE);
    }
  };
  const readBytes = async (path: string): Promise<Uint8Array | null> => {
    validateDataPath(path);
    if (!(await exists(path, BASE))) return null;
    return readFile(path, BASE);
  };
  return {
    async exists(path) {
      return exists(validateDataPath(path), BASE);
    },
    readBytes,
    async readText(path) {
      const bytes = await readBytes(path);
      return bytes === null ? null : decoder.decode(bytes);
    },
    writeBytes: (path, bytes, options) => writeBytes(path, bytes, options?.atomic),
    writeText: (path, text, options) => writeBytes(path, encoder.encode(text), options?.atomic),
    async appendBytes(path, bytes) {
      validateDataPath(path);
      await ensureParent(path);
      await writeFile(path, bytes, { ...BASE, append: true, create: true });
    },
    async list(dir): Promise<FileEntry[]> {
      validateDataPath(dir);
      if (!(await exists(dir, BASE))) return [];
      const entries = await readDir(dir, BASE);
      return entries.map((e) => ({ name: e.name, isDir: e.isDirectory })).sort((a, b) => a.name.localeCompare(b.name));
    },
    async remove(path, options) {
      validateDataPath(path);
      if (await exists(path, BASE)) await remove(path, { ...BASE, recursive: options?.recursive ?? false });
    },
    async rename(from, to) {
      validateDataPath(from);
      validateDataPath(to);
      await rename(from, to, { oldPathBaseDir: BaseDirectory.AppData, newPathBaseDir: BaseDirectory.AppData });
    },
  };
}

function createSecrets(): Secrets {
  return {
    async get(name) {
      const [value] = await getPasswords([validateSecretName(name)]);
      return value ?? null;
    },
    async set(name, value) {
      await setPasswords([{ account: validateSecretName(name), secret: value }]);
    },
    async delete(name) {
      await deletePasswords([validateSecretName(name)]);
    },
  };
}

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** Reads a picked or dropped path: a `.zip`, or a folder holding the archive's `data` folder (or being it). */
async function pickFromPath(path: string): Promise<ArchivePick | null> {
  if (path.toLowerCase().endsWith(".zip")) {
    return { kind: "zip", name: baseName(path), bytes: await readFile(path) };
  }
  let dataDir = path;
  const top = await readDir(path);
  const nested = top.find((e) => e.isDirectory && e.name === "data");
  if (nested) dataDir = await join(path, "data");
  const names = nested ? (await readDir(dataDir)).map((e) => e.name) : top.map((e) => e.name);
  const files = new Map<string, string | Uint8Array>();
  for (const name of names) {
    if (isArchiveDataName(name)) files.set(`data/${name}`, await readFile(await join(dataDir, name)));
  }
  if (files.size === 0) throw new CoreError("archive_invalid", "no archive files found");
  return { kind: "folder", name: baseName(path), files };
}

function createOAuth(): OAuthListener {
  return {
    async start({ ports, onUrl: handler }) {
      const unlisten = await onUrl((url) => {
        void unlisten();
        handler(url);
      });
      try {
        const port = await startOAuth({ ports });
        return { port };
      } catch (error) {
        void unlisten();
        throw error;
      }
    },
    cancel: (port) => cancelOAuth(port),
  };
}

/**
 * The browser deleter: a Node single-executable next to the app (`externalBin`), one JSON object per line each way.
 * Chromium's download folder lives in the app data folder so uninstalling the app's data removes it too.
 * Closing the app's window sends `quit` first so Chromium never outlives the app.
 */
function createSidecar(): Sidecar {
  const running = new Set<{ stop: () => Promise<void> }>();
  let closeHooked = false;
  const hookWindowClose = (): void => {
    if (closeHooked) return;
    closeHooked = true;
    void getCurrentWindow().onCloseRequested(async (event) => {
      if (running.size === 0) return;
      event.preventDefault();
      await Promise.race([Promise.allSettled([...running].map((h) => h.stop())), new Promise((r) => setTimeout(r, 4000))]);
      await getCurrentWindow().destroy();
    });
  };
  return {
    async start(name, args = []): Promise<SidecarHandle> {
      hookWindowClose();
      const browsers = await join(await appDataDir(), "browsers");
      const command = Command.sidecar(`binaries/${name}`, args, { env: { PLAYWRIGHT_BROWSERS_PATH: browsers } });
      const eventListeners = new Set<(event: unknown) => void>();
      const exitListeners = new Set<(code: number | null) => void>();
      command.stdout.on("data", (line: string) => {
        const text = line.trim();
        if (text === "") return;
        let event: unknown;
        try {
          event = JSON.parse(text);
        } catch {
          return; // not a protocol line; the sidecar's logs go to stderr
        }
        for (const listener of eventListeners) listener(event);
      });
      command.on("close", ({ code }) => {
        running.delete(handle);
        for (const listener of exitListeners) listener(code);
      });
      const child: Child = await command.spawn();
      let stopped = false;
      const handle: SidecarHandle & { stop: () => Promise<void> } = {
        async send(message) {
          await child.write(`${JSON.stringify(message)}\n`);
        },
        onEvent(listener) {
          eventListeners.add(listener);
          return () => eventListeners.delete(listener);
        },
        onExit(listener) {
          exitListeners.add(listener);
          return () => exitListeners.delete(listener);
        },
        async stop() {
          if (stopped) return;
          stopped = true;
          try {
            await child.write(`${JSON.stringify({ type: "quit" })}\n`);
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 3000);
              exitListeners.add(() => {
                clearTimeout(timer);
                resolve();
              });
            });
          } catch {
            // already gone
          }
          await child.kill().catch(() => {});
        },
      };
      running.add(handle);
      return handle;
    },
  };
}

function osOf(): Platform["appInfo"]["os"] {
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return "windows";
  if (/Mac/i.test(ua)) return "macos";
  return "linux";
}

/** The desktop platform: Tauri plugins behind the `Platform` interface. */
export async function createTauriPlatform(): Promise<Platform> {
  const raw: Fetcher = fetcherFrom(tauriFetch as unknown as typeof fetch, { maxRedirections: 0 });
  const version = await getVersion();
  // The data folder does not exist on first launch; every later write assumes it does.
  await mkdir(await appDataDir(), { recursive: true });
  let wake: WakeLockSentinel | null = null;
  return {
    fetcher: (allowed, options) => makeFetcher(raw, allowed, options),
    secrets: createSecrets(),
    files: createFiles(),
    async pickArchive(kind = "zip") {
      const chosen =
        kind === "folder"
          ? await openDialog({ directory: true, multiple: false, title: "Choose your unzipped archive folder" })
          : await openDialog({
              multiple: false,
              title: "Choose your archive (.zip)",
              filters: [{ name: "Archive", extensions: ["zip"] }],
            });
      return typeof chosen === "string" ? pickFromPath(chosen) : null;
    },
    onArchiveDrop(handler, onError) {
      let stop: (() => void) | null = null;
      let cancelled = false;
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          if (event.payload.type !== "drop") return;
          const path = event.payload.paths[0];
          if (path === undefined) return;
          pickFromPath(path).then((pick) => {
            if (pick) handler(pick);
          }, onError);
        })
        .then((unlisten) => {
          if (cancelled) unlisten();
          else stop = unlisten;
        });
      return () => {
        cancelled = true;
        stop?.();
      };
    },
    async saveFile(suggestedName, bytes, mime) {
      const extension = suggestedName.includes(".") ? suggestedName.slice(suggestedName.lastIndexOf(".") + 1) : "";
      const path = await saveDialog({
        defaultPath: suggestedName,
        filters: extension === "" ? [] : [{ name: mime, extensions: [extension] }],
      });
      if (path === null) return "cancelled";
      // The dialog plugin adds the chosen path to the fs scope for this session.
      await writeFile(path, bytes);
      return "saved";
    },
    async revealPath(relativePath) {
      validateDataPath(relativePath);
      await revealItemInDir(await join(await appDataDir(), relativePath));
    },
    async notify(title, body) {
      let granted = await isPermissionGranted();
      if (!granted) granted = (await requestPermission()) === "granted";
      if (granted) sendNotification({ title, body });
    },
    async keepAwake(on) {
      if (!("wakeLock" in navigator)) return false;
      if (on && wake === null) {
        try {
          wake = await navigator.wakeLock.request("screen");
          wake.addEventListener("release", () => (wake = null));
        } catch {
          return false;
        }
      } else if (!on && wake !== null) {
        await wake.release();
        wake = null;
      }
      return wake !== null;
    },
    async openExternal(url) {
      if (!isAllowedExternalUrl(url)) throw new CoreError("network_host_not_allowed", "this link cannot be opened");
      await openUrl(url);
    },
    async modelBaseUrl() {
      const dir = await join(await appDataDir(), "models");
      return `${convertFileSrc(dir)}/`;
    },
    wasmPath: "/ort/",
    oauth: createOAuth(),
    sidecar: createSidecar(),
    // The native model runtime's files ship as app resources (tauri.conf.json `bundle.resources`).
    nativeEmbedding: {
      paths: async () => ({ modelDir: await join(await appDataDir(), "models"), ortDir: await join(await resourceDir(), "onnxruntime") }),
    },
    // Read by the browser deleter to place Chromium's profile inside the data folder.
    absolutePath: async (relative: string) => join(await appDataDir(), validateDataPath(relative)),
    appInfo: { version, os: osOf() },
  } as Platform;
}
