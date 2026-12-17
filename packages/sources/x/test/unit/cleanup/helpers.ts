// Test doubles for deletion: a real HTTP server on 127.0.0.1 that speaks the X endpoints, a fake clock, and
// small builders. Nothing here talks to the real X.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DeletionQueue,
  MemoryQueueStorage,
  XClient,
  confirmationPhrase,
  countDeletions,
  createApiRunner,
  fetcherFrom,
  prepareDeletionRun,
  resolveXApiSettings,
  selectionHash,
  totalDeletions,
  type ArchiveView,
  type Clock,
  type DeleteSelection,
  type DeletionRunner,
  type PreparedRun,
  type RunProgress,
  type XApiSettings,
  type XToken,
} from "./core-and-x.ts";
import type { PostKind } from "@erase/core";

export const OWNER_ID = "4242";
export const OWNER_HANDLE = "erase_test";
export const TEXTS = ["الحمد لله على كل حال", "ana msh 3aref leh keda", "Shipping today 🚀 مع الفريق"];
export const START_MS = 1_000_000_000;
export const INTERVAL = 18; // 900 s / 50 requests

/** A clock that moves only when someone sleeps; every sleep is recorded. */
export class FakeClock implements Clock {
  t = START_MS;
  sleeps: number[] = [];
  now(): number {
    return this.t;
  }
  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted === true) return Promise.resolve();
    this.sleeps.push(ms);
    this.t += Math.max(0, ms);
    return Promise.resolve();
  }
  get nowS(): number {
    return this.t / 1000;
  }
}

export interface Recorded {
  /** Fake-clock time in seconds when the server got it. */
  at: number;
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  form: Record<string, string>;
}

export interface Reply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** X's endpoints for one account: token, revoke, me, delete, lookup, unrepost. */
export class FakeX {
  userId = OWNER_ID;
  username = OWNER_HANDLE;
  /** repost id -> reposted post id */
  sources = new Map<string, string>();
  /** post ids X answers 404 for */
  missing = new Set<string>();
  route: (req: Recorded) => Reply | null = () => null;
  requests: Recorded[] = [];
  url = "";
  private tokens = 0;
  private server: Server | null = null;
  private readonly clock: FakeClock;

  constructor(clock: FakeClock) {
    this.clock = clock;
  }

  api(): Recorded[] {
    return this.requests.filter((r) => !r.path.startsWith("/2/oauth2/"));
  }

  endpoint(r: Recorded): string {
    if (r.path.includes("/retweets/")) return "unrepost";
    const known: Record<string, string> = { "/2/users/me": "me", "/2/tweets": "lookup", "/2/oauth2/token": "token" };
    return known[r.path] ?? "delete";
  }

  count(name: string): number {
    return this.requests.filter((r) => this.endpoint(r) === name).length;
  }

  gaps(name: string): number[] {
    const times = this.requests.filter((r) => this.endpoint(r) === name).map((r) => r.at);
    return times.slice(1).map((t, i) => t - (times[i] ?? 0));
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      void this.handle(req).then((reply) => {
        res.writeHead(reply.status ?? 200, { "content-type": "application/json", ...(reply.headers ?? {}) });
        res.end(JSON.stringify(reply.body ?? {}));
      });
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (server === null) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage): Promise<Reply> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const url = new URL(req.url ?? "/", "http://x");
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(",") : (v ?? "");
    const recorded: Recorded = {
      at: this.clock.nowS,
      method: req.method ?? "GET",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers,
      form: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8"))),
    };
    this.requests.push(recorded);
    return this.route(recorded) ?? this.answer(recorded);
  }

  private answer(req: Recorded): Reply {
    if (req.path === "/2/oauth2/token") {
      this.tokens += 1;
      return {
        body: { access_token: `access-${this.tokens}`, refresh_token: `refresh-${this.tokens}`, expires_in: 7200 },
      };
    }
    if (req.path === "/2/oauth2/revoke") return { body: { revoked: true } };
    if (req.path === "/2/users/me") {
      return { body: { data: { id: this.userId, username: this.username, name: "Erase Test" } } };
    }
    const del = /^\/2\/tweets\/(\d+)$/.exec(req.path);
    if (del !== null) {
      if (this.missing.has(del[1] ?? "")) return { status: 404, body: { title: "Not Found Error" } };
      return { body: { data: { deleted: true } } };
    }
    if (req.path === "/2/tweets") {
      const ids = (req.query["ids"] ?? "").split(",");
      const data = ids
        .filter((i) => this.sources.has(i))
        .map((i) => ({
          id: i,
          text: "RT @someone: نص عربي و kalam 3arabizi",
          referenced_tweets: [{ type: "retweeted", id: this.sources.get(i) }],
        }));
      const errors = ids.filter((i) => !this.sources.has(i)).map((i) => ({ resource_id: i, title: "Not Found Error" }));
      return { body: data.length > 0 ? { data, errors } : { errors } };
    }
    if (/^\/2\/users\/\d+\/retweets\/\d+$/.test(req.path)) return { body: { data: { retweeted: false } } };
    return { status: 404, body: {} };
  }
}

export async function startFakeX(clock: FakeClock): Promise<FakeX> {
  const x = new FakeX(clock);
  await x.start();
  return x;
}

export function settingsFor(x: FakeX, overrides: Partial<XApiSettings> = {}): XApiSettings {
  return resolveXApiSettings({ apiBase: x.url, ...overrides }, { testLoopback: true });
}

export function token(overrides: Partial<XToken> = {}): XToken {
  return { accessToken: "a1", refreshToken: "r1", expiresAt: null, ...overrides };
}

export function makeClient(
  x: FakeX,
  clock: Clock,
  extra: {
    settings?: XApiSettings;
    credentials?: { clientId: string; clientSecret?: string | null } | null;
    token?: XToken | null;
    saved?: XToken[];
  } = {},
): XClient {
  return new XClient({
    settings: extra.settings ?? settingsFor(x),
    fetcher: fetcherFrom(fetch),
    credentials: extra.credentials === undefined ? { clientId: "cid" } : extra.credentials,
    token: extra.token === undefined ? token() : extra.token,
    clock,
    onToken: (t) => {
      extra.saved?.push(t);
    },
  });
}

export function selectionOf(...items: Array<[string, PostKind]>): DeleteSelection {
  return { account_id: OWNER_ID, items: items.map(([id, kind]) => ({ id, kind })) };
}

export function viewOf(...items: Array<[string, PostKind]>): ArchiveView {
  return {
    accountId: OWNER_ID,
    username: OWNER_HANDLE,
    posts: new Map(items.map(([id, kind], n) => [id, { kind, text: TEXTS[n % TEXTS.length] ?? "" }])),
    deletedIds: new Set(),
  };
}

export const MIXED: Array<[string, PostKind]> = [
  ["101", "post"],
  ["901", "repost"],
  ["102", "reply"],
  ["103", "post"],
  ["902", "repost"],
  ["104", "post"],
];

export interface Harness {
  x: FakeX;
  clock: FakeClock;
  storage: MemoryQueueStorage;
  queue: DeletionQueue;
  selection: DeleteSelection;
  view: ArchiveView;
  settings: XApiSettings;
  progress: RunProgress[];
  backups: string[][];
  prepare(): Promise<PreparedRun>;
  runner(prepared: PreparedRun, client?: XClient): DeletionRunner;
}

/** A queue, a client and a runner factory wired to the fake X. Reuse `storage` to simulate a new process. */
export async function harness(
  x: FakeX,
  clock: FakeClock,
  items: Array<[string, PostKind]> = MIXED,
  options: { overrides?: Partial<XApiSettings>; storage?: MemoryQueueStorage } = {},
): Promise<Harness> {
  const storage = options.storage ?? new MemoryQueueStorage();
  const queue = await DeletionQueue.open(storage, () => clock.t);
  const selection = selectionOf(...items);
  const view = viewOf(...items);
  const settings = settingsFor(x, { backoffJitter: 0, ...options.overrides });
  const progress: RunProgress[] = [];
  const backups: string[][] = [];
  return {
    x,
    clock,
    storage,
    queue,
    selection,
    view,
    settings,
    progress,
    backups,
    async prepare() {
      const total = totalDeletions(countDeletions(selection, view, queue.entries()));
      return prepareDeletionRun({
        selection,
        view,
        queue,
        execute: true,
        typedPhrase: confirmationPhrase(total),
        confirmedSelection: await selectionHash(selection),
        backup: (req) => {
          backups.push(req.ids);
          return Promise.resolve();
        },
      });
    },
    runner(prepared, client) {
      return createApiRunner({
        prepared,
        client: client ?? makeClient(x, clock, { settings }),
        view,
        settings,
        clock,
        random: () => 0,
        onProgress: (p) => progress.push(p),
      });
    },
  };
}

export async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof Error && "code" in error ? String((error as { code: unknown }).code) : "other";
  }
}
