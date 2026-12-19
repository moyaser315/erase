import { test, expect } from "@playwright/test";
import type { Server } from "node:http";
import { FULL_ARCHIVE, MODEL_DIR, SHOTS, SMALL_ARCHIVE, blockExternal, downloadModelInPage, importFolder, startModelServer } from "./helpers.ts";
import { join } from "node:path";

test.describe("with the model", () => {
  test.skip(MODEL_DIR === null, "no local model copy (set ERASE_MODEL_DIR)");
  let server: Server;
  test.beforeAll(async () => {
    server = await startModelServer();
  });
  test.afterAll(() => void server?.close());

  // PERF=1 pnpm -F @erase/web test:e2e perf: analysis time of fixtures/synthetic/full in this browser.
  test("perf: analysis of the full synthetic archive", async ({ page }) => {
    test.skip(!process.env.PERF, "set PERF=1 to measure");
    test.setTimeout(600_000);
    await blockExternal(page);
    await page.goto("/");
    await downloadModelInPage(page);
    const cores = await page.evaluate(() => navigator.hardwareConcurrency);
    await page.getByRole("button", { name: "Open my archive" }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Choose a folder instead" }).click();
    await (await chooser).setFiles(FULL_ARCHIVE);
    await expect(page.getByTestId("confirm-card")).toBeVisible({ timeout: 120_000 });
    const started = Date.now();
    await page.getByRole("button", { name: "Yes, this is me" }).click();
    await expect(page.getByTestId("area-story")).toBeVisible({ timeout: 580_000 });
    console.log(`PERF full archive: ${((Date.now() - started) / 1000).toFixed(1)} s on ${cores} cores`);
  });

  // SCREENSHOTS=1: light and dark, to e2e/screenshots/.
  for (const scheme of ["light", "dark"] as const) {
    test(`screenshots ${scheme}`, async ({ page }) => {
      test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");
      test.setTimeout(300_000);
      await page.setViewportSize({ width: 1100, height: 760 });
      await page.emulateMedia({ colorScheme: scheme });
      await blockExternal(page);
      await page.goto("/");
      await expect(page.getByTestId("area-onboarding")).toBeVisible();
      await page.screenshot({ path: join(SHOTS, `1-welcome-${scheme}.png`) });
      await downloadModelInPage(page);
      await importFolder(page, SMALL_ARCHIVE);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: join(SHOTS, `2-story-${scheme}.png`) });
      await page.setViewportSize({ width: 390, height: 800 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(SHOTS, `3-story-phone-${scheme}.png`) });
    });
  }
});
