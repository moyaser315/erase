import { expect, test } from "@playwright/test";
import type { Server } from "node:http";
import { MODEL_DIR, SMALL_ARCHIVE, blockExternal, downloadModelInPage, importFolder, startModelServer } from "./helpers.ts";

interface Probe {
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  worker: { crossOriginIsolated: boolean; sab: boolean };
  persisted: boolean;
  serviceWorkerControlled: boolean;
  opfs: boolean;
  os: string;
}

const probe = (page: import("@playwright/test").Page): Promise<Probe> =>
  page.evaluate(() => (window as unknown as { __eraseProbe: () => Promise<Probe> }).__eraseProbe());

test("the page is cross-origin isolated and stays inside its own origin", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (m) => m.type() === "error" && /Content Security Policy/i.test(m.text()) && violations.push(m.text()));
  const response = await page.goto("/");
  expect(response?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
  expect(response?.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(response?.headers()["content-security-policy"]).toContain("connect-src 'self' https://huggingface.co");
  await expect(page.getByTestId("area-onboarding")).toBeVisible();
  const facts = await probe(page);
  expect(facts).toMatchObject({ crossOriginIsolated: true, sharedArrayBuffer: true, opfs: true, os: "web" });
  expect(facts.worker.crossOriginIsolated).toBe(true);

  // The browser itself blocks an upload to any other host.
  const blocked = await page.evaluate(async () => {
    try {
      await fetch("https://example.com/upload", { method: "POST", body: "my posts" });
      return false;
    } catch {
      return true;
    }
  });
  expect(blocked).toBe(true);
  expect(violations.join("\n")).toContain("connect-src");
});

test.describe("with the model", () => {
  test.skip(MODEL_DIR === null, "no local model copy (set ERASE_MODEL_DIR)");
  let server: Server;
  test.beforeAll(async () => {
    server = await startModelServer();
  });
  test.afterAll(() => void server?.close());

  test("a folder goes through analysis to the story, and the project survives a reload", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const external = await blockExternal(page);
    await page.goto("/");
    await expect(page.getByTestId("area-onboarding")).toBeVisible();
    await downloadModelInPage(page);
    expect(await probe(page).then((p) => p.serviceWorkerControlled)).toBe(true);

    await importFolder(page, SMALL_ARCHIVE);
    await expect(page.getByTestId("area-story")).toBeVisible();

    await page.reload();
    await expect(page.getByTestId("area-story")).toBeVisible({ timeout: 30_000 });
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });
});
