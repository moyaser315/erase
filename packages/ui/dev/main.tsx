import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  App,
  createFakeCoreWorker,
  createServices,
  memoryPlatform,
  runAnalysis,
  storeArchive,
  summarizeArchive,
  accountKey,
  writeProject,
  writeSummary,
  saveSettings,
} from "../src/index.ts";
import { newProject, DEFAULTS } from "@erase/core";
import { sourceRegistry } from "../src/sources/engine.ts";
import { Gallery } from "./gallery.tsx";
import "./dev.css";

// Dev entry: the whole UI in a normal browser with the in-memory platform, preloaded with a synthetic archive.
//   ?fixture=small|full   which synthetic archive to preload (default small)
//   ?fixture=none         start empty (the welcome screen)
//   ?analysis=0           skip the automatic analysis (hash-based fake embedder, no model needed)
// Fixtures are bundled at dev time only (they are made-up posts, never a real archive).
const fixtures = import.meta.glob("../../../fixtures/synthetic/*/data/*.js", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function fixtureFiles(name: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const [path, text] of Object.entries(fixtures)) {
    if (path.includes(`/synthetic/${name}/data/`)) map.set(`data/${path.split("/").pop()!}`, text);
  }
  return map;
}

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  if (params.get("view") === "gallery") {
    createRoot(document.getElementById("root")!).render(<Gallery />);
    return;
  }
  const fixture = params.get("fixture") ?? "small";
  const platform = memoryPlatform();
  const services = createServices(platform, { coreWorker: createFakeCoreWorker, saveDelayMs: 300 });
  if (fixture !== "none") {
    const files = fixtureFiles(fixture);
    if (files.size === 0) throw new Error(`no fixture named "${fixture}" (use small, full or none)`);
    const summary = summarizeArchive(await sourceRegistry.parse(files));
    await storeArchive(platform.files, accountKey(summary.sourceId, summary.accountId), { kind: "folder", name: fixture, files });
    await writeSummary(platform.files, summary);
    await writeProject(
      platform.files,
      accountKey(summary.sourceId, summary.accountId),
      newProject({
        k: DEFAULTS.k_default,
        account_id: summary.accountId,
        username: summary.handle,
        fingerprint: summary.fingerprint,
        post_count: summary.postCount,
      }),
    );
    await saveSettings(platform.files, { version: 1, lastAccountKey: accountKey(summary.sourceId, summary.accountId) });
  }
  (window as unknown as Record<string, unknown>).__erase = { services, platform, runAnalysis: () => runAnalysis(services) };
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App platform={platform} services={services} />
    </StrictMode>,
  );
  if (fixture !== "none" && params.get("analysis") !== "0") {
    // Once the account is open, run the analysis so screens have clusters and eras to show.
    const unsubscribe = services.app.subscribe((state) => {
      if (state.account !== null && state.analysis === null) {
        unsubscribe();
        void runAnalysis(services).catch((e) => console.error("analysis failed", e));
      }
    });
    if (services.app.getState().account !== null) {
      unsubscribe();
      void runAnalysis(services).catch((e) => console.error("analysis failed", e));
    }
  }
}

void main();
