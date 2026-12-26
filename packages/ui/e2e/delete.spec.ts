import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

// Screenshots of the delete section in light and dark (run with SCREENSHOTS=1). Uses the delete harness page
// (a fake X API, OAuth listener and browser helper inside the page), not the real app.
const OUT = join(import.meta.dirname, "screenshots", "delete");
const BASE = "http://localhost:5192";
let server: ViteDevServer | null = null;

test.beforeAll(async () => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");
  server = await createServer({ configFile: fileURLToPath(new URL("../src/features/delete/harness/vite.config.ts", import.meta.url)), logLevel: "error" });
  await server.listen();
  mkdirSync(OUT, { recursive: true });
});
test.afterAll(async () => {
  await server?.close();
});

async function shot(page: Page, name: string, scheme: string): Promise<void> {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(OUT, `${name}-${scheme}.png`), fullPage: true });
}

for (const scheme of ["light", "dark"] as const) {
  test(`delete flow ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });

    await page.goto(`${BASE}/?sidecar=1`);
    await page.getByTestId("method-api").waitFor();
    await shot(page, "1-cards", scheme);

    await page.getByTestId("method-api-choose").click();
    await page.getByTestId("api-wizard").waitFor();
    await page.getByTestId("wizard-next").click();
    await shot(page, "2-wizard-permissions", scheme);
    await page.getByTestId("wizard-next").click();
    await shot(page, "3-wizard-callback", scheme);
    await page.getByTestId("wizard-next").click();
    await page.getByTestId("client-id").fill("clientIdForDemo0123456789");
    await shot(page, "4-wizard-client-id", scheme);

    await page.goto(`${BASE}/?sidecar=1&connected=1`);
    await page.getByTestId("method-api-choose").click();
    await page.getByTestId("dry-run-list").waitFor();
    await shot(page, "5-dry-run", scheme);
    await page.getByTestId("to-confirm").click();
    await page.getByTestId("execute-switch").click();
    await page.getByTestId("confirm-input").fill("delete 12 posts");
    await shot(page, "6-confirm", scheme);
    await page.getByTestId("start-delete").click();
    await page.getByTestId("run-panel").waitFor();
    await shot(page, "7-running", scheme);

    await page.goto(`${BASE}/?connected=1&limit=1`);
    await page.getByTestId("method-api-choose").click();
    await page.getByTestId("to-confirm").click();
    await page.getByTestId("execute-switch").click();
    await page.getByTestId("confirm-input").fill("delete 12 posts");
    await page.getByTestId("start-delete").click();
    await expect(page.getByTestId("run-status")).toContainText("Waiting for X's limit to reset", { timeout: 15_000 });
    await shot(page, "8-waiting-limit", scheme);

    await page.goto(`${BASE}/?sidecar=1`);
    await page.getByTestId("method-browser-choose").click();
    await shot(page, "9-browser-warning", scheme);
    await page.getByTestId("browser-optin").click();
    await page.getByTestId("open-sign-in").click();
    await page.getByTestId("browser-signed-in").waitFor();
    await shot(page, "10-browser-signed-in", scheme);
  });
}
