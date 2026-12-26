import { describe, expect, it } from "vitest";
import { defaultSettings } from "../src/limits.ts";
import { BrowserPacer } from "../src/pacer.ts";

const s = (o: Partial<ReturnType<typeof defaultSettings>> = {}) => ({ ...defaultSettings(), ...o });

describe("BrowserPacer", () => {
  it("waits the minimum delay after an action, a long pause after every few", () => {
    const p = new BrowserPacer(s({ longPauseEvery: 3, longPauseS: 120, minDelayS: 4, maxDelayS: 4 }), [], () => 0);
    expect(p.readyAt()).toBe(0);
    p.record(1000, 1001);
    expect(p.readyAt()).toBe(1005);
    p.record(1005, 1006);
    expect(p.readyAt()).toBe(1010);
    p.record(1010, 1010);
    expect(p.readyAt()).toBe(1130); // third action: long pause
  });

  it("draws the pause between min and max", () => {
    const p = new BrowserPacer(s({ minDelayS: 4, maxDelayS: 9 }), [], () => 0.5);
    p.record(0, 0);
    expect(p.readyAt()).toBe(6.5);
  });

  it("holds the hourly cap over a sliding window", () => {
    const p = new BrowserPacer(s({ maxPerHour: 3, minDelayS: 0, maxDelayS: 0 }), [], () => 0);
    for (const t of [100, 200, 300]) p.record(t, t);
    expect(p.readyAt()).toBe(100 + 3600);
    p.record(3700, 3700);
    expect(p.readyAt()).toBe(200 + 3600);
  });

  it("holds the daily cap and counts the history from earlier runs", () => {
    const history = [10, 20, 30];
    const p = new BrowserPacer(s({ maxPerDay: 3, maxPerHour: 120, minDelayS: 0, maxDelayS: 0 }), history, () => 0);
    expect(p.readyAt()).toBe(10 + 86400);
  });

  it("forgets actions older than a day", () => {
    const p = new BrowserPacer(s({ maxPerDay: 2, minDelayS: 0, maxDelayS: 0 }), [1, 80000], () => 0);
    p.record(90000, 90000);
    expect(p.readyAt()).toBe(80000 + 86400); // the action at 1 fell out of the window
  });
});
