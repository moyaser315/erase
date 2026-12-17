// Drives the sidecar the way the app does, either in this process or as the real built executable.
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { Sidecar } from "../../src/sidecar.ts";
import type { Event } from "../../src/protocol.ts";

export type Cmd = Record<string, unknown>;

export interface Driver {
  readonly events: Event[];
  send(cmd: Cmd): Promise<void>;
  /** Resolves with the first event (past or future) the predicate accepts. */
  waitFor(pred: (e: Event) => boolean, ms?: number): Promise<Event>;
  /** Everything from now on. */
  mark(): number;
  since(mark: number): Event[];
  closeStdin(): Promise<number | null>;
  child?: ChildProcess;
  dispose(): Promise<void>;
}

export function testChromium(): string | undefined {
  try {
    const p = chromium.executablePath();
    return p && existsSync(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

class Base {
  readonly events: Event[] = [];
  private waiters: { pred: (e: Event) => boolean; resolve: (e: Event) => void }[] = [];
  protected push(e: Event): void {
    this.events.push(e);
    for (const w of [...this.waiters]) {
      if (w.pred(e)) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(e);
      }
    }
  }
  waitFor(pred: (e: Event) => boolean, ms = 30_000): Promise<Event> {
    const past = this.events.find(pred);
    if (past) return Promise.resolve(past);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting; saw ${JSON.stringify(this.events.slice(-8))}`)), ms);
      this.waiters.push({ pred, resolve: (e) => (clearTimeout(timer), resolve(e)) });
    });
  }
  mark(): number {
    return this.events.length;
  }
  since(mark: number): Event[] {
    return this.events.slice(mark);
  }
}

export function inProcessDriver(opts: { baseUrl: string; browserPath: string }): Driver {
  class D extends Base implements Driver {
    private readonly sidecar = new Sidecar({
      emit: (e) => this.push(e),
      testBaseUrl: opts.baseUrl,
      testBrowserPath: opts.browserPath,
    });
    send(cmd: Cmd): Promise<void> {
      return this.sidecar.handleLine(JSON.stringify(cmd));
    }
    async closeStdin(): Promise<number | null> {
      await this.sidecar.shutdown();
      return 0;
    }
    async dispose(): Promise<void> {
      await this.sidecar.shutdown();
    }
  }
  return new D();
}

export function processDriver(command: string, args: string[], env: Record<string, string>): Driver {
  class D extends Base implements Driver {
    readonly child: ChildProcess = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...env } });
    private exited: Promise<number | null>;
    constructor() {
      super();
      createInterface({ input: this.child.stdout as NodeJS.ReadableStream }).on("line", (l) => this.push(JSON.parse(l) as Event));
      this.exited = new Promise((r) => this.child.on("exit", (code) => r(code)));
    }
    async send(cmd: Cmd): Promise<void> {
      this.child.stdin?.write(JSON.stringify(cmd) + "\n");
    }
    async closeStdin(): Promise<number | null> {
      this.child.stdin?.end();
      return this.exited;
    }
    async dispose(): Promise<void> {
      if (this.child.exitCode === null) {
        this.child.stdin?.end();
        const t = setTimeout(() => this.child.kill("SIGKILL"), 15_000);
        await this.exited;
        clearTimeout(t);
      }
    }
  }
  return new D();
}
