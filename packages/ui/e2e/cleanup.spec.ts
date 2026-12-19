import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

// Screenshots of the Clean up screen in light and dark (run with SCREENSHOTS=1), plus one real-browser check.
const OUT = join(import.meta.dirname, "screenshots", "cleanup");

async function openWithRemovals(page: import("@playwright/test").Page): Promise<void> {
  await page.goto("/?fixture=small");
  await page.getByTestId("nav-story").waitFor();
  // Wait for the analysis, then mark the two largest topics for removal.
  await page.waitForFunction(() => (window as unknown as { __erase: { services: { app: { getState(): { analysis: unknown } } } } }).__erase.services.app.getState().analysis !== null, null, { timeout: 45_000 });
  await page.evaluate(() => {
    const app = (window as unknown as { __erase: { services: { app: { getState(): { analysis: { categorization: { sizes: number[] } }; updateProject(label: string | null, f: (d: Record<string, Record<string, string>>) => void): void } } } } }).__erase.services.app.getState();
    const order = app.analysis.categorization.sizes.map((n, i) => [i, n] as const).sort((a, b) => b[1] - a[1]);
    app.updateProject(null, (d) => {
      for (const [id] of order.slice(0, 2)) d.category_marks![String(id)] = "delete";
    });
  });
  await page.getByTestId("nav-cleanup").click();
  await page.getByTestId("cleanup-summary").waitFor();
}

test.describe("clean up", () => {
  test("shows the summary, the preview and the exports", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openWithRemovals(page);
    await expect(page.getByTestId("removal-counter")).toContainText("Removing");
    await expect(page.getByTestId("cleanup-preview")).toBeVisible();
    await expect(page.getByTestId("export-csv")).toBeVisible();
  });

  test("screenshots", async ({ page }) => {
    test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 3400 });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await openWithRemovals(page);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(OUT, `cleanup-${scheme}.png`), fullPage: true });
    }
  });
});
