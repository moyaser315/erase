import { createRoot } from "react-dom/client";
import type { Analysis } from "@erase/core";
import { parseArchive, resolveXApiSettings } from "@erase/source-x";
import "./harness.css";
import { memoryPlatform } from "../../../platform/memory.ts";
import { PlatformProvider } from "../../../platform/context.tsx";
import type { Platform, Sidecar, SidecarHandle } from "../../../platform/types.ts";
import { createServices, ServicesProvider } from "../../../state/index.ts";
import { DeleteSection } from "../DeleteSection.tsx";

// ?connected=1 (already signed in to the API)  ?sidecar=1 (browser helper present)  ?limit=1 (X answers 429)  ?n=40
const q = new URLSearchParams(location.search);
const N = Number(q.get("n") ?? "12");
const ACCOUNT_ID = "4242";
const TEXTS = ["مرحبا بالعالم، هذا اختبار", "ana ba7ebak ya sa7bi, 3amel eh?", "Today في القاهرة we shipped 🚀 يا جماعة", "Shipping a small thing today.", "كان يوماً طويلاً في العمل"];

const ids = Array.from({ length: N }, (_, i) => String(1800000000000000000n + BigInt(i + 1)));
const tweets = ids.map((id, i) => ({
  tweet: {
    id_str: id,
    id,
    full_text: TEXTS[i % TEXTS.length],
    created_at: `Mon Jan ${String((i % 27) + 1).padStart(2, "0")} 10:00:00 +0000 2024`,
    favorite_count: String(i % 7),
    retweet_count: "0",
    lang: "und",
    entities: { hashtags: [], symbols: [], user_mentions: [], urls: [] },
  },
}));
const files = new Map<string, string>([
  ["data/account.js", `window.YTD.account.part0 = ${JSON.stringify([{ account: { username: "erase_demo", accountId: ACCOUNT_ID, createdAt: "2012-05-01T10:00:00.000Z", accountDisplayName: "Erase Demo" } }])}`],
  ["data/tweets.js", `window.YTD.tweets.part0 = ${JSON.stringify(tweets)}`],
]);

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  if (url.includes("/oauth2/token")) return json(200, { access_token: "a", refresh_token: "r", expires_in: 7200 });
  if (url.includes("/users/me")) return json(200, { data: { id: ACCOUNT_ID, username: "erase_demo" } });
  if (method === "DELETE") return q.get("limit") === "1" ? json(429, {}, { "retry-after": "660" }) : json(200, { data: { deleted: true } });
  return json(404, {});
};

let deliver: ((url: string) => void) | null = null;
const oauth = {
  async start(o: { ports: number[]; onUrl: (url: string) => void }) {
    deliver = o.onUrl;
    return { port: o.ports[0]! };
  },
  async cancel() {},
};
(window as unknown as Record<string, unknown>).__approve = (authorizeUrl: string) => {
  deliver?.(`http://127.0.0.1:53682/callback?code=c&state=${new URL(authorizeUrl).searchParams.get("state")}`);
};

const listeners = new Set<(e: unknown) => void>();
const emit = (e: unknown): void => void setTimeout(() => listeners.forEach((l) => l(e)), 50);
const sidecar: Sidecar = {
  async start(): Promise<SidecarHandle> {
    return {
      async send(m) {
        const c = m as { type: string; items?: Array<{ id: string; kind: string }> };
        if (c.type === "hello") emit({ type: "ready", protocol: 1, version: "demo", sea: false, nonce: "demo-nonce", sources: ["x"], browsers: { chrome: true, chromium: false } });
        if (c.type === "open-sign-in") {
          emit({ type: "sign-in-open" });
          emit({ type: "signed-in", handle: "erase_demo" });
        }
        if (c.type === "run") emit({ type: "progress", state: "waiting-pace", dryRun: false, total: N, done: 0, gone: 0, failed: 0, nextActionAt: Date.now() + 7000 });
      },
      onEvent: (l) => (listeners.add(l), () => listeners.delete(l)),
      onExit: () => () => {},
      async stop() {},
    };
  },
};

async function main(): Promise<void> {
  const base = memoryPlatform({ fetch: fakeFetch });
  const platform: Platform = Object.assign(base, { oauth }, q.get("sidecar") === "1" ? { sidecar } : {});
  if (q.get("connected") === "1") {
    base.memory.secrets.set("x-api:client-id", "clientIdForDemo0123456789");
    base.memory.secrets.set("x-api:session:x-4242", JSON.stringify({ token: { accessToken: "demo", refreshToken: "demo", expiresAt: null }, userId: ACCOUNT_ID, username: "erase_demo" }));
  }
  const archive = await parseArchive(files);
  const services = createServices(platform);
  const account = { sourceId: "x", accountId: ACCOUNT_ID, handle: "erase_demo", key: `x-${ACCOUNT_ID}` };
  services.app.setState({ phase: "ready", account, analysis: { archive } as unknown as Analysis });
  (window as unknown as Record<string, unknown>).__platform = platform;
  createRoot(document.getElementById("root")!).render(
    <PlatformProvider platform={platform}>
      <ServicesProvider services={services}>
        <div className="mx-auto max-w-4xl p-6">
          <DeleteSection
            account={account}
            selection={{ ids, counts: { post: N, reply: 0, repost: 0, total: N }, keptCount: 3, totalCount: N + 3 }}
            env={{ xSettings: resolveXApiSettings({ apiBase: "http://127.0.0.1:9" }, { testLoopback: true }), profileDir: "/tmp/erase-demo-profile" }}
          />
        </div>
      </ServicesProvider>
    </PlatformProvider>,
  );
}
void main();
