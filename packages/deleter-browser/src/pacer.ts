// Browser pacing, ported from the prototype's `BrowserPacer`: a random pause after every action, a long pause after
// every few, and hard caps per hour and per 24 hours over a sliding window. Times are epoch seconds.
import type { BrowserSettings } from "./limits.ts";

const HOUR_S = 3600;
const DAY_S = 86400;

export class BrowserPacer {
  private readonly times: number[] = [];
  private next = 0;
  private count = 0;

  private readonly settings: BrowserSettings;
  private readonly random: () => number;

  constructor(settings: BrowserSettings, history: readonly number[], random: () => number = Math.random) {
    this.settings = settings;
    this.random = random;
    for (const at of [...history].sort((a, b) => a - b)) this.record(at, at);
  }

  /** Earliest time the next action may start: after the pause, and when the last hour and day hold fewer than the caps. */
  readyAt(): number {
    const s = this.settings;
    let ready = this.next;
    if (this.times.length >= s.maxPerHour) ready = Math.max(ready, (this.times[this.times.length - s.maxPerHour] ?? 0) + HOUR_S);
    if (this.times.length >= s.maxPerDay) ready = Math.max(ready, (this.times[this.times.length - s.maxPerDay] ?? 0) + DAY_S);
    return ready;
  }

  /** Remember an action that started at `startedAt` and ended at `endedAt`, and draw the pause before the next one. */
  record(startedAt: number, endedAt: number): void {
    const s = this.settings;
    this.times.push(startedAt);
    while (this.times.length > 0 && (this.times[0] ?? 0) <= startedAt - DAY_S) this.times.shift();
    this.count += 1;
    const pause = this.count % s.longPauseEvery === 0 ? s.longPauseS : s.minDelayS + this.random() * (s.maxDelayS - s.minDelayS);
    this.next = Math.max(this.next, endedAt + pause);
  }

  /** The earliest the cap alone would allow (for "waiting for the hourly limit" messages). */
  capped(now: number): boolean {
    const s = this.settings;
    const hour = this.times.filter((t) => t > now - HOUR_S).length;
    return hour >= s.maxPerHour || this.times.length >= s.maxPerDay;
  }
}
