// Helpers for the delete tests only (never imported by the app): a made-up archive with Arabic, Arabizi and mixed
// posts, a fake X API on a local port, a fake OAuth listener, a fake browser sidecar and a clock that never really waits.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { type Analysis, type Clock } from "@erase/core";
import { parseArchive, resolveXApiSettings } from "@erase/source-x";
import type { AccountRef } from "../../state/index.ts";
import { PlatformProvider } from "../../platform/context.tsx";
import { memoryPlatform, type MemoryPlatform } from "../../platform/memory.ts";
import type { OAuthListener, Platform, Sidecar, SidecarHandle } from "../../platform/types.ts";
import { createServices, ServicesProvider } from "../../state/index.ts";
import { DeleteSection } from "./DeleteSection.tsx";
import type { DeleteEnv } from "./types.ts";

export const ACCOUNT_ID = "4242";
export const HANDLE = "erase_test";
export const ACCOUNT: AccountRef = { sourceId: "x", accountId: ACCOUNT_ID, handle: HANDLE, key: `x-${ACCOUNT_ID}` };
export const ARABIC = "مرحبا بالعالم، هذا اختبار";
export const ARABIZI = "ana ba7ebak ya sa7bi, 3amel eh?";
export const MIXED = "Today في القاهرة we shipped 🚀 يا جماعة";
export const IDS = ["1800000000000000001", "1800000000000000002", "1800000000000000003"] as const;
const KEPT = "1800000000000000004";

function tweet(id: string, text: string, day: number, reply = false): unknown {
  return {
    tweet: {
      id_str: id,
      id,
      full_text: text,
      created_at: `Mon Jan ${String(day).padStart(2, "0")} 10:00:00 +0000 2024`,
      favorite_count: "0",
      retweet_count: "0",
      lang: "und",
      entities: { hashtags: [], symbols: [], user_mentions: [], urls: [] },
      ...(reply ? { in_reply_to_status_id_str: "99", in_reply_to_screen_name: "someone" } : {}),
    },
  };
}

/** A parsed archive of four posts: Arabic, Arabizi (a reply), mixed, and one that stays. */
export async function makeArchive() {
  const files = new Map<string, string>([
    ["data/account.js", `window.YTD.account.part0 = ${JSON.stringify([{ account: { username: HANDLE, accountId: ACCOUNT_ID, createdAt: "2012-05-01T10:00:00.000Z", accountDisplayName: "Test" } }])}`],
    ["data/tweets.js", `window.YTD.tweets.part0 = ${JSON.stringify([tweet(IDS[0], ARABIC, 1), tweet(IDS[1], ARABIZI, 2, true), tweet(IDS[2], MIXED, 3), tweet(KEPT, "I stay", 4)])}`],
  ]);
  return parseArchive(files);
}

export class FakeClock implements Clock {
  t = Date.now();
  /** While true, `sleep` waits until `release()` (or an abort), so a test can look at the waiting state. */
  hold = false;
  private waiters: Array<() => void> = [];
  now(): number {
    return this.t;
  }
  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted === true) return Promise.resolve();
    if (!this.hold) {
      this.t += ms;
      return new Promise((resolve) => setTimeout(resolve, 0));
    }
    return new Promise((resolve) => {
      const done = (): void => {
        this.waiters = this.waiters.filter((w) => w !== done);
        this.t += ms;
        signal?.removeEventListener("abort", done);
        resolve();
      };
      this.waiters.push(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }
  release(): void {
    this.hold = false;
    for (const w of [...this.waiters]) w();
  }
}

export interface XServerOptions {
  userId?: string;
  username?: string;
}

/** A fake X API on 127.0.0.1: token, revoke, me, delete. It records every request. */
export class FakeXServer {
  deleted: string[] = [];
  requests: string[] = [];
  revoked = 0;
  userId: string;
  username: string;
  /** Answer the next N deletions with 429 and this `retry-after`. */
  rateLimit: { count: number; retryAfterS: number } | null = null;
  /** Answer every deletion with 401. */
  unauthorized = false;
  /** Called after each deletion with its id. */
  onDelete: ((id: string) => void) | null = null;
  private server: Server | null = null;
  port = 0;

  constructor(options: XServerOptions = {}) {
    this.userId = options.userId ?? ACCOUNT_ID;
    this.username = options.username ?? HANDLE;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as { port: number }).port;
  }
  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }
  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? "";
    this.requests.push(`${req.method} ${url.split("?")[0]}`);
    const send = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    req.resume();
    req.on("end", () => {
      if (req.method === "POST" && url.startsWith("/2/oauth2/token")) return send(200, { access_token: `access-${Math.random().toString(36).slice(2)}`, refresh_token: `refresh-${Math.random().toString(36).slice(2)}`, expires_in: 7200 });
      if (req.method === "POST" && url.startsWith("/2/oauth2/revoke")) {
        this.revoked += 1;
        return send(200, { revoked: true });
      }
      if (req.method === "GET" && url.startsWith("/2/users/me")) return send(200, { data: { id: this.userId, username: this.username } });
      const m = /^\/2\/tweets\/(\d+)$/.exec(url);
      if (req.method === "DELETE" && m !== null) {
        if (this.unauthorized) return send(401, {});
        if (this.rateLimit !== null && this.rateLimit.count > 0) {
          this.rateLimit.count -= 1;
          return send(429, {}, { "retry-after": String(this.rateLimit.retryAfterS) });
        }
        this.deleted.push(m[1]!);
        this.onDelete?.(m[1]!);
        return send(200, { data: { deleted: true } });
      }
      return send(404, {});
    });
  }
}

/** A loopback OAuth listener whose redirect the test delivers by hand. */
export class FakeOAuth implements OAuthListener {
  onUrl: ((url: string) => void) | null = null;
  started = 0;
  cancelled = 0;
  async start(options: { ports: number[]; onUrl: (url: string) => void }): Promise<{ port: number }> {
    this.started += 1;
    this.onUrl = options.onUrl;
    return { port: options.ports[0]! };
  }
  async cancel(): Promise<void> {
    this.cancelled += 1;
  }
  /** What X does after the user approves: redirect the browser to the callback with the same `state`. */
  approve(authorizeUrl: string, code = "the-code"): void {
    const state = new URL(authorizeUrl).searchParams.get("state");
    this.onUrl?.(`http://127.0.0.1:53682/callback?code=${code}&state=${state}`);
  }
}

export type SidecarScript = (command: Record<string, unknown>, emit: (event: Record<string, unknown>) => void) => void;

/** A fake browser sidecar: records commands and answers like the real one, as scripted. */
export class FakeSidecar implements Sidecar {
  commands: Array<Record<string, unknown>> = [];
  installed = true;
  signInHandle = HANDLE;
  onRun: SidecarScript | null = null;
  private listeners = new Set<(event: unknown) => void>();
  private exits = new Set<(code: number | null) => void>();

  async start(): Promise<SidecarHandle> {
    return {
      send: async (message) => {
        const command = message as Record<string, unknown>;
        this.commands.push(command);
        setTimeout(() => this.answer(command), 0);
      },
      onEvent: (listener) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      },
      onExit: (listener) => {
        this.exits.add(listener);
        return () => this.exits.delete(listener);
      },
      stop: async () => {},
    };
  }

  emit = (event: Record<string, unknown>): void => {
    for (const l of [...this.listeners]) l(event);
  };

  private answer(command: Record<string, unknown>): void {
    switch (command["type"]) {
      case "hello":
        return this.emit({ type: "ready", protocol: 1, version: "test", sea: false, nonce: "test-nonce-0123456789abcdef", sources: ["x"], browsers: { chrome: this.installed, chromium: false } });
      case "install-browser":
        this.emit({ type: "install-progress", percent: 50, message: "Downloading" });
        this.installed = true;
        return this.emit({ type: "install-done" });
      case "open-sign-in":
        this.emit({ type: "sign-in-open" });
        return this.emit({ type: "signed-in", handle: this.signInHandle });
      case "run":
        return this.onRun?.(command, this.emit);
      default:
        return;
    }
  }
}

export interface Rig {
  platform: MemoryPlatform & Platform;
  oauth: FakeOAuth;
  sidecar: FakeSidecar;
  clock: FakeClock;
  server: FakeXServer;
  env: DeleteEnv;
}

/** A platform with the fakes wired in. Pass `withSidecar: false` for the web case. */
export function makeRig(server: FakeXServer, options: { withSidecar?: boolean; files?: Record<string, string> } = {}): Rig {
  const base = memoryPlatform(options.files === undefined ? {} : { files: options.files });
  const oauth = new FakeOAuth();
  const sidecar = new FakeSidecar();
  const clock = new FakeClock();
  const platform = Object.assign(base, { oauth, ...(options.withSidecar === false ? {} : { sidecar }) });
  return {
    platform,
    oauth,
    sidecar,
    clock,
    server,
    env: { xSettings: resolveXApiSettings({ apiBase: server.url }, { testLoopback: true }), clock, random: () => 0, signInTimeoutMs: 400, profileDir: "/tmp/erase-test-profile" },
  };
}

export async function renderDelete(rig: Rig, ids: readonly string[] = IDS) {
  const archive = await makeArchive();
  const services = createServices(rig.platform);
  services.app.setState({ phase: "ready", account: ACCOUNT, analysis: { archive } as unknown as Analysis });
  const result = render(
    <PlatformProvider platform={rig.platform}>
      <ServicesProvider services={services}>
        <MemoryRouter>
          <DeleteSection
            account={ACCOUNT}
            selection={{ ids, counts: { post: 2, reply: 1, repost: 0, total: ids.length }, keptCount: 1, totalCount: 4 }}
            env={rig.env}
          />
        </MemoryRouter>
      </ServicesProvider>
    </PlatformProvider>,
  );
  return { ...result, services, archive };
}

/** Text of every file in the memory platform. */
export function allFileText(platform: MemoryPlatform): string {
  const decoder = new TextDecoder();
  return [...platform.memory.files.entries()].map(([k, v]) => `${k}\n${decoder.decode(v)}`).join("\n");
}

/** A copy of the platform's files and secrets, as if the app were closed and opened again. */
export function snapshot(platform: MemoryPlatform): { files: Record<string, string>; secrets: Map<string, string> } {
  const decoder = new TextDecoder();
  return {
    files: Object.fromEntries([...platform.memory.files.entries()].map(([k, v]) => [k, decoder.decode(v)])),
    secrets: new Map(platform.memory.secrets),
  };
}
