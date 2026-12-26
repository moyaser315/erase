import { expect, test, type Page } from "@playwright/test";
import { scan, type Finding } from "./support/a11y.ts";

// Accessibility scan of every screen in light and dark. With `@axe-core/playwright` installed it runs axe (serious and
// critical results); without it, a built-in audit (names, structure, contrast). Contrast findings are reported but do not
// fail the run; other serious and critical findings do; moderate ones are only reported.
const SCREENS: Array<{ name: string; owner: string; open(page: Page): Promise<void> }> = [
  { name: "welcome", owner: "onboarding", open: async (p) => { await p.goto("/?fixture=none"); await p.getByTestId("area-onboarding").waitFor(); } },
  { name: "open-archive", owner: "onboarding", open: async (p) => { await p.goto("/?fixture=none#/welcome/archive"); await p.getByTestId("area-onboarding-archive").waitFor(); } },
  { name: "choose-platform", owner: "onboarding", open: async (p) => { await p.goto("/?fixture=none"); await p.getByRole("button", { name: "Choose a platform" }).click(); await p.getByTestId("area-onboarding-platform").waitFor(); } },
  { name: "story", owner: "story", open: async (p) => { await ready(p); await p.getByTestId("area-story").waitFor(); } },
  { name: "topics", owner: "topics", open: async (p) => { await ready(p); await p.getByTestId("nav-topics").click(); await p.getByTestId("topic-tile").first().waitFor(); } },
  { name: "topic", owner: "topics", open: async (p) => { await ready(p); await p.getByTestId("nav-topics").click(); await p.getByTestId("topic-tile").first().getByRole("link").click(); await p.getByTestId("post-row").first().waitFor(); } },
  { name: "review", owner: "review", open: async (p) => { await ready(p); await p.getByTestId("nav-review").click(); await p.getByTestId("area-review").waitFor(); } },
  { name: "cleanup", owner: "cleanup", open: async (p) => { await ready(p); await p.getByTestId("nav-cleanup").click(); await p.getByTestId("cleanup-summary").waitFor(); } },
  { name: "settings", owner: "settings", open: async (p) => { await ready(p); await p.getByTestId("nav-settings").click(); await p.getByRole("heading", { name: "Settings", level: 1 }).waitFor(); } },
];

async function ready(page: Page): Promise<void> {
  await page.goto("/?fixture=small");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __erase: { services: { app: { getState(): { analysis: unknown } } } } }).__erase.services.app.getState().analysis !== null), { timeout: 60_000 }).toBe(true);
}

const report: string[] = [];
test.afterAll(() => {
  if (report.length > 0) console.log(`\nAccessibility findings (${report.length}):\n${report.join("\n")}`);
});

for (const scheme of ["light", "dark"] as const) {
  for (const screen of SCREENS) {
    test(`a11y: ${screen.name} (${scheme})`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await screen.open(page);
      await page.waitForTimeout(300); // let entry animations settle before measuring contrast
      const { engine, findings } = await scan(page);
      for (const f of findings) report.push(`  [${screen.owner}] ${screen.name}/${scheme} ${f.rule} (${f.impact}) ${f.target}: ${f.detail}  {${engine}}`);
      const hard: Finding[] = findings.filter((f) => f.rule !== "color-contrast" && (f.impact === "critical" || f.impact === "serious"));
      expect(hard, `${screen.name} ${scheme} (${screen.owner})`).toEqual([]);
    });
  }
}

test("the built-in scan notices low contrast and an unnamed button", async ({ page }) => {
  await page.goto("/?fixture=none");
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", '<p id="t" style="color:#bbb;background:#fff;position:fixed;top:0;left:0">pale text</p><button id="b" style="position:fixed;top:40px;width:20px;height:20px"></button>');
  });
  const { engine, findings } = await scan(page);
  test.skip(engine === "axe", "axe is installed; its own rules are not what this checks");
  expect(findings.map((f) => f.rule)).toEqual(expect.arrayContaining(["color-contrast", "control-name"]));
});
