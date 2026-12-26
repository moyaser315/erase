import { expect, test, type Page } from "@playwright/test";

// Writes the profile screen as PNGs to e2e/screenshots/profile/ (light and dark, ?fixture=full).
//   SCREENSHOTS=1 pnpm exec playwright test profile-screenshots
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");

const NAMES = ["Programming", "Football", "Design and product", "الحياة اليومية", "Ana w el 7ayah", "Business", "Faith and religion", "News", "Travel", "Food"];

async function addFakeLabels(page: Page): Promise<void> {
  await page.evaluate((names) => {
    const { services } = (window as unknown as { __erase: { services: { app: { getState(): any; setState(s: unknown): void } } } }).__erase;
    const state = services.app.getState();
    const analysis = state.analysis;
    const project = state.project;
    const cats = names.map((name: string) => ({ name, description: name, group_ids: [], builtin: false }));
    cats.push({ name: "No topic", description: "", group_ids: [], builtin: true });
    const labels: Record<string, unknown> = {};
    const relevance = ["keep", "borderline", "off_topic"];
    analysis.archive.posts.forEach((p: { id: string }, i: number) => {
      const c = analysis.categorization.primary[i];
      const name = c < 0 ? "No topic" : names[c % names.length];
      labels[p.id] = { categories: [name], has_topic: c >= 0, relevance: relevance[(i * 7) % 5 < 2 ? 0 : (i * 7) % 5 < 4 ? 2 : 1], confidence: "high", source: "llm", error: null };
    });
    services.app.setState({ project: { ...project, llm_focus: "AI and software", llm_category_marks: { Business: "delete" }, taxonomy: { categories: cats, groups: [], provider: "fake@local", model: "fake" }, labels } });
  }, NAMES);
}

for (const scheme of ["light", "dark"] as const) {
  test(`profile screenshots ${scheme}`, async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/?fixture=full");
    await page.getByTestId("nav-story").click();
    await expect(page.getByTestId("chart-eras")).toBeVisible({ timeout: 120_000 });
    await addFakeLabels(page);
    await page.evaluate(() => (window.location.hash = "#/profile"));
    await expect(page.getByTestId("profile-review")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("about-text").fill("I'm a product designer in Cairo. I write in Arabic and English. Keep answers short.");
    await page.waitForTimeout(600);
    await page.screenshot({ path: `e2e/screenshots/profile/profile-${scheme}-1440x900.png` });
    await page.getByTestId("sensitive-toggle").click();
    await page.getByTestId("profile-section-sensitive").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `e2e/screenshots/profile/profile-${scheme}-sensitive-1440x900.png` });
    await page.setViewportSize({ width: 980, height: 640 });
    await page.evaluate(() => document.querySelectorAll("main, body, html").forEach((e) => (e.scrollTop = 0)));
    await page.waitForTimeout(400);
    await page.screenshot({ path: `e2e/screenshots/profile/profile-${scheme}-980x640.png` });
    expect(errors).toEqual([]);
  });
}
