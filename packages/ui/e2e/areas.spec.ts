import { expect, test, type Page } from "@playwright/test";

// Checks for pieces that moved between areas: the delete section inside Clean up, the X account panel in Settings,
// and the sidebar removal counter agreeing with the Clean up summary.
async function ready(page: Page): Promise<void> {
  await page.goto("/?fixture=small");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __erase: { services: { app: { getState(): { analysis: unknown } } } } }).__erase.services.app.getState().analysis !== null), { timeout: 60_000 })
    .toBe(true);
}

test("Clean up with nothing marked: the delete section explains instead of offering to delete", async ({ page }) => {
  await ready(page);
  await page.getByTestId("nav-cleanup").click();
  await expect(page.getByTestId("cleanup-summary")).toBeVisible();
  await expect(page.getByTestId("cleanup-delete")).toBeVisible();
  await expect(page.getByTestId("cleanup-delete")).toContainText("Nothing is marked for removal yet");
  await expect(page.getByTestId("method-api-choose")).toHaveCount(0);
});

test("Settings has the X account panel (connect wizard when not signed in)", async ({ page }) => {
  await ready(page);
  await page.getByTestId("nav-settings").click();
  await expect(page.getByTestId("api-wizard")).toBeVisible();
  await expect(page.getByTestId("account-placeholder")).toHaveCount(0);
});

test("the sidebar counter and the Clean up summary agree after marking a topic", async ({ page }) => {
  await ready(page);
  await page.getByTestId("nav-topics").click();
  await page.getByTestId("topic-tile").first().getByRole("link").click();
  await page.getByRole("switch", { name: "Delete this topic" }).click();
  const counter = page.getByTestId("removal-counter");
  await expect(counter).not.toContainText("Removing 0 of");
  const shown = Number(/Removing ([\d,]+) of/.exec(await counter.innerText())![1]!.replace(/,/g, ""));
  await page.getByTestId("nav-cleanup").click();
  await expect(page.getByTestId("cleanup-summary")).toBeVisible();
  let total = 0;
  for (const kind of ["post", "reply", "repost"]) total += Number((await page.getByTestId(`kind-${kind}-remove`).innerText()).replace(/,/g, ""));
  expect(total).toBe(shown);
});

test("only the content scrolls: no screen makes the window taller than the app", async ({ page }) => {
  await ready(page);
  for (const area of ["story", "topics", "review", "cleanup", "settings"]) {
    await page.getByTestId(`nav-${area}`).click();
    // Scroll the content to the end, where hidden inputs and menus sit, then measure the page itself.
    await page.locator("main#main").evaluate((main) => main.scrollTo(0, main.scrollHeight));
    const sizes = await page.evaluate(() => ({ page: document.scrollingElement!.scrollHeight, window: window.innerHeight }));
    expect(sizes.page, `${area}: the page is taller than the window`).toBeLessThanOrEqual(sizes.window);
  }
});
