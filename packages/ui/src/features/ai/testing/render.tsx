import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import type { MemoryPlatform } from "../../../platform/memory.ts";
import { PlatformProvider } from "../../../platform/context.tsx";
import { ServicesProvider, type Services } from "../../../state/services.tsx";
import { sourceRegistry } from "../../../sources/engine.ts";
import { Toaster } from "../../../components/index.ts";
import { syntheticPick } from "./fake-llm.ts";

/** Renders `ui` inside the providers the app gives it. */
export function renderInApp(ui: ReactNode, services: Services, platform: MemoryPlatform, path = "/") {
  return render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <MemoryRouter initialEntries={[path]}>
          {ui}
          <Toaster />
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
}

/**
 * Opens the synthetic archive and gives the store its analysis without reading the stored copy back
 * (jsdom's byte arrays are a different realm from the worker's): the worker analyzes the text files directly.
 */
export async function openWithAnalysis(services: Services): Promise<void> {
  const pick = syntheticPick("small");
  const { summarizeArchive } = await import("../../../state/summary.ts");
  const summary = summarizeArchive(await sourceRegistry.parse(pick.files));
  await services.app.getState().startAccount(summary, pick);
  const analysis = await services.coreWorker().analyze(pick.files, { k: 8 });
  services.app.getState().setAnalysis(analysis);
}
