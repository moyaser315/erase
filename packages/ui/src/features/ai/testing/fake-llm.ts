// Test helpers: a fake Ollama / OpenAI-compatible server on 127.0.0.1 (never a real LLM), a platform whose
// fetcher maps Ollama's fixed address to it, and a core worker that behaves like the real one (host proxy).
import { createWorkerHandler, createHostClient, FakeEmbedder } from "@erase/core";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { memoryPlatform, type MemoryPlatform } from "../../../platform/memory.ts";
import { sourceRegistry } from "../../../sources/engine.ts";
import { createServices, type Services } from "../../../state/services.tsx";
import { summarizeArchive } from "../../../state/summary.ts";
import type { Handler, Recorded } from "./fake-ollama.ts";
import type { WorkerLike } from "../../../worker/bridge.ts";
import { createCoreWorker } from "../../../worker/clients.ts";

export interface FakeServer {
  url: string;
  requests: Recorded[];
  close(): Promise<void>;
}

export async function startServer(handler: Handler): Promise<FakeServer> {
  const requests: Recorded[] = [];
  const server: Server = createServer((req: IncomingMessage, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const raw = Buffer.concat(chunks).toString("utf8");
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = String(v);
      const recorded: Recorded = { method: req.method ?? "", path: req.url ?? "", headers, body: raw === "" ? null : JSON.parse(raw) };
      const index = requests.length;
      requests.push(recorded);
      const reply = await handler(recorded, index);
      if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
      if (res.destroyed) return;
      if (reply.lines) {
        res.writeHead(reply.status ?? 200, { "content-type": "application/x-ndjson" });
        for (const line of reply.lines) {
          res.write(`${line}\n`);
          if (reply.lineDelayMs) await new Promise((r) => setTimeout(r, reply.lineDelayMs));
        }
        res.end();
        return;
      }
      res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
      res.end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body ?? {}));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A memory platform whose raw transport sends Ollama's address (`localhost:11434`) to the fake server. */
export function platformFor(server: FakeServer | null, extra: { files?: Record<string, string> } = {}): MemoryPlatform {
  const target = server?.url ?? "http://127.0.0.1:1"; // a closed port: "nothing is running"
  const rewrite = (input: string | URL | Request): string => String(input).replace("http://localhost:11434", target);
  return memoryPlatform({
    ...extra,
    fetch: ((input: string | URL | Request, init?: RequestInit) => fetch(rewrite(input), init)) as typeof fetch,
  });
}

/** A worker like the real `worker.ts`: host proxy for network and label cache, hash embedder, same thread. */
export function hostedWorker(): WorkerLike {
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      const copy = structuredClone(message);
      setTimeout(() => {
        if (host.receive(copy)) return;
        void handle(copy, (response) => setTimeout(() => worker.onmessage?.({ data: structuredClone(response) }), 0));
      }, 0);
    },
    terminate() {},
  };
  const host = createHostClient((message) => setTimeout(() => worker.onmessage?.({ data: structuredClone(message) }), 0));
  const handle = createWorkerHandler({ sources: sourceRegistry, createEmbedder: () => new FakeEmbedder(), fetcher: host.fetcher, labelCache: host.labelCache });
  return worker;
}

export function testServices(platform: MemoryPlatform): Services {
  return createServices(platform, { coreWorker: () => createCoreWorker(hostedWorker), saveDelayMs: 5 });
}

/** The small synthetic archive (made-up posts) as a folder pick. */
export function syntheticPick(name: "small" | "full" = "small") {
  const dir = join(import.meta.dirname, "../../../../../../fixtures/synthetic", name, "data");
  const files = new Map<string, string>();
  for (const file of readdirSync(dir)) if (file.endsWith(".js")) files.set(`data/${file}`, readFileSync(join(dir, file), "utf8"));
  return { kind: "folder" as const, name, files };
}

/** Opens the synthetic archive as the open account of `services`. */
export async function openSynthetic(services: Services, name: "small" | "full" = "small"): Promise<void> {
  const pick = syntheticPick(name);
  const summary = summarizeArchive(await sourceRegistry.parse(pick.files));
  await services.app.getState().startAccount(summary, pick);
}

export { fakeOllama, FAKE_TOPICS, type FakeOllamaOptions, type Handler, type Recorded, type Reply } from "./fake-ollama.ts";
