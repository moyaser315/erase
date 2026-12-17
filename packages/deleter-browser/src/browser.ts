// One browser window with a persistent profile inside the app's own data folder (never the user's own Chrome profile).
// The user's installed Google Chrome is tried first, Playwright's Chromium after the install command.
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { browserPath } from "./playwright-internals.ts";

export class BrowserError extends Error {
  readonly code: "browser_not_installed" | "browser_launch_failed" | "profile_dir_invalid";
  constructor(code: BrowserError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export interface OpenOptions {
  profileDir: string;
  preferChrome: boolean;
  headless: boolean;
  pageTimeoutS: number;
  /** Tests only: a Chromium binary to use instead of Chrome or the installed Chromium. */
  executablePath?: string | undefined;
}

const USER_CHROME_PROFILE = /(google[\\/]chrome|google-chrome|chromium|microsoft edge|BraveSoftware)([\\/]|$)/i;

export function chooseBrowser(preferChrome: boolean, override?: string): { channel?: "chrome"; executablePath?: string } | null {
  if (override) return { executablePath: override };
  if (preferChrome && browserPath("chrome")) return { channel: "chrome" };
  const chromiumPath = browserPath("chromium");
  if (chromiumPath && existsSync(chromiumPath)) return { executablePath: chromiumPath };
  return null;
}

export class BrowserSession {
  private context: BrowserContext | undefined;
  private profileDir: string | undefined;
  onClosed: (() => void) | undefined;

  get isOpen(): boolean {
    return this.context !== undefined;
  }

  /** The window's single page, launching the browser if needed. Reuses the open window for the same profile. */
  async page(opts: OpenOptions): Promise<Page> {
    if (this.context && this.profileDir !== opts.profileDir) {
      throw new BrowserError("browser_launch_failed", "a window with another profile is already open");
    }
    if (!this.context) await this.launch(opts);
    const ctx = this.context as BrowserContext;
    let page = ctx.pages()[0];
    if (!page || page.isClosed()) page = await ctx.newPage();
    page.setDefaultTimeout(opts.pageTimeoutS * 1000);
    return page;
  }

  async close(): Promise<void> {
    const ctx = this.context;
    this.context = undefined;
    this.profileDir = undefined;
    try {
      await ctx?.close();
    } catch {
      // already gone
    }
  }

  private async launch(opts: OpenOptions): Promise<void> {
    if (USER_CHROME_PROFILE.test(opts.profileDir) && !/erase/i.test(opts.profileDir)) {
      throw new BrowserError("profile_dir_invalid", "the profile folder must be erase's own, not a browser's");
    }
    // Only a folder erase made for itself: the last segment is `profile` or ends with `-profile` (`browser-profile`).
    const last = opts.profileDir.split(/[\\/]/).filter(Boolean).pop() ?? "";
    if (!/^(.+-)?profile$/i.test(last)) {
      throw new BrowserError("profile_dir_invalid", "the profile folder must be erase's own (its name ends in browser-profile)");
    }
    const choice = chooseBrowser(opts.preferChrome, opts.executablePath);
    if (!choice) throw new BrowserError("browser_not_installed", "neither Google Chrome nor Playwright's Chromium is installed");
    // The profile holds the X session cookies: owner-only.
    mkdirSync(opts.profileDir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(opts.profileDir, 0o700);
    } catch {
      // not supported on every platform
    }
    try {
      this.context = await chromium.launchPersistentContext(opts.profileDir, { headless: opts.headless, ...choice });
    } catch (e) {
      const missing = /Executable doesn't exist/i.test(String((e as Error).message));
      throw new BrowserError(missing ? "browser_not_installed" : "browser_launch_failed", String((e as Error).message).split("\n")[0] ?? "launch failed");
    }
    this.profileDir = opts.profileDir;
    this.context.on("close", () => {
      this.context = undefined;
      this.profileDir = undefined;
      this.onClosed?.();
    });
  }
}
