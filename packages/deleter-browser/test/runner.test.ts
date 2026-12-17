import { describe, expect, it } from "vitest";
import { FakeClock } from "../src/clock.ts";
import { defaultSettings, type BrowserSettings } from "../src/limits.ts";
import { BrowserPacer } from "../src/pacer.ts";
import type { Event, WorkItem } from "../src/protocol.ts";
import { Runner } from "../src/runner.ts";
import { StopSignal, type ItemResult } from "../src/source.ts";

const items = (...ids: string[]): WorkItem[] => ids.map((id) => ({ id, kind: "post" }));

function setup(over: Partial<BrowserSettings> = {}, history: number[] = []) {
  const clock = new FakeClock();
  const settings = { ...defaultSettings(), minDelayS: 4, maxDelayS: 4, ...over };
  const pacer = new BrowserPacer(settings, history, () => 0);
  const events: Event[] = [];
  const handled = new Set<string>();
  const starts: number[] = [];
  const make = (list: WorkItem[], act: (i: WorkItem) => Promise<ItemResult>) =>
    new Runner({
      items: list, settings, pacer, clock, emit: (e) => events.push(e), alreadyHandled: handled, onHandled: (id) => handled.add(id),
      act: async (i) => (starts.push(clock.now()), act(i)),
    });
  return { clock, events, handled, starts, make, settings, pacer };
}
const itemEvents = (events: Event[]) => events.filter((e) => e.type === "item");
const last = (events: Event[]) => events[events.length - 1];

describe("runner pacing (fake clock)", () => {
  it("spaces actions by the pause, with a long pause after every few", async () => {
    const t = setup({ longPauseEvery: 3, longPauseS: 100 });
    await t.make(items("1", "2", "3", "4"), async () => ({ status: "done" })).run();
    const gaps = t.starts.slice(1).map((s, i) => (s - (t.starts[i] as number)) / 1000);
    expect(gaps).toEqual([4, 4, 100]);
    expect(last(t.events)).toMatchObject({ type: "stopped", reason: "finished", done: 4, total: 4 });
  });

  it("never starts an action before the hourly cap allows it", async () => {
    const t = setup({ maxPerHour: 2, minDelayS: 0, maxDelayS: 0 });
    await t.make(items("1", "2", "3"), async () => ({ status: "done" })).run();
    expect(((t.starts[2] as number) - (t.starts[0] as number)) / 1000).toBeGreaterThanOrEqual(3600);
  });

  it("counts earlier actions passed as history", async () => {
    const now = new FakeClock().now() / 1000;
    const t = setup({ maxPerHour: 2, minDelayS: 0, maxDelayS: 0 }, [now - 60, now - 30]);
    await t.make(items("1"), async () => ({ status: "done" })).run();
    expect((t.starts[0] as number) / 1000).toBeGreaterThanOrEqual(now - 60 + 3600);
  });

  it("a dry run opens nothing and waits for nothing", async () => {
    const clock = new FakeClock();
    const settings = defaultSettings();
    const events: Event[] = [];
    await new Runner({ items: items("1", "2"), settings, pacer: new BrowserPacer(settings, []), clock, emit: (e) => events.push(e) }).run();
    expect(clock.sleeps).toEqual([]);
    expect(itemEvents(events).map((e) => e.type === "item" && e.status)).toEqual(["dry_run", "dry_run"]);
    expect(last(events)).toMatchObject({ type: "stopped", reason: "finished" });
  });
});

describe("stop rules", () => {
  it.each([
    ["rate_limited", "browser_rate_limited"],
    ["error_page", "browser_error_page"],
    ["unexpected_page", "browser_unexpected_page"],
    ["wrong_account", "x_owner_mismatch"],
    ["browser_closed", "browser_closed"],
  ])("stops the run on %s and leaves the rest untouched", async (reason, code) => {
    const t = setup();
    const done: string[] = [];
    await t.make(items("1", "2", "3"), async (i) => {
      if (i.id === "2") throw new StopSignal("stop", reason, code);
      done.push(i.id);
      return { status: "done" };
    }).run();
    expect(done).toEqual(["1"]);
    expect(last(t.events)).toMatchObject({ type: "stopped", reason, code, done: 1, total: 3 });
    expect(t.events.filter((e) => e.type === "stopped")).toHaveLength(1);
  });

  it("stops after the configured number of failed items in a row, but not for scattered failures", async () => {
    const t = setup({ maxConsecutiveErrors: 3 });
    const seen: string[] = [];
    const fail = new Set(["1", "2", "4", "5", "6"]);
    await t.make(items("1", "2", "3", "4", "5", "6", "7"), async (i) => {
      seen.push(i.id);
      return fail.has(i.id) ? { status: "failed", code: "browser_selector_missing" } : { status: "done" };
    }).run();
    expect(seen).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(last(t.events)).toMatchObject({ reason: "too_many_errors", failed: 5, done: 1 });
  });

  it("an unexpected exception stops the run as browser_failed", async () => {
    const t = setup();
    await t.make(items("1", "2"), async () => {
      throw new Error("boom");
    }).run();
    expect(last(t.events)).toMatchObject({ reason: "browser_failed", done: 0 });
  });

  it("a login wall asks the user, waits, and retries the same item after resume", async () => {
    const t = setup();
    let blocked = true;
    const calls: string[] = [];
    const runner = t.make(items("1", "2"), async (i) => {
      calls.push(i.id);
      if (i.id === "1" && blocked) throw new StopSignal("needs-user", "login", "browser_login_required");
      return { status: "done" };
    });
    const running = runner.run();
    await new Promise((r) => setTimeout(r, 10));
    expect(t.events.find((e) => e.type === "needs-user")).toMatchObject({ reason: "login", code: "browser_login_required", itemId: "1" });
    expect(calls).toEqual(["1"]);
    expect(t.events.some((e) => e.type === "stopped")).toBe(false);
    blocked = false;
    runner.resume();
    await running;
    expect(calls).toEqual(["1", "1", "2"]);
    expect(last(t.events)).toMatchObject({ reason: "finished", done: 2 });
  });

  it("stop while waiting for the user ends the run", async () => {
    const t = setup();
    const runner = t.make(items("1", "2"), async () => {
      throw new StopSignal("needs-user", "login", "browser_login_required");
    });
    const running = runner.run();
    await new Promise((r) => setTimeout(r, 10));
    runner.stop();
    await running;
    expect(last(t.events)).toMatchObject({ reason: "user", done: 0 });
  });
});

describe("pause, resume and not repeating", () => {
  it("pause finishes the current action, then holds; resume continues with the next item", async () => {
    const t = setup();
    const seen: string[] = [];
    let runner: Runner;
    runner = t.make(items("1", "2", "3"), async (i) => {
      seen.push(i.id);
      if (i.id === "1") runner.pause();
      return { status: "done" };
    });
    const running = runner.run();
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual(["1"]);
    expect(t.events.some((e) => e.type === "progress" && e.state === "paused")).toBe(true);
    runner.resume();
    await running;
    expect(seen).toEqual(["1", "2", "3"]);
    expect(last(t.events)).toMatchObject({ reason: "finished", done: 3 });
  });

  it("stop ends after the current action and the next run skips what was already handled", async () => {
    const t = setup();
    const acted: string[] = [];
    let first: Runner;
    first = t.make(items("1", "2", "3"), async (i) => {
      acted.push(i.id);
      if (i.id === "2") first.stop();
      return i.id === "2" ? { status: "gone" } : { status: "done" };
    });
    await first.run();
    expect(last(t.events)).toMatchObject({ reason: "user", done: 1, gone: 1 });
    const second = t.make(items("1", "2", "3"), async (i) => {
      acted.push(i.id);
      return { status: "done" };
    });
    await second.run();
    expect(acted).toEqual(["1", "2", "3"]); // 1 and 2 were not repeated
    expect(itemEvents(t.events).filter((e) => e.type === "item" && e.status === "skipped").map((e) => e.type === "item" && e.id)).toEqual(["1", "2"]);
  });

  it("a stop during the pause between actions wakes up at once", async () => {
    const t = setup({ minDelayS: 60, maxDelayS: 60 });
    let runner: Runner;
    const seen: string[] = [];
    runner = t.make(items("1", "2"), async (i) => {
      seen.push(i.id);
      queueMicrotask(() => runner.stop());
      return { status: "done" };
    });
    await runner.run();
    expect(seen).toEqual(["1"]);
    expect(last(t.events)).toMatchObject({ reason: "user" });
  });
});
