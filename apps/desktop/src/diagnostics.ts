import { loadDemoArchive, runAnalysis, summarizePick, type ArchivePick, type Platform, type Services } from "@erase/ui";

const WORKER_PROBE = `self.postMessage({ crossOriginIsolated: self.crossOriginIsolated, secure: self.isSecureContext, sab: typeof SharedArrayBuffer !== "undefined", cores: navigator.hardwareConcurrency });`;

function probeWorker(): Promise<unknown> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([WORKER_PROBE], { type: "text/javascript" }));
    const worker = new Worker(url);
    worker.onmessage = (e) => {
      resolve(e.data);
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    worker.onerror = (e) => resolve({ error: e.message });
  });
}

function canMakeSharedBuffer(): boolean {
  try {
    return new SharedArrayBuffer(8).byteLength === 8;
  } catch {
    return false;
  }
}

/**
 * Writes facts about the webview to `diagnostics.json` in the app data folder, so a build can be checked
 * without opening dev tools (most importantly `crossOriginIsolated`, which decides embedding speed).
 */
export async function writeDiagnostics(platform: Platform): Promise<void> {
  const info = {
    time: new Date().toISOString(),
    version: platform.appInfo.version,
    os: platform.appInfo.os,
    crossOriginIsolated: typeof crossOriginIsolated === "boolean" ? crossOriginIsolated : null,
    isSecureContext,
    sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
    canConstructSharedArrayBuffer: canMakeSharedBuffer(),
    worker: await probeWorker(),
    hardwareConcurrency: navigator.hardwareConcurrency,
    origin: location.origin,
    userAgent: navigator.userAgent,
  };
  try {
    await platform.files.writeText("diagnostics.json", JSON.stringify(info, null, 2), { atomic: true });
  } catch {
    // diagnostics are best effort
  }
}

type Check = Record<string, unknown>;

function waitFor<T>(register: (resolve: (value: T) => void) => () => void, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve) => {
    let off = (): void => {};
    const timer = setTimeout(() => {
      off();
      resolve("timeout");
    }, ms);
    off = register((value) => {
      clearTimeout(timer);
      off();
      resolve(value);
    });
  });
}

/** Starts the packaged sidecar, says hello, expects `ready`, then asks it to quit and waits for the exit. */
async function checkSidecar(platform: Platform): Promise<Check> {
  if (platform.sidecar === undefined) return { ok: false, error: "no sidecar on this platform" };
  const started = performance.now();
  try {
    const handle = await platform.sidecar.start("deleter-browser");
    const ready = waitFor<unknown>((resolve) => handle.onEvent((e) => (e as { type?: string }).type === "ready" && resolve(e)), 15_000);
    const exited = waitFor<number | null>((resolve) => handle.onExit(resolve), 15_000);
    await handle.send({ type: "hello", protocol: 1 });
    const event = await ready;
    await handle.stop();
    const code = await exited;
    return { ok: event !== "timeout", ready: event, exitCode: code, ms: Math.round(performance.now() - started) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Writes, reads and deletes a throwaway keychain entry. The value never appears in the result. */
async function checkKeychain(platform: Platform): Promise<Check> {
  const name = "erase-selftest";
  try {
    await platform.secrets.set(name, "selftest-value");
    const back = await platform.secrets.get(name);
    await platform.secrets.delete(name);
    const after = await platform.secrets.get(name);
    return { ok: back === "selftest-value" && after === null, readBack: back === "selftest-value", goneAfterDelete: after === null };
  } catch (error) {
    await platform.secrets.delete(name).catch(() => {});
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** A folder archive from `selftest-archive/data/*.js` in the data folder (a copy of a synthetic fixture), or the demo. */
async function selfTestArchive(platform: Platform): Promise<{ pick: ArchivePick; source: string }> {
  const entries = await platform.files.list("selftest-archive/data");
  if (entries.length === 0) return { pick: await loadDemoArchive(), source: "demo" };
  const files = new Map<string, string | Uint8Array>();
  for (const entry of entries) {
    if (entry.isDir) continue;
    const bytes = await platform.files.readBytes(`selftest-archive/data/${entry.name}`);
    if (bytes !== null) files.set(`data/${entry.name}`, bytes);
  }
  return { pick: { kind: "folder", name: "selftest-archive", files }, source: "selftest-archive" };
}

/**
 * Build check: when `selftest.request` exists in the app data folder, runs the checks and writes `selftest.json`:
 * the welcome screen is on screen, the page is cross-origin isolated, the keychain round-trips, the packaged
 * sidecar answers `hello`, and the real analysis runs (model from the data folder, threaded wasm) on the demo
 * archive, or on `selftest-archive/` when present.
 */
export async function runSelfTestIfRequested(services: Services): Promise<void> {
  const { platform } = services;
  if (!(await platform.files.exists("selftest.request"))) return;
  await platform.files.remove("selftest.request");
  const result: Record<string, unknown> = { time: new Date().toISOString() };
  const save = (): Promise<void> => platform.files.writeText("selftest.json", JSON.stringify(result, null, 2));
  await new Promise((r) => setTimeout(r, 1500)); // let the first screen settle
  result.welcome = {
    textLength: document.body.innerText.trim().length, // length only: screen text is never recorded
    rendered: document.getElementById("root")?.childElementCount ? true : false,
    dir: document.documentElement.dir || "ltr",
  };
  result.crossOriginIsolated = typeof crossOriginIsolated === "boolean" ? crossOriginIsolated : null;
  result.api = { saveFile: typeof platform.saveFile, revealPath: typeof platform.revealPath, sidecar: platform.sidecar !== undefined };
  await save();
  result.keychain = await checkKeychain(platform);
  await save();
  result.sidecar = await checkSidecar(platform);
  await save();

  const started = performance.now();
  const stages: Record<string, number> = {};
  try {
    const { pick, source } = await selfTestArchive(platform);
    const summary = await summarizePick(services, pick);
    await services.app.getState().startAccount(summary, pick);
    const analysis = await runAnalysis(services, {
      onProgress: (event) => {
        const key = event.stage === "model" && "progress" in event ? `model:${event.progress.status}` : event.stage;
        stages[key] ??= Math.round(performance.now() - started);
      },
    });
    result.analysis = { ok: analysis !== null, source, posts: analysis?.archive.posts.length ?? 0, ms: Math.round(performance.now() - started), stages };
  } catch (error) {
    result.analysis = {
      ok: false,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      code: (error as { code?: string }).code,
      ms: Math.round(performance.now() - started),
      stages,
    };
  }
  await save();
}
