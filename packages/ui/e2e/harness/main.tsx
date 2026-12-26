import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { fetcherFrom } from "@erase/core";
import type { WorkerLike } from "../../src/worker/bridge.ts";
import "../../dev/dev.css";
import { App, createCoreWorker, createServices, makeFetcher, memoryPlatform, runAnalysis } from "../../src/index.ts";
import type { OAuthListener, Platform } from "../../src/platform/types.ts";

// The e2e harness entry. Like the dev entry, plus:
//  - the analysis worker has the host proxy, so the AI labeling reaches (the test's fake) Ollama;
//  - the fetcher may reach any origin the app asks for: the tests intercept every request with `page.route`
//    and abort whatever they do not fake, so nothing leaves the machine;
//  - a fake sign-in listener (`window.__approve(url)` delivers the redirect X would send);
//  - the platform's files and secrets survive a reload (sessionStorage), so "close and open again" can be tested.
const STORE = "erase-e2e-platform";

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function base64ToBytes(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

const oauthState: { deliver: ((url: string) => void) | null } = { deliver: null };
const oauth: OAuthListener = {
  async start(options) {
    oauthState.deliver = options.onUrl;
    return { port: options.ports[0]! };
  },
  async cancel() {
    oauthState.deliver = null;
  },
};

async function main(): Promise<void> {
  const base = memoryPlatform();
  const raw = fetcherFrom(window.fetch.bind(window));
  const platform: Platform = Object.assign(base, { oauth, fetcher: ((allowed, options) => makeFetcher(raw, allowed, options)) as Platform["fetcher"] });
  window.open = () => null;

  const saved = sessionStorage.getItem(STORE);
  if (saved !== null) {
    const parsed = JSON.parse(saved) as { files: Record<string, string>; secrets: Record<string, string> };
    for (const [path, text] of Object.entries(parsed.files)) base.memory.files.set(path, base64ToBytes(text));
    for (const [name, value] of Object.entries(parsed.secrets)) base.memory.secrets.set(name, value);
  }
  const flush = (): void => {
    const files: Record<string, string> = {};
    for (const [path, bytes] of base.memory.files) files[path] = bytesToBase64(bytes);
    sessionStorage.setItem(STORE, JSON.stringify({ files, secrets: Object.fromEntries(base.memory.secrets) }));
  };
  window.addEventListener("pagehide", flush);

  const services = createServices(platform, {
    saveDelayMs: 100,
    coreWorker: () =>
      createCoreWorker(() => new Worker(new URL("../../src/features/ai/testing/hosted-analysis.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike),
  });
  Object.assign(window, {
    __erase: { services, platform, runAnalysis: () => runAnalysis(services) },
    __flush: flush,
    __approve: (authorizeUrl: string) => {
      const state = new URL(authorizeUrl).searchParams.get("state");
      oauthState.deliver?.(`http://127.0.0.1:53682/callback?code=the-code&state=${state}`);
    },
  });
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App platform={platform} services={services} />
    </StrictMode>,
  );
  if (saved !== null) {
    // A returning visit (after a reload): open the account's analysis again, like the dev entry does.
    const go = (): void => void runAnalysis(services).catch((e) => console.error("analysis failed", e));
    const unsubscribe = services.app.subscribe((state) => {
      if (state.account !== null && state.analysis === null) {
        unsubscribe();
        go();
      }
    });
    if (services.app.getState().account !== null) {
      unsubscribe();
      go();
    }
  }
}

void main();
