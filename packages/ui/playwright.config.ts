import { readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Uses a Chromium that is already in the Playwright cache; never run `playwright install` for this.
function cachedChromium(): string | undefined {
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  if (!existsSync(cache)) return undefined;
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const dir of dirs) {
    for (const rel of [
      "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium",
      "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
    ]) {
      const exe = join(cache, dir, rel);
      if (existsSync(exe)) return exe;
    }
  }
  return undefined;
}

// Own dev server on a dedicated port (never the shared 5180), started fresh for every run.
const PORT = Number(process.env.E2E_PORT ?? 5195);

const HARNESS_PORT = PORT + 1;

const executablePath = process.env.CHROMIUM_PATH ?? cachedChromium();

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/support/warm-up.ts",
  timeout: 60_000,
  fullyParallel: false,
  // Each test runs a full in-browser analysis: more than two at once starves the CPU and page loads time out.
  workers: Number(process.env.E2E_WORKERS ?? 2),
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: [
    {
      command: `pnpm exec vite --config vite.dev.config.ts --port ${PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // The full-journey harness (fake AI and sign-in, persists across reloads): e2e/harness.
      command: `pnpm exec vite --config e2e/harness/vite.config.ts --port ${HARNESS_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${HARNESS_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
