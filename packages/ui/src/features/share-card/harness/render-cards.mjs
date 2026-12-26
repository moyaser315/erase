// Renders every design x size x theme to PNG (saved by the same code path as the app: html-to-image).
// Usage: node src/features/share-card/harness/render-cards.mjs   (from packages/ui; starts the harness server itself)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../../..");
const out = join(root, "e2e/screenshots/share-card");
mkdirSync(out, { recursive: true });

function cachedChromium() {
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  for (const dir of readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
    for (const rel of ["chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing", "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"]) {
      if (existsSync(join(cache, dir, rel))) return join(cache, dir, rel);
    }
  }
}

const server = spawn("pnpm", ["exec", "vite", "--config", join(here, "vite.config.ts")], { cwd: root, stdio: "ignore" });
const base = "http://localhost:5191/";
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(base)).ok) break; } catch { /* not up yet */ }
  await new Promise((r) => setTimeout(r, 500));
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? cachedChromium() });
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 1500 } });
  for (const design of ["eras", "topics", "hours", "thenNow"]) {
    for (const size of ["x", "portrait", "square"]) {
      for (const theme of ["light", "dark"]) {
        await page.goto(`${base}?design=${design}&size=${size}&theme=${theme}&handle=1`);
        await page.getByTestId("share-card").waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.getByTestId("share-card").screenshot({ path: join(out, `${design}-${size}-${theme}.png`) });
      }
    }
  }
  console.log(`wrote ${out}`);
} finally {
  await browser.close();
  server.kill();
}
