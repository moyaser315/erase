import { expect, test, type Page } from "@playwright/test";

// The topics flow in the dev entry: synthetic archive, fake embedder (topics are structurally right, not meaningful).
async function openTopics(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/?fixture=full#/topics");
  await expect(page.getByTestId("topic-tile").first()).toBeVisible({ timeout: 45_000 });
}

const removed = async (page: Page): Promise<number> => {
  const text = (await page.getByTestId("removal-counter").textContent()) ?? "";
  return Number(/Removing ([\d,]+) of/.exec(text)![1]!.replace(/,/g, ""));
};

test("open a topic, mark it for deletion, override one post, undo", async ({ page }) => {
  await openTopics(page);
  await expect(page.getByTestId("removal-counter")).toContainText("Removing 0 of");

  const tile = page.getByTestId("topic-tile").first();
  const name = await tile.getAttribute("data-topic-name");
  await tile.getByRole("link").click();
  await expect(page.getByTestId("topic-name")).toHaveText(name!);
  await expect(page.getByTestId("post-row").first()).toBeVisible();

  await page.getByRole("switch", { name: "Delete this topic" }).click();
  const all = await removed(page);
  expect(all).toBeGreaterThan(0);
  await expect(page.getByTestId("post-row").first()).toHaveAttribute("data-decision", "delete");

  // One post you want to keep.
  await page.getByTestId("post-row").first().getByRole("button", { name: "Keep", exact: true }).click();
  await expect(page.getByTestId("post-row").first()).toHaveAttribute("data-own", "true");
  expect(await removed(page)).toBe(all - 1);

  // Undo through the toast.
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => removed(page)).toBe(all);
});

test("renaming shows the rule and merge can be undone", async ({ page }) => {
  await openTopics(page);
  const count = await page.getByTestId("topic-tile").count();
  const first = page.getByTestId("topic-tile").first();
  await first.getByRole("button", { name: /More for/ }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByText(/Up to 60 characters on one line/)).toBeVisible();
  await page.getByLabel("New name").fill("Bad [name]");
  await expect(page.getByRole("alert")).toContainText("can't use");
  await page.getByLabel("New name").fill("الأهلي والكورة");
  await page.getByLabel("New name").press("Enter");
  await expect(page.getByTestId("topic-tile").first()).toHaveAttribute("data-topic-name", "الأهلي والكورة");

  await page.getByTestId("topic-tile").nth(1).getByRole("button", { name: /More for/ }).click();
  await page.getByRole("menuitem", { name: /Merge into/ }).click();
  await page.getByLabel("Merge into").selectOption({ index: 1 });
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(page.getByTestId("topic-tile")).toHaveCount(count - 1);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(page.getByTestId("topic-tile")).toHaveCount(count);
});

test("search every post and jump to the box with /", async ({ page }) => {
  await openTopics(page);
  await page.locator("body").press("/");
  await expect(page.getByLabel("Search every post")).toBeFocused();
  await page.getByLabel("Search every post").fill("the");
  await expect(page.getByTestId("search-count")).toContainText(/match/);
  await page.getByLabel("Search every post").press("Escape");
  await expect(page.getByTestId("topic-tile").first()).toBeVisible();
});

test.describe("screenshots", () => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");
  for (const scheme of ["light", "dark"] as const) {
    test(`topics ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openTopics(page);
      await page.getByRole("switch").nth(1).click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `e2e/screenshots/topics/grid-${scheme}.png` });
      await page.getByTestId("topic-tile").first().getByRole("link").click();
      await expect(page.getByTestId("post-row").first()).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `e2e/screenshots/topics/topic-${scheme}.png` });
      await page.goto("/?fixture=full#/topics");
      await page.getByLabel("Search every post").fill("exams");
      await page.waitForTimeout(500);
      await page.screenshot({ path: `e2e/screenshots/topics/search-${scheme}.png` });
    });
  }
});
