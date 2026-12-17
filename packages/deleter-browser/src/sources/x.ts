// The X (x.com) script: navigation, selectors, "is this post gone", repost undo. Ported from the prototype's
// `x_browser_client.py` and `x_browser_selectors.py`.
//
// UNVERIFIED ON LIVE X.COM. The selectors copy X's markup as known on 2026-12-13 and have only been exercised against
// local pages that imitate it. They must be checked against the real site with the user before any real run.
// Stable data-testid attributes come first; text labels are English and only a fallback for states with no test id.
// When X changes its site, this is the only file to fix.
import type { Locator, Page } from "playwright-core";
import { isXHandle, isXId, type ItemKind } from "../protocol.ts";
import { StopSignal, type ItemResult, type Source, type SourceContext } from "../source.ts";

export const X_BASE_URL = "https://x.com";

const sel = {
  POST_ARTICLE: 'article[data-testid="tweet"]',
  MORE_BUTTON: '[data-testid="caret"]',
  MENU: '[role="menu"]:visible',
  MENU_ITEM: '[role="menuitem"]',
  DELETE_MENU_LABEL: /^\s*Delete\s*$/,
  CONFIRM_BUTTON: '[data-testid="confirmationSheetConfirm"]',
  UNREPOST_BUTTON: '[data-testid="unretweet"]',
  UNREPOST_CONFIRM: '[data-testid="unretweetConfirm"]',
  REPOST_BUTTON: '[data-testid="retweet"]',
  PROFILE_LINK: '[data-testid="AppTabBar_Profile_Link"]',
  HOME_PATH: "/home",
  LOGIN_PATH: "/i/flow/login",
  STATUS_ID_IN_URL: /\/status\/(\d+)/,
  GONE_MARKERS: '[data-testid="error-detail"]',
  GONE_LABELS: /this page doesn.t exist|this post was deleted|this post is unavailable/i,
  LOGIN_MARKERS: 'input[autocomplete="username"], input[name="password"], [data-testid="loginButton"]',
  LOGIN_URL: /\/(i\/flow\/login|login|i\/flow\/signup)\b/,
  CHALLENGE_MARKERS: 'iframe[src*="arkoselabs"], iframe[src*="captcha"], #arkose_iframe',
  CHALLENGE_URL: /\/account\/(access|suspended|locked)|\/i\/flow\/(consent|verify|challenge)/,
  CHALLENGE_LABELS: /verify (it.s you|your identity)|unusual activity|account (is|has been) locked|account is suspended|confirm (it.s you|your identity)/i,
  RATE_LIMIT_LABELS: /rate limit exceeded|you are over the (daily )?limit|try again later|slow down/i,
  ERROR_LABELS: /something went wrong\. try reloading/i,
  // Text labels are matched on the visible page text outside posts, so a post that quotes one cannot trigger a state.
  PAGE_TEXT_WITHOUT_POSTS: `(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || el.closest('article, script, style, noscript, template')) continue;
      if (el.checkVisibility()) out.push(node.textContent);
    }
    return out.join(' ');
  })()`,
};

/**
 * The articles whose OWN permalink is `/<author>/status/<id>`: the link around the article's first `time` element (the header's
 * time, which comes before any quoted post's). A quote post, a thread neighbour or a card that merely links to the id never
 * matches. With `author` set, the permalink's handle must be that account too. Returns the articles' positions among the
 * page's posts, so the caller can act on exactly one of them.
 */
const OWN_ARTICLES = `(arg) => {
  const out = [];
  const articles = document.querySelectorAll(arg.article);
  for (let i = 0; i < articles.length; i++) {
    const link = articles[i].querySelector('time')?.closest('a');
    if (!link) continue;
    let path;
    try { path = new URL(link.getAttribute('href') || '', location.href).pathname; } catch { continue; }
    const m = /^\\/([A-Za-z0-9_]{1,15})\\/status\\/(\\d+)$/.exec(path);
    if (!m || m[2] !== arg.id) continue;
    if (arg.author && m[1].toLowerCase() !== arg.author.toLowerCase()) continue;
    out.push(i);
  }
  return out;
}`;

const ownArticles = async (page: Page, id: string, author: string | null): Promise<number[]> =>
  (await page.evaluate(`(${OWN_ARTICLES})(${JSON.stringify({ article: sel.POST_ARTICLE, id, author })})`)) as number[];

type PageState = "ready" | "gone" | "login" | "challenge" | "rate_limited" | "error" | null;

const POLL_MS = 250;

export class XSource implements Source {
  readonly id = "x";
  private readonly base: URL;

  constructor(baseUrl: string = X_BASE_URL) {
    this.base = new URL(baseUrl);
  }

  allowedOrigin(): string {
    return this.base.origin;
  }

  signInUrl(): string {
    return this.base.origin + sel.LOGIN_PATH;
  }

  async readSignedIn(ctx: SourceContext): Promise<{ handle: string } | null> {
    const page = ctx.page as Page;
    if (page.isClosed()) return null;
    if (new URL(page.url()).origin !== this.base.origin) return null; // the user may be on an SSO page: look only
    if (sel.LOGIN_URL.test(new URL(page.url()).pathname)) return null;
    const link = page.locator(sel.PROFILE_LINK).first();
    if ((await link.count()) === 0) return null;
    const handle = handleFromHref((await link.getAttribute("href")) ?? "");
    return handle === null ? null : { handle };
  }

  async checkAccount(ctx: SourceContext): Promise<string> {
    const page = ctx.page as Page;
    await this.goto(page, this.base.origin + sel.HOME_PATH, ctx);
    const state = await this.settle(page, async () => (await page.locator(sel.PROFILE_LINK).count()) > 0, ctx);
    if (state !== "ready") throw stopFor(state);
    const handle = handleFromHref((await page.locator(sel.PROFILE_LINK).first().getAttribute("href")) ?? "");
    if (handle === null) throw new StopSignal("stop", "unexpected_page", "browser_selector_missing");
    return handle;
  }

  async act(ctx: SourceContext, handle: string, item: { id: string; kind: ItemKind }): Promise<ItemResult> {
    // The handle and id go into a URL and a selector, so both must have X's format.
    if (!isXHandle(handle) || !isXId(item.id)) return { status: "failed", code: "x_id_invalid" };
    return item.kind === "repost" ? this.undoRepost(ctx, handle, item.id) : this.deletePost(ctx, handle, item.id);
  }

  private async deletePost(ctx: SourceContext, handle: string, id: string): Promise<ItemResult> {
    const page = ctx.page as Page;
    const url = `${this.base.origin}/${handle}/status/${id}`;
    await this.goto(page, url, ctx);
    const own = (): Promise<number[]> => ownArticles(page, id, handle);
    const state = await this.settle(page, async () => (await own()).length > 0, ctx);
    if (state !== "ready") return notReady(state);
    // Exactly one article may be this post, written by this account: with none or several, nothing is clicked.
    const found = await own();
    const index = found.length === 1 ? found[0] : undefined;
    if (index === undefined) return { status: "failed", code: "browser_selector_missing" };
    const article = page.locator(sel.POST_ARTICLE).nth(index);
    try {
      await article.locator(sel.MORE_BUTTON).first().click();
      // The menu opens as one popup on the page: look only inside it, and only when exactly one is open.
      const menu = page.locator(sel.MENU);
      await menu.first().waitFor({ state: "visible" });
      if ((await menu.count()) !== 1) return { status: "failed", code: "browser_selector_missing" };
      await menu.locator(sel.MENU_ITEM).filter({ hasText: sel.DELETE_MENU_LABEL }).first().click();
      await page.locator(sel.CONFIRM_BUTTON).first().click();
    } catch (e) {
      rethrowIfClosed(e);
      return { status: "failed", code: "browser_selector_missing" };
    }
    // Wait for X to finish the delete before reloading, so the reload cannot cancel it. Verification decides.
    await article.waitFor({ state: "detached" }).catch(() => undefined);
    await this.goto(page, url, ctx);
    const after = await this.settle(page, async () => (await own()).length > 0, ctx);
    if (after === "gone") return { status: "done" };
    if (after === "login" || after === "challenge" || after === "rate_limited" || after === "error") throw stopFor(after);
    return { status: "failed", code: "browser_not_verified" };
  }

  private async undoRepost(ctx: SourceContext, handle: string, id: string): Promise<ItemResult> {
    const page = ctx.page as Page;
    const url = `${this.base.origin}/${handle}/status/${id}`;
    await this.goto(page, url, ctx);
    // X shows the reposted post; once the page settles its own id is in the URL.
    const target = async (): Promise<boolean> => (await ownArticles(page, shownId(page, id), null)).length > 0;
    const state = await this.settle(page, target, ctx);
    if (state !== "ready") return notReady(state);
    const shown = await ownArticles(page, shownId(page, id), null);
    const shownIndex = shown.length === 1 ? shown[0] : undefined;
    if (shownIndex === undefined) return { status: "failed", code: "browser_selector_missing" };
    const article = page.locator(sel.POST_ARTICLE).nth(shownIndex);
    if ((await article.locator(sel.UNREPOST_BUTTON).count()) === 0) {
      if ((await article.locator(sel.REPOST_BUTTON).count()) > 0) return { status: "gone" };
      return { status: "failed", code: "browser_selector_missing" };
    }
    try {
      await article.locator(sel.UNREPOST_BUTTON).first().click();
      await page.locator(sel.UNREPOST_CONFIRM).first().click();
      await article.locator(sel.REPOST_BUTTON).first().waitFor();
    } catch (e) {
      rethrowIfClosed(e);
      return { status: "failed", code: "browser_selector_missing" };
    }
    await this.goto(page, url, ctx);
    const after = await this.settle(page, target, ctx);
    if (after === "gone") return { status: "done" };
    if (after === "login" || after === "challenge" || after === "rate_limited" || after === "error") throw stopFor(after);
    const againAt = await ownArticles(page, shownId(page, id), null);
    const again = againAt.length === 1 && againAt[0] !== undefined ? page.locator(sel.POST_ARTICLE).nth(againAt[0]) : undefined;
    if (after === "ready" && again !== undefined && (await again.locator(sel.UNREPOST_BUTTON).count()) === 0) return { status: "done" };
    return { status: "failed", code: "browser_not_verified" };
  }

  /** Opens an x.com page only. A redirect to another host stops the run: the app never works on other sites. */
  private async goto(page: Page, url: string, ctx: SourceContext): Promise<void> {
    if (new URL(url).origin !== this.base.origin) throw new StopSignal("stop", "unexpected_page", "browser_unexpected_page");
    let status: number | undefined;
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: ctx.settings.pageTimeoutS * 1000 });
      status = response?.status();
    } catch (e) {
      rethrowIfClosed(e);
      if (/ERR_BLOCKED_BY_CLIENT/.test(String((e as Error).message))) throw new StopSignal("stop", "unexpected_page", "browser_unexpected_page");
      throw new StopSignal("stop", "error_page", "browser_error_page");
    }
    if (status === 429) throw new StopSignal("stop", "rate_limited", "browser_rate_limited");
    if (status !== undefined && status >= 500) throw new StopSignal("stop", "error_page", "browser_error_page");
    if (new URL(page.url()).origin !== this.base.origin) throw new StopSignal("stop", "unexpected_page", "browser_unexpected_page");
  }

  /** Polls until the page shows the target, a deleted state or a stop state; null after the page timeout. */
  private async settle(page: Page, target: () => Promise<boolean>, ctx: SourceContext): Promise<PageState> {
    const deadline = Date.now() + ctx.settings.pageTimeoutS * 1000;
    for (;;) {
      const state = await this.classify(page, target);
      if (state !== null || Date.now() >= deadline) return state;
      await page.waitForTimeout(POLL_MS);
    }
  }

  private async classify(page: Page, target: () => Promise<boolean>): Promise<PageState> {
    try {
      const url = new URL(page.url());
      if (url.origin !== this.base.origin) throw new StopSignal("stop", "unexpected_page", "browser_unexpected_page");
      if (sel.CHALLENGE_URL.test(url.pathname) || (await page.locator(sel.CHALLENGE_MARKERS).count()) > 0) return "challenge";
      if (sel.LOGIN_URL.test(url.pathname)) return "login";
      const text = String(await page.evaluate(sel.PAGE_TEXT_WITHOUT_POSTS));
      if (sel.CHALLENGE_LABELS.test(text)) return "challenge";
      if ((await page.locator(sel.LOGIN_MARKERS).count()) > 0) return "login";
      if (sel.RATE_LIMIT_LABELS.test(text)) return "rate_limited";
      if (sel.ERROR_LABELS.test(text)) return "error";
      if (await target()) return "ready";
      if ((await page.locator(sel.GONE_MARKERS).count()) > 0 || sel.GONE_LABELS.test(text)) return "gone";
      return null;
    } catch (e) {
      if (e instanceof StopSignal) throw e;
      rethrowIfClosed(e);
      return null; // the page navigated under us: look again
    }
  }
}

function handleFromHref(href: string): string | null {
  const handle = href.split("?")[0]?.replace(/^\/+|\/+$/g, "") ?? "";
  return isXHandle(handle) ? handle : null;
}

function shownId(page: Page, fallback: string): string {
  const m = sel.STATUS_ID_IN_URL.exec(new URL(page.url()).pathname);
  return m?.[1] ?? fallback;
}

function stopFor(state: PageState): StopSignal {
  switch (state) {
    case "login":
      return new StopSignal("needs-user", "login", "browser_login_required");
    case "challenge":
      // A challenge means X suspects automation: end the run, never wait it out or retry.
      return new StopSignal("stop", "challenge", "browser_challenge");
    case "rate_limited":
      return new StopSignal("stop", "rate_limited", "browser_rate_limited");
    case "error":
      return new StopSignal("stop", "error_page", "browser_error_page");
    default:
      return new StopSignal("stop", "unexpected_page", "browser_selector_missing");
  }
}

function notReady(state: PageState): ItemResult {
  if (state === "gone") return { status: "gone" };
  if (state === null) return { status: "failed", code: "browser_selector_missing" };
  throw stopFor(state);
}

/** A closed page or browser is not an item failure: the run stops. */
function rethrowIfClosed(e: unknown): void {
  const msg = String((e as { message?: unknown })?.message ?? e);
  if (/Target (page, context or browser has been )?closed|has been closed|Browser closed/i.test(msg)) {
    throw new StopSignal("stop", "browser_closed", "browser_closed");
  }
}

export type { Locator };
