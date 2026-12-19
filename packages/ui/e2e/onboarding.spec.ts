import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const SMALL_ARCHIVE = join(here, "../../../fixtures/synthetic/small");
const SHOTS = join(here, "screenshots/onboarding");

/** A zip that has only a central directory listing the given names (enough for the "photos" check). */
function fakeZip(names: string[]): Buffer {
  const parts: Buffer[] = [];
  let size = 0;
  for (const name of names) {
    const bytes = Buffer.from(name);
    const header = Buffer.alloc(46 + bytes.length);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(bytes.length, 28);
    bytes.copy(header, 46);
    parts.push(header);
    size += header.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(size, 12);
  parts.push(end);
  return Buffer.concat(parts);
}

/** Makes the analysis wait for `window.__release()` so the processing screen can be looked at. */
async function holdAnalysis(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __erase: { services: { coreWorker: () => { analyze: (...a: unknown[]) => Promise<unknown> } } };
      __release: () => void;
    };
    const services = w.__erase.services;
    const real = services.coreWorker();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    w.__release = release;
    services.coreWorker = () => ({
      ...real,
      analyze: (async (input: unknown, options: unknown, request: { onProgress?: (e: unknown) => void } = {}) => {
        request.onProgress?.({ stage: "parse", done: 1, total: 1 });
        request.onProgress?.({ stage: "embed", done: 420, total: 1000 });
        await gate;
        return (real as unknown as { analyze: (...a: unknown[]) => Promise<unknown> }).analyze(input, options, request);
      }) as (...a: unknown[]) => Promise<unknown>,
    });
  });
}

test("welcome, demo archive, processing and the story", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?fixture=none");
  await expect(page.getByTestId("area-onboarding")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open my archive" })).toBeVisible();
  await holdAnalysis(page);
  await page.getByRole("button", { name: "Try with a demo archive" }).click();
  await expect(page.getByTestId("area-onboarding-processing")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("step-analyze")).toHaveAttribute("data-status", "running");
  await expect(page.getByTestId("step-model")).toHaveAttribute("data-status", "skipped");
  await expect(page.getByTestId("stat-tile").first()).toBeVisible();
  await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
  await expect(page.getByTestId("area-story")).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("a returning user lands on the story and can open another archive", async ({ page }) => {
  await page.goto("/?fixture=small&analysis=0");
  await expect(page.getByTestId("area-story")).toBeVisible();
  await page.goto("/?fixture=small&analysis=0#/welcome/archive");
  await expect(page.getByRole("heading", { name: "Open another archive" })).toBeVisible();
});

test("a chosen archive goes through Is this you? to the story", async ({ page }) => {
  await page.goto("/?fixture=none");
  await page.getByRole("button", { name: "Open my archive" }).click();
  await expect(page.getByTestId("area-onboarding-archive")).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a folder instead" }).click();
  await (await chooser).setFiles(SMALL_ARCHIVE);
  await expect(page.getByTestId("confirm-card")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("confirm-handle")).toContainText("@");
  await page.getByRole("button", { name: "Yes, this is me" }).click();
  await expect(page.getByTestId("area-story")).toBeVisible({ timeout: 30_000 });
});

test("a zip of photos is refused with a way forward", async ({ page }) => {
  await page.goto("/?fixture=none#/welcome/archive");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a file" }).click();
  await (await chooser).setFiles({ name: "holiday.zip", mimeType: "application/zip", buffer: fakeZip(["a.jpg", "b.jpg", "c.png"]) });
  await expect(page.getByTestId("drop-problem")).toContainText("zip of photos");
  await expect(page.getByRole("button", { name: "Choose another file" })).toBeVisible();
});

// Not assertions: writes screenshots of every step, light and dark, to e2e/screenshots/onboarding/.
test.describe("screenshots", () => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write screenshots");
  for (const scheme of ["light", "dark"] as const) {
    test(`every step, ${scheme}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 980, height: 640 });
      await page.emulateMedia({ colorScheme: scheme });
      const shot = (name: string): Promise<Buffer> => page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });

      await page.goto("/?fixture=none");
      await page.getByTestId("area-onboarding").waitFor();
      await shot("1-welcome");

      await page.goto("/?fixture=none#/welcome/platform");
      await page.getByTestId("area-onboarding-platform").waitFor();
      await shot("2-platform");

      await page.goto("/?fixture=none#/welcome/guide");
      await page.getByTestId("area-onboarding-guide").waitFor();
      await shot("3-guide");
      await page.getByRole("button", { name: "Remind me tomorrow" }).click();
      await page.getByText("Done. We'll remind you tomorrow.").waitFor();
      await page.setViewportSize({ width: 980, height: 1500 });
      await shot("3-guide-full");
      await page.setViewportSize({ width: 980, height: 640 });

      await page.goto("/?fixture=none#/welcome/archive");
      await page.getByTestId("area-onboarding-archive").waitFor();
      await shot("4-drop");
      const photos = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose a file" }).click();
      await (await photos).setFiles({ name: "holiday.zip", mimeType: "application/zip", buffer: fakeZip(["a.jpg", "b.jpg", "c.png"]) });
      await page.getByTestId("drop-problem").waitFor();
      await shot("4-drop-problem");

      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Choose a folder instead" }).click();
      await (await chooser).setFiles(SMALL_ARCHIVE);
      await page.getByTestId("confirm-card").waitFor({ timeout: 30_000 });
      await shot("5-confirm");

      await holdAnalysis(page);
      await page.getByRole("button", { name: "Yes, this is me" }).click();
      await expect(page.getByTestId("step-analyze")).toHaveAttribute("data-status", "running");
      await shot("6-processing");
      await page.evaluate(() => (window as unknown as { __release: () => void }).__release());
      await page.getByTestId("area-story").waitFor({ timeout: 30_000 });
      await shot("7-story");
    });
  }
});
