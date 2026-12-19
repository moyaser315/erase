import { expect, test, type Page } from "@playwright/test";

type Erase = {
  services: {
    app: {
      getState(): {
        analysis: { archive: { posts: Array<{ id: string; lang_class: string }> } } | null;
        project: { post_marks: Record<string, string> } | null;
        updateProject(label: string | null, fn: (d: Record<string, unknown>) => void): void;
      };
    };
  };
};

async function waitForAnalysis(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __erase: Erase }).__erase.services.app.getState().analysis !== null), { timeout: 60_000 })
    .toBe(true);
}

/** Gives about every third post an AI label the review screen will want to look at (made-up data only). */
async function addAiTopics(page: Page): Promise<number> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __erase: Erase }).__erase.services.app.getState().analysis !== null), { timeout: 60_000 })
    .toBe(true);
  return page.evaluate(() => {
    const app = (window as unknown as { __erase: Erase }).__erase.services.app.getState();
    const posts = app.analysis!.archive.posts.filter((p) => p.lang_class !== "none");
    const labels: Record<string, unknown> = Object.create(null);
    let n = 0;
    posts.forEach((p, i) => {
      const reason = i % 3;
      labels[p.id] = {
        categories: reason === 0 ? ["Tech", "Football"] : ["Tech"],
        has_topic: true,
        relevance: reason === 1 ? "borderline" : "keep",
        confidence: reason === 2 ? "low" : "high",
        source: "llm",
        error: null,
      };
      n++;
    });
    app.updateProject(null, (d) => {
      d.taxonomy = {
        categories: [
          { name: "Tech", description: "", group_ids: [], builtin: false },
          { name: "Football", description: "", group_ids: [], builtin: false },
        ],
        groups: [],
        provider: "test",
        model: "test",
      };
      d.labels = labels;
      d.llm_category_marks = Object.assign(Object.create(null), { Tech: "keep", Football: "delete" });
    });
    return n;
  });
}

test("review: decide with keys, undo, finish, and the badge follows", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?fixture=small");
  await addAiTopics(page);
  await page.getByTestId("nav-review").click();
  const progress = page.getByTestId("review-progress");
  await expect(progress).toContainText("1 of");
  await expect(page.getByTestId("review-card")).toBeVisible();
  const total = Number((await progress.innerText()).split(" of ")[1]!.replace(/,/g, ""));
  expect(total).toBeGreaterThan(3);

  await page.keyboard.press("ArrowLeft");
  await expect(progress).toContainText("2 of");
  await page.keyboard.press("ArrowRight");
  await expect(progress).toContainText("3 of");
  await page.keyboard.press("u");
  await expect(progress).toContainText("2 of");
  await page.getByTestId("review-skip").click();
  await expect(progress).toContainText("2 of");

  // Decide everything that is left, then skipped posts, then reach the end.
  for (let i = 0; i < total + 5; i++) {
    if (await page.getByText("All reviewed").isVisible()) break;
    if (await page.getByRole("button", { name: "Review skipped posts" }).isVisible()) await page.getByRole("button", { name: "Review skipped posts" }).click();
    else await page.keyboard.press("ArrowRight");
  }
  await expect(page.getByText("All reviewed")).toBeVisible();
  await page.getByRole("button", { name: "Go to Clean up" }).click();
  await expect(page.getByTestId("area-cleanup")).toBeVisible();
  expect(errors).toEqual([]);
});

test("review: explains itself before topics exist", async ({ page }) => {
  await page.goto("/?fixture=small");
  await waitForAnalysis(page);
  await page.getByTestId("nav-review").click();
  await expect(page.getByText("Pick topics to delete first")).toBeVisible();
  await page.getByRole("button", { name: "Go to Topics" }).click();
  await expect(page.getByTestId("area-topics")).toBeVisible();
});

test("screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/?fixture=small");
    await waitForAnalysis(page);
    await page.getByTestId("nav-review").click();
    await expect(page.getByText("Pick topics to delete first")).toBeVisible();
    await page.screenshot({ path: `e2e/screenshots/review/empty-${scheme}.png` });
    await page.goto("/?fixture=small");
    await addAiTopics(page);
    await page.getByTestId("nav-review").click();
    await expect(page.getByTestId("review-card")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `e2e/screenshots/review/card-${scheme}.png` });
    // An Arabic post, if the fixture has one.
    for (let i = 0; i < 40; i++) {
      if ((await page.getByTestId("post-text").getAttribute("dir")) === "rtl") break;
      await page.keyboard.press("s");
    }
    await page.screenshot({ path: `e2e/screenshots/review/arabic-${scheme}.png` });
    await page.evaluate(() => {
      const app = (window as unknown as { __erase: Erase }).__erase.services.app.getState();
      const ids = app.analysis!.archive.posts.map((p) => p.id);
      app.updateProject(null, (d) => {
        d.post_marks = Object.assign(Object.create(null), Object.fromEntries(ids.map((id, i) => [id, i % 2 ? "keep" : "delete"])));
      });
    });
    await expect(page.getByText("All reviewed")).toBeVisible();
    await page.screenshot({ path: `e2e/screenshots/review/done-${scheme}.png` });
  }
});
