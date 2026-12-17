// The one place that touches playwright-core's internal registry (browser lookup and download). It is only used for
// "is Chrome / Chromium installed" and the one-time Chromium download the user asks for.
import * as core from "playwright-core/lib/coreBundle";

interface Executable {
  executablePath(sdkLanguage?: string): string | undefined;
}
interface Registry {
  findExecutable(name: string): Executable | undefined;
  install(executables: Executable[], options?: { force?: boolean }): Promise<void>;
}

const registry = (): Registry => (core as unknown as { registry: { registry: Registry } }).registry.registry;

export function browserPath(name: "chrome" | "chromium"): string | undefined {
  try {
    return registry().findExecutable(name)?.executablePath("javascript") ?? undefined;
  } catch {
    return undefined;
  }
}

/** Downloads Playwright's Chromium (about 150 MB). Progress arrives through `globalThis.__eraseDownloadProgress`. */
export async function installChromium(onProgress: (done: number, total: number) => void): Promise<void> {
  const g = globalThis as { __eraseDownloadProgress?: (done: number, total: number) => void };
  g.__eraseDownloadProgress = onProgress;
  try {
    const exe = registry().findExecutable("chromium");
    if (!exe) throw new Error("chromium is not known to this Playwright version");
    await registry().install([exe]);
  } finally {
    delete g.__eraseDownloadProgress;
  }
}
