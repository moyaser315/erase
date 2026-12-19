import { expect, test } from "@playwright/test";

// The share card dialog in the real UI: open from Story, change design, save a PNG (download fallback).
test("share card dialog saves a PNG", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/?fixture=small");
  await page.getByTestId("nav-story").click();
  const share = page.getByTestId("share-story");
  await expect(share).toBeEnabled({ timeout: 45_000 });
  await share.click();
  await expect(page.getByTestId("share-card")).toBeVisible();
  await page.getByTestId("share-design-topics").click();
  await expect(page.getByTestId("share-card")).toHaveAttribute("data-design", "topics");
  await page.getByTestId("share-size-portrait").click();
  await expect(page.getByTestId("share-card")).toHaveAttribute("data-size", "portrait");
  await page.screenshot({ path: info.outputPath("share-dialog.png") });
  await page.getByTestId("share-save").click();
  await expect(page.getByTestId("share-card")).toBeHidden({ timeout: 30_000 });
  const saved = await page.evaluate(() => {
    const platform = (window as unknown as { __erase: { platform: { memory: { saved: Array<{ name: string; mime: string; bytes: Uint8Array }> } } } }).__erase.platform.memory;
    return platform.saved.map((f) => ({ name: f.name, mime: f.mime, head: [...f.bytes.subarray(0, 8)], size: f.bytes.length }));
  });
  expect(saved).toHaveLength(1);
  expect(saved[0]!.name).toBe("erase-topics-portrait.png");
  expect(saved[0]!.head).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(saved[0]!.size).toBeGreaterThan(5000);
});
