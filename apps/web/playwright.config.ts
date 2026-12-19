import { existsSync, readdirSync } from "node:fs";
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

const executablePath = process.env.CHROMIUM_PATH ?? cachedChromium();

// The e2e runs against the production build (strict CSP, COOP/COEP, service worker), served by `vite preview`.
export default defineConfig({
  testDir: "./e2e",
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5191",
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: "pnpm build && pnpm exec vite preview",
    url: "http://localhost:5191",
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
