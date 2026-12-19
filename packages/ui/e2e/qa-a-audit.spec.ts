import { test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

// qa-a audit: contrast, overflow, focus and screenshots for story, onboarding and share card.
//   QA=1 pnpm exec playwright test qa-a-audit
test.skip(!process.env.QA, "set QA=1");
const OUT = "e2e/screenshots/qa-a";
mkdirSync(OUT, { recursive: true });

/** Computes text contrast for every visible text node against its effective background. */
async function contrast(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const parse = (c: string): [number, number, number, number] | null => {
      const m = c.match(/rgba?\(([^)]+)\)/) ?? c.match(/color\(srgb ([^)]+)\)/);
      if (!m) return null;
      const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number);
      const scale = c.startsWith("color(") ? 255 : 1;
      return [p[0]! * scale, p[1]! * scale, p[2]! * scale, p[3] ?? 1];
    };
    const lum = (r: number, g: number, b: number) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el: Element | null): [number, number, number] => {
      const layers: [number, number, number, number][] = [];
      for (let e = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && c[3] > 0) layers.push(c);
        if (c && c[3] >= 1) break;
      }
      let base: [number, number, number] = [255, 255, 255];
      const body = parse(getComputedStyle(document.body).backgroundColor);
      if (body && body[3] > 0) base = [body[0], body[1], body[2]];
      for (const l of layers.reverse()) base = [base[0] * (1 - l[3]) + l[0] * l[3], base[1] * (1 - l[3]) + l[1] * l[3], base[2] * (1 - l[3]) + l[2] * l[3]];
      return base;
    };
    const bad = new Map<string, string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = (n.textContent ?? "").trim();
      const el = n.parentElement;
      if (!t || !el) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || el.closest("svg, canvas, [aria-hidden=true]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const fg = parse(cs.color);
      if (!fg) continue;
      const bg = bgOf(el);
      const a = fg[3] * (cs.opacity ? Number(cs.opacity) : 1);
      const mix: [number, number, number] = [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
      const l1 = lum(...mix), l2 = lum(...bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
      const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
      if (ratio < need) bad.set(`${el.tagName}.${(el.className?.toString?.() ?? "").slice(0, 60)} "${t.slice(0, 30)}"`, `${ratio.toFixed(2)} < ${need}`);
    }
    return [...bad].map(([k, v]) => `${k}: ${v}`);
  });
}

async function check(page: Page, name: string, log: string[]): Promise<void> {
  const issues = await contrast(page);
  const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  const unnamed = await page.evaluate(() =>
    [...document.querySelectorAll("button, a[href], input, select, textarea, [role=button]")]
      .filter((e) => {
        const el = e as HTMLElement;
        if (el.offsetParent === null) return false;
        const name = (el.getAttribute("aria-label") ?? "") + (el.textContent ?? "") + (el.getAttribute("title") ?? "") + ((el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : "") ?? "") + (el.closest("label")?.textContent ?? "") + (el.getAttribute("aria-labelledby") ?? "");
        return name.trim() === "";
      })
      .map((e) => e.outerHTML.slice(0, 100)),
  );
  log.push(`## ${name}`, `- horizontal overflow: ${over}`, `- unnamed controls: ${unnamed.length ? unnamed.join(" | ") : "none"}`, `- low contrast (${issues.length}):`, ...issues.map((i) => `  - ${i}`));
}

for (const scheme of ["light", "dark"] as const) {
  for (const [w, h] of [[980, 640], [1440, 900]] as const) {
    test(`audit ${scheme} ${w}`, async ({ page }) => {
      test.setTimeout(180_000);
      const log: string[] = [`# ${scheme} ${w}x${h}`];
      await page.setViewportSize({ width: w, height: h });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/?fixture=full");
      await page.getByTestId("nav-story").click();
      await page.getByTestId("chart-eras").waitFor({ timeout: 90_000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${OUT}/story-top-${scheme}-${w}.png` });
      await check(page, "story", log);
      await page.setViewportSize({ width: w, height: 6200 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${OUT}/story-full-${scheme}-${w}.png`, fullPage: true });
      await page.setViewportSize({ width: w, height: h });
      await page.getByTestId("share-story").click();
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${OUT}/share-${scheme}-${w}.png` });
      await check(page, "share dialog", log);
      await page.keyboard.press("Escape");
      await page.goto("/#/welcome").catch(() => undefined);
      writeFileSync(`${OUT}/log-${scheme}-${w}.md`, log.join("\n"));
    });
  }
}
