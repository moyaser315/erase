// Wires commands to the runner, the browser window and the source scripts. Independent of stdin/stdout so tests can
// drive it directly: `handleLine` in, `emit` out.
import { systemClock, type Clock } from "./clock.ts";
import { BrowserError, BrowserSession } from "./browser.ts";
import { EmbedError, NativeEmbedding, encodeVectors } from "./embed.ts";
import { ProtocolError } from "./errors.ts";
import { existsSync } from "node:fs";
import { defaultSettings, limits, testLimits, type Limits } from "./limits.ts";
import { BrowserPacer } from "./pacer.ts";
import { browserPath, installChromium } from "./playwright-internals.ts";
import { PROTOCOL_VERSION, newNonce, parseCommand, type Command, type Event, type WorkItem } from "./protocol.ts";
import { Runner } from "./runner.ts";
import { StopSignal, type ItemResult, type Source, type SourceContext } from "./source.ts";
import { SOURCE_IDS, createSource } from "./sources/index.ts";
import type { Page } from "playwright-core";

export interface SidecarOptions {
  emit: (ev: Event) => void;
  version?: string;
  sea?: boolean;
  clock?: Clock;
  /** Tests only: the native model reader (the real one loads onnxruntime-node). */
  embedding?: NativeEmbedding;
  /** Tests only: a local page server standing in for the site (loopback http only) and a Chromium to use. */
  testBaseUrl?: string | undefined;
  testBrowserPath?: string | undefined;
  random?: () => number;
}

const SIGN_IN_POLL_MS = 1500;
const isLoopbackHttp = (u: string): boolean => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(u);

export class Sidecar {
  private readonly o: SidecarOptions;
  private readonly limits: Limits;
  private readonly clock: Clock;
  private readonly session = new BrowserSession();
  private readonly embedding: NativeEmbedding;
  private runner: Runner | undefined;
  private runDone: Promise<void> = Promise.resolve();
  private signInTimer: ReturnType<typeof setInterval> | undefined;
  private installing = false;
  /** Ids already done or gone in this process, per source: a second run never repeats them. */
  private readonly handled = new Map<string, Set<string>>();
  /** Per-process secret: a real run must send sha256(nonce + ids), so the token cannot be computed before `ready`. */
  private readonly nonce = newNonce();
  quit = false;

  constructor(options: SidecarOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    if (options.testBaseUrl !== undefined && !isLoopbackHttp(options.testBaseUrl)) {
      throw new Error("the test base URL must be a loopback http address");
    }
    this.limits = options.testBaseUrl === undefined ? limits : testLimits;
    this.embedding = options.embedding ?? new NativeEmbedding({});
    this.session.onClosed = () => this.onWindowClosed();
  }

  /** Handles one stdin line. Never throws: problems become `error` events. */
  async handleLine(line: string): Promise<void> {
    if (!line.trim()) return;
    let cmd: Command;
    try {
      cmd = parseCommand(line, this.limits, this.nonce);
    } catch (e) {
      const err = e as ProtocolError;
      this.o.emit({ type: "error", code: err.code ?? "bad_command", message: String(err.message) });
      return;
    }
    try {
      await this.dispatch(cmd);
    } catch (e) {
      const code = e instanceof BrowserError || e instanceof ProtocolError || e instanceof EmbedError ? e.code : "internal_error";
      this.o.emit({ type: "error", ...(cmd.ref === undefined ? {} : { ref: cmd.ref }), code, message: String((e as Error).message ?? e) });
    }
  }

  /** Stops any run and closes the window. Called when stdin closes. */
  async shutdown(): Promise<void> {
    this.quit = true;
    this.runner?.stop();
    await this.runDone;
    this.stopSignInWatch();
    await this.session.close();
    await this.embedding.unload();
  }

  private async dispatch(cmd: Command): Promise<void> {
    const ref = cmd.ref === undefined ? {} : { ref: cmd.ref };
    switch (cmd.type) {
      case "hello":
        this.o.emit({
          type: "ready",
          ...ref,
          protocol: PROTOCOL_VERSION,
          version: this.o.version ?? "0.0.0",
          sea: this.o.sea ?? false,
          nonce: this.nonce,
          sources: [...SOURCE_IDS],
          browsers: { chrome: browserPath("chrome") !== undefined, chromium: this.chromiumInstalled() },
        });
        return;
      case "install-browser":
        return this.install(cmd.ref);
      case "open-sign-in":
        return this.openSignIn(cmd);
      case "run":
        return this.startRun(cmd);
      case "embed": {
        const vectors = await this.embedding.embed(cmd.texts, cmd.kind, cmd.modelDir, cmd.ortDir);
        const dim = vectors.length / cmd.texts.length;
        this.o.emit({ type: "embed-result", ref: cmd.ref, dim, count: cmd.texts.length, vectors: encodeVectors(vectors) });
        return;
      }
      case "pause":
        this.needRun().pause();
        return;
      case "resume":
        this.needRun().resume();
        return;
      case "stop":
        this.needRun().stop();
        return;
      case "quit":
        await this.shutdown();
        return;
    }
  }

  private needRun(): Runner {
    if (!this.runner || this.runner.isFinished) throw new ProtocolError("no_run", "no run is active");
    return this.runner;
  }

  private chromiumInstalled(): boolean {
    const p = browserPath("chromium");
    return p !== undefined && p !== "" && existsSync(p);
  }

  private source(id: string): Source {
    const s = createSource(id, this.o.testBaseUrl);
    if (!s) throw new ProtocolError("unknown_source", `no script for source "${id}"`);
    return s;
  }

  private async install(ref: string | undefined): Promise<void> {
    if (this.installing) throw new ProtocolError("install_running", "an install is already running");
    this.installing = true;
    const r = ref === undefined ? {} : { ref };
    let last = -1;
    try {
      this.o.emit({ type: "install-progress", ...r, percent: 0, message: "Starting the download" });
      await installChromium((done, total) => {
        const percent = total > 0 ? Math.floor((done / total) * 100) : null;
        if (percent !== null && percent === last) return;
        if (percent !== null) last = percent;
        this.o.emit({ type: "install-progress", ...r, percent, message: "Downloading the browser" });
      });
      if (!this.chromiumInstalled()) throw new Error("the download finished but the browser is not there");
      this.o.emit({ type: "install-done", ...r });
    } catch (e) {
      throw new BrowserError("browser_launch_failed", `install failed: ${String((e as Error).message).split("\n")[0]}`);
    } finally {
      this.installing = false;
    }
  }

  private async openSignIn(cmd: Extract<Command, { type: "open-sign-in" }>): Promise<void> {
    const source = this.source(cmd.source);
    const settings = { ...defaultSettings(this.limits), headless: false };
    const page = await this.session.page({ profileDir: cmd.profileDir, preferChrome: cmd.preferChrome, headless: false, pageTimeoutS: settings.pageTimeoutS, executablePath: this.o.testBrowserPath });
    await page.goto(source.signInUrl(), { waitUntil: "domcontentloaded" }).catch(() => undefined);
    await page.bringToFront().catch(() => undefined);
    this.o.emit({ type: "sign-in-open", ...(cmd.ref === undefined ? {} : { ref: cmd.ref }) });
    this.watchSignIn(source, page, settings, cmd.ref);
  }

  /** Looks at the URL and the page only (never types or reads credentials). Closes the window once signed in. */
  private watchSignIn(source: Source, page: Page, settings: SourceContext["settings"], ref: string | undefined): void {
    this.stopSignInWatch();
    let busy = false;
    this.signInTimer = setInterval(() => {
      if (busy) return;
      busy = true;
      void (async () => {
        try {
          const who = await source.readSignedIn({ page, settings });
          if (who) {
            this.stopSignInWatch();
            this.o.emit({ type: "signed-in", ...(ref === undefined ? {} : { ref }), handle: who.handle });
            if (!this.runner || this.runner.isFinished) await this.session.close();
          }
        } catch {
          // the page is navigating: look again next time
        } finally {
          busy = false;
        }
      })();
    }, SIGN_IN_POLL_MS);
  }

  private stopSignInWatch(): void {
    if (this.signInTimer) clearInterval(this.signInTimer);
    this.signInTimer = undefined;
  }

  private onWindowClosed(): void {
    if (this.signInTimer) {
      this.stopSignInWatch();
      this.o.emit({ type: "sign-in-closed" });
    }
  }

  private async startRun(cmd: Extract<Command, { type: "run" }>): Promise<void> {
    if (this.runner && !this.runner.isFinished) throw new ProtocolError("run_active", "a run is already active");
    const source = this.source(cmd.source);
    const handled = this.handled.get(cmd.source) ?? new Set<string>();
    this.handled.set(cmd.source, handled);
    const pacer = new BrowserPacer(cmd.settings, cmd.history, this.o.random);
    const base = { items: cmd.items, settings: cmd.settings, pacer, clock: this.clock, emit: this.o.emit, alreadyHandled: handled, onHandled: (id: string) => handled.add(id) };

    if (!cmd.execute) {
      // Dry run: nothing is opened, nothing is clicked, nothing waits.
      this.runner = new Runner(base);
      this.runDone = this.runner.run();
      return this.runDone;
    }

    this.stopSignInWatch();
    const open = { profileDir: cmd.profileDir, preferChrome: cmd.preferChrome, headless: cmd.settings.headless, pageTimeoutS: cmd.settings.pageTimeoutS, executablePath: this.o.testBrowserPath };
    let page: Page;
    try {
      page = await this.session.page(open);
    } catch (e) {
      const code = e instanceof BrowserError ? e.code : "browser_launch_failed";
      this.o.emit({ type: "stopped", reason: code === "browser_not_installed" ? "browser_missing" : "browser_failed", code, total: cmd.items.length, done: 0, gone: 0, failed: 0 });
      return;
    }
    const ctx: SourceContext = { page, settings: cmd.settings };
    let runnerRef: Runner | undefined;
    const unguard = await guardNavigation(page, source.allowedOrigin(), () => runnerRef?.halt("unexpected_page", "browser_unexpected_page"));
    let account: string | undefined;
    const act = async (item: WorkItem): Promise<ItemResult> => {
      if (page.isClosed()) throw new StopSignal("stop", "browser_closed", "browser_closed");
      if (account === undefined) {
        const who = await source.checkAccount(ctx);
        if (who.toLowerCase() !== cmd.handle.toLowerCase()) throw new StopSignal("stop", "wrong_account", "x_owner_mismatch");
        account = who;
      }
      return source.act(ctx, cmd.handle, item);
    };
    // The window closes when the run finished or the user stopped it; after any other stop it stays so the user can look.
    const emit = (ev: Event): void => {
      this.o.emit(ev);
      if (ev.type === "stopped") void unguard();
      if (ev.type === "stopped" && (ev.reason === "finished" || ev.reason === "user")) void this.session.close();
    };
    this.runner = new Runner({ ...base, emit, act });
    runnerRef = this.runner;
    this.runDone = this.runner.run();
  }
}

/** While a run is active every page of the window's context may only navigate to the source's own origin, in the main frame and in
 * sub-frames: a navigation elsewhere is aborted before it loads and ends the run. A page opened by the site (a popup or a new tab) is
 * closed at once and ends the run. A redirect that the site itself sends cannot be intercepted; the source script stops the run as soon as
 * the page lands elsewhere. */
async function guardNavigation(page: Page, origin: string, onBlocked: () => void): Promise<() => Promise<void>> {
  const ctx = page.context();
  // Every http(s) request is looked at, because a redirect hop must be checked too, not only the first URL.
  const matcher = (url: URL): boolean => url.protocol.startsWith("http");
  const handler = async (route: import("playwright-core").Route): Promise<void> => {
    const req = route.request();
    if (req.isNavigationRequest() && new URL(req.url()).origin !== origin) {
      onBlocked();
      await route.abort("blockedbyclient");
    } else await route.continue();
  };
  const onPage = (extra: Page): void => {
    if (extra === page) return;
    onBlocked();
    void extra.close({ runBeforeUnload: false }).catch(() => undefined);
  };
  ctx.on("page", onPage);
  await ctx.route(matcher, handler);
  return async () => {
    ctx.off("page", onPage);
    await ctx.unroute(matcher, handler).catch(() => undefined);
  };
}
