import { CoreError, fetcherFrom, type Fetcher } from "@erase/core";
import { listenForBrowserDrops, pickArchiveInBrowser } from "./archive-pick.ts";
import { isAllowedExternalUrl } from "./external.ts";
import { localOnly, makeFetcher } from "./fetcher.ts";
import { validateDataPath, validateSecretName } from "./paths.ts";
import type { AppFiles, ArchivePick, FileEntry, Platform, Secrets } from "./types.ts";

export interface MemoryPlatformOptions {
  /** Used by `pickArchive` instead of the browser's file chooser (tests, the dev demo). */
  pickArchive?: (kind?: "zip" | "folder") => Promise<ArchivePick | null>;
  /** Raw transport; defaults to `fetch`. Only localhost origins are ever reachable. */
  fetch?: typeof fetch;
  /** Starting files, path to text. */
  files?: Record<string, string>;
  os?: Platform["appInfo"]["os"];
  modelBaseUrl?: string | null;
}

export interface MemoryPlatform extends Platform {
  /** Test helpers: everything recorded or stored. */
  readonly memory: {
    files: Map<string, Uint8Array>;
    secrets: Map<string, string>;
    opened: string[];
    notifications: Array<{ title: string; body: string }>;
    saved: Array<{ name: string; bytes: Uint8Array; mime: string }>;
    revealed: string[];
    awake: boolean;
    dropHandlers: Set<(pick: ArchivePick) => void>;
    /** Simulates the user dropping an archive. */
    drop(pick: ArchivePick): void;
  };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function createFiles(store: Map<string, Uint8Array>): AppFiles {
  return {
    async exists(path) {
      validateDataPath(path);
      const prefix = `${path}/`;
      return store.has(path) || [...store.keys()].some((k) => k.startsWith(prefix));
    },
    async readText(path) {
      const bytes = store.get(validateDataPath(path));
      return bytes === undefined ? null : decoder.decode(bytes);
    },
    async readBytes(path) {
      const bytes = store.get(validateDataPath(path));
      return bytes === undefined ? null : bytes.slice();
    },
    async writeText(path, text, options) {
      await this.writeBytes(path, encoder.encode(text), options);
    },
    async writeBytes(path, bytes, options) {
      validateDataPath(path);
      if (options?.atomic) {
        store.set(`${path}.tmp`, bytes.slice());
        store.set(path, store.get(`${path}.tmp`)!);
        store.delete(`${path}.tmp`);
      } else store.set(path, bytes.slice());
    },
    async appendBytes(path, bytes) {
      validateDataPath(path);
      const old = store.get(path) ?? new Uint8Array();
      const merged = new Uint8Array(old.length + bytes.length);
      merged.set(old);
      merged.set(bytes, old.length);
      store.set(path, merged);
    },
    async list(dir) {
      validateDataPath(dir);
      const prefix = `${dir}/`;
      const seen = new Map<string, FileEntry>();
      for (const key of store.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        const name = slash === -1 ? rest : rest.slice(0, slash);
        if (!seen.has(name)) seen.set(name, { name, isDir: slash !== -1 });
      }
      return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    async remove(path, options) {
      validateDataPath(path);
      store.delete(path);
      if (options?.recursive) for (const key of [...store.keys()]) if (key.startsWith(`${path}/`)) store.delete(key);
    },
    async rename(from, to) {
      validateDataPath(from);
      validateDataPath(to);
      const bytes = store.get(from);
      if (bytes === undefined) throw new CoreError("project_invalid", "file not found");
      store.set(to, bytes);
      store.delete(from);
    },
  };
}

function createSecrets(store: Map<string, string>): Secrets {
  return {
    async get(name) {
      return store.get(validateSecretName(name)) ?? null;
    },
    async set(name, value) {
      store.set(validateSecretName(name), value);
    },
    async delete(name) {
      store.delete(validateSecretName(name));
    },
  };
}

/**
 * An in-memory platform for tests and for running the UI in a normal browser. Nothing is written to
 * disk, the keychain is a map, and the fetcher reaches only localhost.
 */
export function memoryPlatform(options: MemoryPlatformOptions = {}): MemoryPlatform {
  const files = new Map<string, Uint8Array>();
  for (const [path, text] of Object.entries(options.files ?? {})) files.set(validateDataPath(path), encoder.encode(text));
  const secrets = new Map<string, string>();
  const dropHandlers = new Set<(pick: ArchivePick) => void>();
  const memory: MemoryPlatform["memory"] = {
    files,
    secrets,
    opened: [],
    notifications: [],
    saved: [],
    revealed: [],
    awake: false,
    dropHandlers,
    drop(pick) {
      for (const handler of dropHandlers) handler(pick);
    },
  };
  const raw: Fetcher = (request) => fetcherFrom(options.fetch ?? globalThis.fetch.bind(globalThis))(request);
  return {
    memory,
    fetcher: (allowed, fetchOptions) => makeFetcher(raw, localOnly(allowed), fetchOptions),
    secrets: createSecrets(secrets),
    files: createFiles(files),
    pickArchive: options.pickArchive ?? ((kind) => pickArchiveInBrowser(kind === "folder")),
    onArchiveDrop(handler, onError) {
      dropHandlers.add(handler);
      const stopBrowser = typeof window === "undefined" ? () => {} : listenForBrowserDrops(handler, onError);
      return () => {
        dropHandlers.delete(handler);
        stopBrowser();
      };
    },
    async notify(title, body) {
      memory.notifications.push({ title, body });
    },
    async saveFile(name, bytes, mime) {
      memory.saved.push({ name, bytes, mime });
      return "saved";
    },
    async revealPath(relativePath) {
      validateDataPath(relativePath);
      memory.revealed.push(relativePath);
    },
    async keepAwake(on) {
      memory.awake = on;
      return on;
    },
    async openExternal(url) {
      if (!isAllowedExternalUrl(url)) throw new CoreError("network_host_not_allowed", "this link cannot be opened");
      memory.opened.push(url);
      if (typeof window !== "undefined" && typeof window.open === "function" && !import.meta.env?.VITEST) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    modelBaseUrl: async () => options.modelBaseUrl ?? null,
    wasmPath: "/ort/",
    appInfo: { version: "0.0.0-dev", os: options.os ?? "web" },
  };
}
