import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, createCoreWorker, createServices, memoryPlatform, runAnalysis, storeArchive, summarizeArchive, accountKey, writeProject, writeSummary, saveSettings } from "../src/index.ts";
import { newProject, DEFAULTS } from "@erase/core";
import { sourceRegistry } from "../src/sources/engine.ts";
import type { WorkerLike } from "../src/worker/bridge.ts";
import "./dev.css";

// Dev entry for the AI screens: like the main dev entry, but the worker can reach the network and the label cache
// through the host proxy, so a labeling run works against a fake Ollama (the screenshots mock localhost:11434).
//   ?analysis=0  skip the automatic analysis
const fixtures = import.meta.glob("../../../fixtures/synthetic/small/data/*.js", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const platform = memoryPlatform();
  const services = createServices(platform, {
    saveDelayMs: 300,
    coreWorker: () =>
      createCoreWorker(() => new Worker(new URL("../src/features/ai/testing/hosted-analysis.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike),
  });
  const files = new Map<string, string>();
  for (const [path, text] of Object.entries(fixtures)) files.set(`data/${path.split("/").pop()!}`, text);
  const summary = summarizeArchive(await sourceRegistry.parse(files));
  const key = accountKey(summary.sourceId, summary.accountId);
  await storeArchive(platform.files, key, { kind: "folder", name: "small", files });
  await writeSummary(platform.files, summary);
  await writeProject(platform.files, key, newProject({ k: DEFAULTS.k_default, account_id: summary.accountId, username: summary.handle, fingerprint: summary.fingerprint, post_count: summary.postCount }));
  await saveSettings(platform.files, { version: 1, lastAccountKey: key });
  (window as unknown as Record<string, unknown>).__erase = { services, platform, runAnalysis: () => runAnalysis(services) };
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App platform={platform} services={services} />
    </StrictMode>,
  );
  if (params.get("analysis") !== "0") {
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
