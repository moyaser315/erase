import { expect, test, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { installFakes, type Fakes } from "./support/fakes.ts";

// The first-run journey a non-developer takes, start to finish, on the in-memory platform (e2e/harness) with a fake
// Ollama and a fake X API (support/fakes.ts). Nothing real is reached: every other request is aborted.
const PORT = Number(process.env.E2E_PORT ?? 5195);
const APP = `http://localhost:${PORT + 1}`;
const ARCHIVE = join(fileURLToPath(new URL(".", import.meta.url)), "../../../fixtures/synthetic/small");

async function boot(page: Page): Promise<Fakes> {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  return installFakes(page, { appOrigins: [APP], unsure: true });
}

/** Welcome → choose a folder → Is this you? → processing → Your story, then the fake AI sorts the posts and the topics show. */
async function firstRunToTopics(page: Page, fakes: Fakes): Promise<void> {
  // Welcome → choose a folder → Is this you? → processing → Your story.
  await page.goto(`${APP}/`);
  await expect(page.getByTestId("area-onboarding")).toBeVisible();
  await page.getByRole("button", { name: "Open my archive" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a folder instead" }).click();
  await (await chooser).setFiles(ARCHIVE);
  await expect(page.getByTestId("confirm-handle")).toContainText("@synthetic_user", { timeout: 30_000 });
  await page.getByRole("button", { name: "Yes, this is me" }).click();
  await expect(page.getByTestId("area-story")).toBeVisible({ timeout: 45_000 });

  // Set up the AI (the fake Ollama answers), then let it sort the posts.
  await page.getByRole("button", { name: "Set up the AI" }).click();
  await page.getByRole("button", { name: "Use Ollama" }).click();
  await page.getByRole("textbox").fill("football, AI and coding, university");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("consent-local")).toBeVisible();
  await page.getByRole("button", { name: "Start sorting" }).click();
  await expect(page.getByTestId("run-done")).toBeVisible({ timeout: 90_000 });
  expect(fakes.ollama.some((r) => r.path === "/api/chat")).toBe(true);
  await page.getByRole("button", { name: "See my topics" }).click();
  await expect(page.getByTestId("topic-tile").first()).toBeVisible({ timeout: 30_000 });
}

/** Presses Tab until `target` has the focus (keyboard only). Fails if it takes more than `max` presses. */
async function tabTo(page: Page, target: Locator, max = 120): Promise<void> {
  const handle = await target.elementHandle();
  if (handle === null) throw new Error("the element to tab to is not on the page");
  for (let i = 0; i < max; i++) {
    if (await handle.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`could not reach the element with Tab in ${max} presses`);
}

/** The connect wizard against the fake X: Client ID, sign-in page (opened, not shown), approval, "this is your account". */
async function connectX(page: Page): Promise<void> {
  await page.getByTestId("method-api-choose").click();
  await expect(page.getByTestId("api-wizard")).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByTestId("wizard-next").click();
  await page.getByTestId("client-id").fill("clientIdForDemo0123456789");
  await page.getByTestId("wizard-next").click();
  await page.getByTestId("sign-in").click();
  await expect(page.getByTestId("signing-in")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as Harness).__erase.platform.memory.opened.at(-1) ?? "")).toContain("x.com/i/oauth2/authorize");
  const authorizeUrl = await page.evaluate(() => (window as unknown as Harness).__erase.platform.memory.opened.at(-1)!);
  await page.evaluate((url) => (window as unknown as Harness).__approve(url), authorizeUrl);
  await expect(page.getByTestId("owner-ok")).toContainText("@synthetic_user");
  await expect(page.getByTestId("dry-run-list")).toBeVisible();
}

/** Marks "كرة القدم" (12 posts) for deletion from the topic page and opens Clean up. */
async function markFootballAndOpenCleanup(page: Page): Promise<void> {
  await page.getByTestId("topic-tile").filter({ hasText: "كرة القدم" }).getByRole("link").click();
  await page.getByRole("switch", { name: "Delete this topic" }).click();
  await expect(page.getByTestId("removal-counter")).toContainText("Removing 12 of");
  await page.getByTestId("nav-cleanup").click();
  await expect(page.getByTestId("cleanup-summary")).toBeVisible();
}

/** Lets the run's pauses (X's limits make 13 deletions take minutes) pass in the page's clock, in steps shorter than a request timeout. */
async function skipWaitsUntil(page: Page, done: () => Promise<boolean>): Promise<void> {
  await expect
    .poll(
      async () => {
        await page.clock.fastForward(5_000);
        return done();
      },
      { timeout: 60_000, intervals: [30] },
    )
    .toBe(true);
}

type Harness = { __erase: { platform: { memory: { opened: string[]; saved: Array<{ name: string }>; files: Map<string, Uint8Array> } } }; __approve(url: string): void; __flush(): void };

test("journey", async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const fakes = await boot(page);

  await firstRunToTopics(page, fakes);

  // Mark the smallest topic for deletion.
  const counter = page.getByTestId("removal-counter");
  await expect(counter).toContainText("Removing 0 of");
  await page.getByTestId("topic-tile").filter({ hasText: "كرة القدم" }).getByRole("link").click();
  await page.getByRole("switch", { name: "Delete this topic" }).click();
  await expect(counter).toContainText("Removing 12 of");

  // Review a few posts with the keys, and undo one.
  await page.getByTestId("nav-review").click();
  const progress = page.getByTestId("review-progress");
  await expect(progress).toContainText("1 of");
  await page.keyboard.press("ArrowLeft");
  await expect(progress).toContainText("2 of");
  await page.keyboard.press("ArrowRight");
  await expect(progress).toContainText("3 of");
  await page.keyboard.press("u");
  await expect(progress).toContainText("2 of");
  await page.keyboard.press("ArrowRight");
  await expect(progress).toContainText("3 of");

  // Clean up: the summary matches the sidebar counter, and the exports save through the platform.
  await page.getByTestId("nav-cleanup").click();
  await expect(page.getByTestId("cleanup-summary")).toBeVisible();
  const kinds = ["post", "reply", "repost"];
  let removing = 0;
  for (const kind of kinds) removing += Number((await page.getByTestId(`kind-${kind}-remove`).innerText()).replace(/,/g, ""));
  await expect(counter).toContainText(`Removing ${removing} of`);
  await page.getByTestId("export-csv").getByRole("button").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Harness).__erase.platform.memory.saved.map((f) => f.name))).toEqual(expect.arrayContaining([expect.stringMatching(/\.csv$/)]));

  // Delete with the X API: connect (fake sign-in), dry run, typed confirmation, run, report.
  const noDeletes = (): boolean => fakes.x.every((r) => !r.startsWith("DELETE")) && fakes.deleted.length === 0;
  await connectX(page);
  expect(noDeletes()).toBe(true);

  await page.getByTestId("to-confirm").click();
  const input = page.getByTestId("confirm-input");
  const start = page.getByTestId("start-delete");
  const phrase = (await input.getAttribute("placeholder"))!;
  expect(phrase).toMatch(/13/);
  // The words cannot even be typed until the real-run switch is on, and the button stays off without them.
  await expect(input).toBeDisabled();
  await expect(start).toBeDisabled();
  await page.getByTestId("execute-switch").click();
  // A wrong phrase is refused.
  await input.fill(phrase.replace("13", "12"));
  await expect(start).toBeDisabled();
  await input.fill("");
  await expect(start).toBeDisabled();
  expect(noDeletes()).toBe(true);
  // The right phrase starts the run.
  await input.fill(phrase);
  await expect(start).toBeEnabled();
  await page.getByTestId("execute-switch").click();
  await expect(start).toBeDisabled();
  await page.getByTestId("execute-switch").click();
  await input.fill(phrase);
  await expect(start).toBeEnabled();
  expect(noDeletes()).toBe(true);
  // The run paces itself like X's limits ask (minutes for 13 posts); the test jumps the page's clock over the waits.
  await page.clock.install();
  await page.clock.resume();
  await start.click();
  await expect(page.getByTestId("run-panel")).toBeVisible();
  await skipWaitsUntil(page, () => page.getByTestId("run-report").isVisible());
  await expect(page.getByTestId("stop-reason")).toHaveCount(0);
  await expect(page.getByTestId("report-done")).toContainText("13");
  expect(fakes.deleted.length + fakes.unreposted.length).toBe(13);
  expect(new Set([...fakes.deleted, ...fakes.unreposted]).size).toBe(13);
  expect(fakes.blocked).toEqual([]);
  expect(errors).toEqual([]);
});

test("reload in the middle: topics and marks survive, and nothing was deleted", async ({ page }) => {
  test.setTimeout(120_000);
  const fakes = await boot(page);
  await firstRunToTopics(page, fakes);
  const counter = page.getByTestId("removal-counter");
  await page.getByTestId("topic-tile").filter({ hasText: "كرة القدم" }).getByRole("link").click();
  await page.getByRole("switch", { name: "Delete this topic" }).click();
  await expect(counter).toContainText("Removing 12 of");
  // Wait for the project to be written (the save indicator), then let the harness keep the platform across the reload.
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.evaluate(() => (window as unknown as Harness).__flush());

  await page.reload();
  // A returning user is not sent back to the welcome screen, and the choices are still there.
  await expect(page.getByTestId("nav-story")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("area-onboarding")).toHaveCount(0);
  await page.getByTestId("nav-topics").click();
  await expect(page.getByTestId("topic-tile").filter({ hasText: "كرة القدم" })).toBeVisible({ timeout: 30_000 });
  await expect(counter).toContainText("Removing 12 of");
  await page.getByTestId("nav-cleanup").click();
  await expect(page.getByTestId("cleanup-summary")).toBeVisible();
  expect(fakes.deleted).toEqual([]);
  expect(fakes.x.filter((r) => r.startsWith("DELETE"))).toEqual([]);
});

test("keyboard only: mark a topic, decide a few posts, save the spreadsheet", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const fakes = await boot(page);
  await firstRunToTopics(page, fakes);

  // From here on only the keyboard is used: Tab, Enter, Space and the arrow keys.
  const counter = page.getByTestId("removal-counter");
  await tabTo(page, page.getByTestId("topic-tile").filter({ hasText: "كرة القدم" }).getByRole("link"));
  await page.keyboard.press("Enter");
  const toggle = page.getByRole("switch", { name: "Delete this topic" });
  await toggle.waitFor();
  await tabTo(page, toggle);
  await page.keyboard.press("Space");
  await expect(counter).toContainText("Removing 12 of");

  await tabTo(page, page.getByTestId("nav-review"));
  await page.keyboard.press("Enter");
  const progress = page.getByTestId("review-progress");
  await expect(progress).toContainText("1 of");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("u");
  await expect(progress).toContainText("2 of");

  await tabTo(page, page.getByTestId("nav-cleanup"));
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("cleanup-summary")).toBeVisible();
  const save = page.getByTestId("export-csv").getByRole("button");
  await tabTo(page, save, 200);
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Harness).__erase.platform.memory.saved.map((f) => f.name)))
    .toEqual(expect.arrayContaining([expect.stringMatching(/\.csv$/)]));

  // The delete options are reachable by keyboard too, and nothing was sent anywhere.
  await tabTo(page, page.getByTestId("method-api-choose"), 200);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("api-wizard")).toBeVisible();
  expect(fakes.x.filter((r) => r.startsWith("DELETE"))).toEqual([]);
  expect(errors).toEqual([]);
});

test("a delete interrupted by a reload continues where it stopped, nothing is deleted twice", async ({ page }) => {
  test.setTimeout(150_000);
  const fakes = await boot(page);
  const sent = (): number => fakes.deleted.length + fakes.unreposted.length;
  await firstRunToTopics(page, fakes);
  await markFootballAndOpenCleanup(page);
  await connectX(page);
  await page.getByTestId("to-confirm").click();
  await page.getByTestId("execute-switch").click();
  await page.getByTestId("confirm-input").fill((await page.getByTestId("confirm-input").getAttribute("placeholder"))!);
  await page.clock.install();
  await page.clock.resume();
  await page.getByTestId("start-delete").click();
  await expect(page.getByTestId("run-panel")).toBeVisible();
  await skipWaitsUntil(page, async () => sent() >= 4);
  await page.getByTestId("run-pause").click();
  // The pause takes effect at the next break between two requests.
  await skipWaitsUntil(page, async () => (await page.getByTestId("run-status").innerText()).includes("Paused"));
  const before = sent();
  expect(before).toBeLessThan(12);
  await page.evaluate(() => (window as unknown as Harness).__flush());

  // Close and open again: the run is still there, and so is the sign-in.
  await page.reload();
  await expect(page.getByTestId("nav-cleanup")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("nav-cleanup").click();
  await page.getByTestId("method-api-choose").click();
  await expect(page.getByTestId("resume-banner")).toBeVisible({ timeout: 30_000 });
  expect(sent()).toBe(before);
  await page.getByTestId("resume-go").click();
  await page.getByTestId("execute-switch").click();
  await page.getByTestId("confirm-input").fill((await page.getByTestId("confirm-input").getAttribute("placeholder"))!);
  await page.clock.install();
  await page.clock.resume();
  await page.getByTestId("start-delete").click();
  await skipWaitsUntil(page, () => page.getByTestId("run-report").isVisible());
  const all = [...fakes.deleted, ...fakes.unreposted];
  expect(all).toHaveLength(12);
  expect(new Set(all).size).toBe(12);
});
