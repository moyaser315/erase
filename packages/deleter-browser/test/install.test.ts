// The one-time browser download, against a LOCAL server that stands in for Playwright's CDN and serves a tiny fake
// archive. Needs the built executable (the download is patched to run in-process there). macOS arm64 only.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Event } from "../src/protocol.ts";
import { processDriver } from "./helpers/driver.ts";

const triple = execFileSync("node", [path.resolve(import.meta.dirname, "../scripts/triple.mjs")]).toString().trim();
const binary = path.resolve(import.meta.dirname, "..", "dist", `deleter-browser-${triple}`);
const applicable = process.env.ERASE_SEA === "1" && triple === "aarch64-apple-darwin" && existsSync(binary);

describe.skipIf(!applicable)("install-browser (local download host)", () => {
  it("downloads and unpacks the browser in the single executable, reporting progress, and then reports it installed", async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "erase-install-"));
    const stage = path.join(tmp, "stage");
    const exe = path.join(stage, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing");
    mkdirSync(path.dirname(exe), { recursive: true });
    writeFileSync(exe, "#!/bin/sh\nexit 0\n".padEnd(2_000_000, "#")); // big enough for several progress ticks
    const zip = path.join(tmp, "browser.zip");
    execFileSync("zip", ["-qr", zip, "chrome-mac-arm64"], { cwd: stage });
    const body = readFileSync(zip);
    const requested: string[] = [];
    const server = createServer((req, res) => {
      requested.push(req.url ?? "");
      res.writeHead(200, { "content-length": body.length, "content-type": "application/zip" });
      res.end(body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const d = processDriver(binary, [], {
      PLAYWRIGHT_DOWNLOAD_HOST: `http://127.0.0.1:${port}`,
      PLAYWRIGHT_BROWSERS_PATH: path.join(tmp, "browsers"),
    });
    try {
      await d.send({ type: "hello", protocol: 1 });
      const before = (await d.waitFor((e) => e.type === "ready")) as Extract<Event, { type: "ready" }>;
      expect(before.browsers.chromium).toBe(false);
      await d.send({ type: "install-browser", ref: "i" });
      await d.waitFor((e) => e.type === "install-done" || e.type === "error", 60_000);
      const kinds = d.events.map((e) => e.type);
      expect(kinds).toContain("install-done");
      expect(d.events.some((e) => e.type === "install-progress" && typeof e.percent === "number" && e.percent > 0)).toBe(true);
      expect(requested.length).toBeGreaterThan(0);
      const mark = d.mark();
      await d.send({ type: "hello", protocol: 1 });
      await d.waitFor((e) => e.type === "ready" && d.events.indexOf(e) >= mark);
      const after = d.since(mark).find((e) => e.type === "ready") as Extract<Event, { type: "ready" }>;
      expect(after.browsers.chromium).toBe(true);
    } finally {
      await d.dispose();
      await new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r())));
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
