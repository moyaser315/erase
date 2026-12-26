import { chromium, type FullConfig } from "@playwright/test";

// The dev server compiles and pre-bundles on the first page load, which can reload the page mid-test. Load the app
// once, through to a finished analysis, before any test runs, so the first tests start on a warm server.
export default async function warmUp(config: FullConfig): Promise<void> {
  const use = config.projects[0]?.use ?? {};
  const browser = await chromium.launch(use.launchOptions ?? {});
  try {
    const page = await browser.newPage();
    // A cold server can take well over 30 seconds for the first load.
    await page.goto(`${use.baseURL}/?fixture=small`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await page.waitForFunction(
      () => (window as unknown as { __erase?: { services: { app: { getState(): { analysis: unknown } } } } }).__erase?.services.app.getState().analysis != null,
      undefined,
      { timeout: 120_000 },
    );
  } finally {
    await browser.close();
  }
}
