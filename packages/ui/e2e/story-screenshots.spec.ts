import { expect, test, type Page } from "@playwright/test";

// Writes the story screen as PNGs to e2e/screenshots/story/ for looking at (light and dark, ?fixture=full).
//   SCREENSHOTS=1 pnpm exec playwright test story-screenshots
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");

const NAMES = ["Programming", "Football", "Design and product", "الحياة اليومية", "Ana w el 7ayah", "Business", "Music", "News", "Travel", "Food"];

/** Replaces the cluster topics by fake AI topics and labels (names, relevance) the way the AI setup would. */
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
    services.app.setState({ project: { ...project, llm_focus: "AI and software", taxonomy: { categories: cats, groups: [], provider: "fake@local", model: "fake" }, labels } });
  }, NAMES);
}

for (const scheme of ["light", "dark"] as const) {
  test(`story screenshots ${scheme}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1280, height: 5200 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/?fixture=full");
    await page.getByTestId("nav-story").click();
    await expect(page.getByTestId("chart-eras")).toBeVisible({ timeout: 90_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `e2e/screenshots/story/clusters-${scheme}.png`, fullPage: true });
    await addFakeLabels(page);
    await expect(page.getByTestId("chart-focus")).toBeVisible();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `e2e/screenshots/story/ai-${scheme}.png`, fullPage: true });
    await page.setViewportSize({ width: 980, height: 5600 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `e2e/screenshots/story/ai-${scheme}-980.png`, fullPage: true });
    expect(errors).toEqual([]);
    void info;
  });
}
