// Entry point: JSON lines on stdin -> events on stdout. Closing stdin (the app exited) closes the window and exits.
import { createInterface } from "node:readline";
import { Sidecar } from "./sidecar.ts";
import { encodeEvent } from "./protocol.ts";

declare const require: (id: string) => { isSea(): boolean };
const isSea = (): boolean => {
  try {
    return require("node:sea").isSea();
  } catch {
    return false;
  }
};

// stdout carries protocol lines only: anything a library prints goes to stderr.
const write = process.stdout.write.bind(process.stdout);
console.log = console.info = console.warn = console.debug = (...args: unknown[]): void => {
  process.stderr.write(args.map(String).join(" ") + "\n");
};

// The test hooks exist only outside the release build: in the single executable they are ignored, so a launcher's
// environment can never lower the delay floors or point a real run at another site.
const sea = isSea();
const sidecar = new Sidecar({
  emit: (ev) => void write(encodeEvent(ev)),
  version: process.env.ERASE_DELETER_VERSION ?? "0.0.0",
  sea,
  testBaseUrl: sea ? undefined : process.env.ERASE_DELETER_TEST_BASE_URL,
  testBrowserPath: sea ? undefined : process.env.ERASE_DELETER_TEST_BROWSER_PATH,
});

let closing = false;
async function shutdown(code: number): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    await sidecar.shutdown();
  } finally {
    process.exit(code);
  }
}

// Commands run in order, one at a time, except those that must act while a run is going, and `embed`, which has its
// own queue and must not wait behind a browser install or sign-in.
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const LIVE = /"type"\s*:\s*"(pause|resume|stop|quit|embed)"/;
let chain: Promise<void> = Promise.resolve();
rl.on("line", (line) => {
  const live = LIVE.test(line);
  const task = (): Promise<void> => sidecar.handleLine(line).then(() => (sidecar.quit ? shutdown(0) : undefined));
  if (live) void task();
  else chain = chain.then(task);
});
rl.on("close", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
process.on("SIGINT", () => void shutdown(0));
process.on("uncaughtException", (e) => {
  process.stderr.write(`uncaught: ${String(e)}\n`);
  void shutdown(1);
});
