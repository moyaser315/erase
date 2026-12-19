import { createReadStream, existsSync, readdirSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "../../..");
export const SMALL_ARCHIVE = join(ROOT, "fixtures/synthetic/small");
export const FULL_ARCHIVE = join(ROOT, "fixtures/synthetic/full");
export const SHOTS = join(here, "screenshots");

const MODEL_ID = "Xenova/multilingual-e5-small";

/** A model copy from the M0 spike (never downloaded in tests). Override with ERASE_MODEL_DIR. */
function findModelDir(): string | null {
  const candidates = [
    process.env.ERASE_MODEL_DIR,
    join(ROOT, ".claude/worktrees"),
  ].filter((p): p is string => typeof p === "string");
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "onnx/model_quantized.onnx"))) return candidate;
    if (!existsSync(candidate) || !statSync(candidate).isDirectory()) continue;
    for (const tree of readdirSync(candidate)) {
      const dir = join(candidate, tree, "apps/spike-worker/public/models", MODEL_ID);
      if (existsSync(join(dir, "onnx/model_quantized.onnx"))) return dir;
    }
  }
  return null;
}

export const MODEL_DIR = findModelDir();

/** Where the test's model server listens (127.0.0.1:1234 is in the page's connect-src, like LM Studio). */
export const MODEL_SERVER = "http://127.0.0.1:1234";

/**
 * Serves the local model copy at Hugging Face's URL layout, so the app's real download code runs (pinned revision,
 * size and hash checks, writing to OPFS) without touching the network. Playwright's own route.fulfill cannot carry a
 * 118 MB body (DevTools pipe limit), so this is a real local server.
 */
export function startModelServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" };
    const url = new URL(req.url ?? "/", MODEL_SERVER);
    const marker = "/resolve/";
    const at = url.pathname.indexOf(marker);
    const file = MODEL_DIR === null || at === -1 ? null : join(MODEL_DIR, url.pathname.slice(at + marker.length).split("/").slice(1).join("/"));
    if (file === null || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, headers).end();
      return;
    }
    res.writeHead(200, { ...headers, "Content-Type": "application/octet-stream", "Content-Length": statSync(file).size });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(1234, "127.0.0.1", () => resolve(server)));
}

/** Records every request that leaves the app's own origin (the test model server excepted); all are aborted. */
export async function blockExternal(page: Page): Promise<string[]> {
  const external: string[] = [];
  await page.route(/^https?:\/\/(?!localhost:5191|127\.0\.0\.1:1234)/, async (route) => {
    external.push(new URL(route.request().url()).origin);
    await route.abort();
  });
  return external;
}

export async function downloadModelInPage(page: Page): Promise<void> {
  await page.evaluate(
    (base) => (window as unknown as { __eraseDownloadModel: (b: string) => Promise<void> }).__eraseDownloadModel(base),
    MODEL_SERVER,
  );
}

/** Opens the archive step, picks a folder, confirms "this is me" and waits for the story. */
export async function importFolder(page: Page, folder: string, timeout = 240_000): Promise<void> {
  await page.getByRole("button", { name: "Open my archive" }).click();
  await expect(page.getByTestId("area-onboarding-archive")).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a folder instead" }).click();
  await (await chooser).setFiles(folder);
  await expect(page.getByTestId("confirm-card")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Yes, this is me" }).click();
  await expect(page.getByTestId("area-story")).toBeVisible({ timeout });
}
