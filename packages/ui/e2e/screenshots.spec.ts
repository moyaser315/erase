import { test } from "@playwright/test";

// Not an assertion test: writes screenshots to test-results/ for looking at (run with --grep screenshots).
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");
test("screenshots", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/?view=gallery");
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`gallery-${scheme}.png`), fullPage: true });
    await page.goto("/?fixture=small&analysis=0");
    await page.getByTestId("nav-story").waitFor();
    await page.screenshot({ path: info.outputPath(`shell-${scheme}.png`) });
  }
});
