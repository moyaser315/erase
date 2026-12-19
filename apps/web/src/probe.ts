import { downloadModel, runAnalysis, type Platform, type Services } from "@erase/ui";

// Facts about the page that decide embedding speed, for tests and for "is this build isolated?" checks.
// `window.__eraseProbe()` returns them; nothing is sent anywhere.

function workerFacts(): Promise<{ crossOriginIsolated: boolean; sab: boolean }> {
  return new Promise((resolve) => {
    const source = `self.postMessage({ crossOriginIsolated: self.crossOriginIsolated, sab: typeof SharedArrayBuffer !== "undefined" });`;
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const worker = new Worker(url);
    const done = (value: { crossOriginIsolated: boolean; sab: boolean }): void => {
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    worker.onmessage = (e) => done(e.data as { crossOriginIsolated: boolean; sab: boolean });
    worker.onerror = () => done({ crossOriginIsolated: false, sab: false });
  });
}

export interface Probe {
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  worker: { crossOriginIsolated: boolean; sab: boolean };
  cores: number;
  persisted: boolean;
  serviceWorkerControlled: boolean;
  opfs: boolean;
  os: string;
}

export function exposeProbe(platform: Platform, services: Services): void {
  const probe = async (): Promise<Probe> => ({
    crossOriginIsolated: typeof crossOriginIsolated === "boolean" && crossOriginIsolated,
    sharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
    worker: await workerFacts(),
    cores: navigator.hardwareConcurrency,
    persisted: await navigator.storage.persisted().catch(() => false),
    serviceWorkerControlled: navigator.serviceWorker?.controller != null,
    opfs: typeof navigator.storage?.getDirectory === "function",
    os: platform.appInfo.os,
  });
  Object.assign(window, {
    __eraseProbe: probe,
    __eraseServices: services,
    // Until onboarding runs the model step on the web platform.
    __eraseRunAnalysis: () => runAnalysis(services).then(() => "ok", (e: unknown) => `${(e as Error).name} ${(e as { code?: string }).code} ${(e as Error).message}`),
    __eraseDownloadModel: (baseUrl?: string) => downloadModel(platform, baseUrl === undefined ? {} : { baseUrl }),
  });
}
