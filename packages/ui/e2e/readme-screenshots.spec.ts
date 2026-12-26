import { expect, test } from "@playwright/test";

// Writes the README screenshots to docs/images/ from the synthetic archive (?fixture=full), dark scheme.
//   SCREENSHOTS=1 pnpm exec playwright test readme-screenshots
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");

const OUT = "../../docs/images";

test("readme screenshots", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?fixture=full");

  await page.getByTestId("nav-story").click();
  await expect(page.getByTestId("chart-eras")).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/story.png` });

  await page.goto("/?fixture=full#/topics/0");
  await expect(page.getByTestId("post-list")).toBeVisible({ timeout: 120_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/topic.png` });

  await page.getByTestId("nav-cleanup").click();
  await expect(page.getByTestId("area-cleanup")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/cleanup.png` });

  expect(errors).toEqual([]);
});
