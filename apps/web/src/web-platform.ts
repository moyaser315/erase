import { CoreError, fetcherFrom, type Fetcher, type Origin } from "@erase/core";
import {
  isAllowedExternalUrl,
  listenForBrowserDrops,
  makeFetcher,
  pickArchiveInBrowser,
  validateSecretName,
  type Platform,
  type Secrets,
} from "@erase/ui";
import { createOpfsFiles, openOpfsRoot } from "./opfs-files.ts";

/** Where the analysis worker reads the model from: the service worker serves the app's OPFS folder here. */
export const FILES_URL_PREFIX = "/erase-files/";

/**
 * The browser has no keychain. API keys are kept in this tab's memory only and are gone when the tab is closed or
 * reloaded: never in localStorage, IndexedDB, OPFS or a cookie. The UI shows `WEB_SECRETS_NOTICE` next to key fields.
 */
export const WEB_SECRETS_NOTICE =
  "In the browser your key is kept only while this tab is open. Close or reload the tab and you will need to enter it again. The desktop app keeps it in your computer's keychain.";

export const OLLAMA_ORIGINS_HINT =
  "To let this page talk to Ollama, quit Ollama and start it with: OLLAMA_ORIGINS=" +
  "<this page's address> ollama serve (on macOS: launchctl setenv OLLAMA_ORIGINS \"<this page's address>\", then restart Ollama).";

export function memorySecrets(): Secrets {
  const values = new Map<string, string>();
  return {
    async get(name) {
      return values.get(validateSecretName(name)) ?? null;
    },
    async set(name, value) {
      values.set(validateSecretName(name), value);
    },
    async delete(name) {
      values.delete(validateSecretName(name));
    },
  };
}

/**
 * `fetch` that follows redirects (a browser cannot read a redirect it did not follow) but then checks where the
 * answer came from. The page's CSP `connect-src` already blocks any hop to a host that is not listed.
 */
export function browserFetcher(allowed: readonly Origin[], fetchFn: typeof fetch = globalThis.fetch.bind(globalThis)): Fetcher {
  const allow = new Set(allowed);
  const inner = fetcherFrom(
    (async (url, init) => {
      const response = await fetchFn(url, { ...init, redirect: "follow", credentials: "omit", referrerPolicy: "no-referrer" });
      const finalOrigin = response.url === "" ? null : new URL(response.url).origin;
      if (finalOrigin !== null && !allow.has(finalOrigin)) {
        void response.body?.cancel();
        throw new CoreError("network_redirect", `the answer came from ${finalOrigin}, which is not allowed`);
      }
      return response;
    }) as typeof fetch,
    { redirect: "follow" },
  );
  return inner;
}

async function registerFileServer(): Promise<boolean> {
  if (!("serviceWorker" in navigator)) return false;
  try {
    await navigator.serviceWorker.register("/erase-sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller === null) {
      await new Promise<void>((resolve) => {
        const done = (): void => resolve();
        navigator.serviceWorker.addEventListener("controllerchange", done, { once: true });
        setTimeout(done, 3000);
      });
    }
    return navigator.serviceWorker.controller !== null;
  } catch {
    return false;
  }
}

/** Asks the browser not to evict the model and projects when disk is low. Safe to call more than once. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export interface WebPlatformOptions {
  /** Test seam. */
  fetch?: typeof fetch;
}

type SaveFilePicker = (options: {
  suggestedName: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<FileSystemFileHandle>;

function downloadWithLink(name: string, bytes: Uint8Array, mime: string): void {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The web platform: OPFS files, browser pickers, no keychain, no OAuth, no sidecar. */
export async function createWebPlatform(options: WebPlatformOptions = {}): Promise<Platform> {
  const files = createOpfsFiles(await openOpfsRoot());
  const secrets = memorySecrets();
  let wake: WakeLockSentinel | null = null;
  // Started at launch so the file server is ready long before the analysis needs the model.
  const fileServer = registerFileServer();
  const raw = (allowed: readonly Origin[]): Fetcher => browserFetcher(allowed, options.fetch);
  return {
    fetcher: (allowed, fetchOptions) => makeFetcher(raw(allowed), allowed, fetchOptions),
    secrets,
    files,
    pickArchive: (kind = "zip") => pickArchiveInBrowser(kind === "folder"),
    onArchiveDrop: (handler, onError) => listenForBrowserDrops(handler, onError),
    async saveFile(suggestedName, bytes, mime) {
      const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
      if (picker === undefined) {
        downloadWithLink(suggestedName, bytes, mime);
        return "saved";
      }
      const dot = suggestedName.lastIndexOf(".");
      try {
        const handle = await picker({
          suggestedName,
          ...(dot === -1 ? {} : { types: [{ description: mime, accept: { [mime]: [suggestedName.slice(dot)] } }] }),
        });
        const writable = await handle.createWritable();
        await writable.write(bytes.slice());
        await writable.close();
        return "saved";
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
        throw error;
      }
    },
    async notify(title, body) {
      if (typeof Notification === "undefined") return;
      // Asked only here, the first time something wants to notify (never on load).
      let permission = Notification.permission;
      if (permission === "default") permission = await Notification.requestPermission();
      if (permission === "granted") new Notification(title, { body });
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
      window.open(url, "_blank", "noopener,noreferrer");
    },
    async modelBaseUrl() {
      void requestPersistence();
      if (!(await fileServer)) return null;
      // A path, not a full URL: transformers.js only looks for the tokenizer next to the model when the local path is not http(s).
      return `${FILES_URL_PREFIX}models/`;
    },
    wasmPath: "/ort/",
    // No `oauth` (a page cannot listen on a loopback port) and no `sidecar` (no Node): the delete card says "desktop app only".
    appInfo: { version: "0.1.0", os: "web" },
  };
}
