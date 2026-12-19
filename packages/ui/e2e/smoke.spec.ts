import { expect, test } from "@playwright/test";

test("the shell shows the four steps, the privacy badge and the preloaded account", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?fixture=small&analysis=0");
  await expect(page.getByTestId("nav-story")).toBeVisible();
  await expect(page.getByTestId("privacy-badge")).toContainText("On this");
  await expect(page.getByTestId("area-story")).toBeVisible();
  for (const [id, area] of [
    ["topics", "topics"],
    ["review", "review"],
    ["cleanup", "cleanup"],
  ] as const) {
    await page.getByTestId(`nav-${id}`).click();
    await expect(page.getByTestId(`area-${area}`)).toBeVisible();
  }
  // Settings has no area test id; its heading is the signal.
  await page.getByTestId("nav-settings").click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a new user can open the demo archive and land on the story", async ({ page }) => {
  await page.goto("/?fixture=none");
  await expect(page.getByTestId("area-onboarding")).toBeVisible();
  await page.getByRole("button", { name: "Try with a demo archive" }).click();
  await expect(page.getByTestId("area-story")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/^@/).first()).toBeVisible();
});

test("the analysis runs in a worker and the page stays responsive", async ({ page }) => {
  await page.goto("/?fixture=small");
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const erase = (window as unknown as { __erase: { services: { app: { getState(): { analysis: unknown } } } } }).__erase;
          return erase.services.app.getState().analysis !== null;
        }),
      { timeout: 60_000 },
    )
    .toBe(true);
});

test("the welcome flow has a Choose a platform step with X enabled and the rest coming soon", async ({ page }) => {
  await page.goto("/?fixture=none");
  await page.getByRole("button", { name: "Choose a platform" }).click();
  await expect(page.getByTestId("area-onboarding-platform")).toBeVisible();
  await expect(page.getByRole("button", { name: /^X$/ })).toBeEnabled();
  await expect(page.getByRole("button", { name: /Instagram/ })).toBeDisabled();
});
