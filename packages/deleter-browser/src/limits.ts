// Settings of the browser method. They mirror the prototype's `BrowserDeletionSettings`: floors and ceilings only allow
// SLOWER than the defaults, never faster. Tests relax the floors through `testLimits` (never reachable from a command).
import { ProtocolError } from "./errors.ts";

export interface BrowserSettings {
  headless: boolean;
  minDelayS: number;
  maxDelayS: number;
  maxPerHour: number;
  maxPerDay: number;
  longPauseEvery: number;
  longPauseS: number;
  pageTimeoutS: number;
  maxConsecutiveErrors: number;
}

export interface Limits {
  minDelayFloorS: number;
  longPauseFloorS: number;
  maxPerHour: number;
  maxPerDay: number;
  longPauseEvery: number;
  maxConsecutiveErrors: number;
}

export const limits: Limits = {
  minDelayFloorS: 4,
  longPauseFloorS: 60,
  maxPerHour: 120,
  maxPerDay: 800,
  longPauseEvery: 25,
  maxConsecutiveErrors: 3,
};

/** Only for tests that run against local pages; the sidecar uses it solely when ERASE_DELETER_TEST_BASE_URL is set. */
export const testLimits: Limits = { ...limits, minDelayFloorS: 0, longPauseFloorS: 0 };

export function defaultSettings(l: Limits = limits): BrowserSettings {
  return {
    headless: false,
    minDelayS: l.minDelayFloorS,
    maxDelayS: Math.max(9, l.minDelayFloorS),
    maxPerHour: l.maxPerHour,
    maxPerDay: l.maxPerDay,
    longPauseEvery: l.longPauseEvery,
    longPauseS: Math.max(120, l.longPauseFloorS),
    pageTimeoutS: 30,
    maxConsecutiveErrors: l.maxConsecutiveErrors,
  };
}

const KEYS: (keyof BrowserSettings)[] = [
  "headless", "minDelayS", "maxDelayS", "maxPerHour", "maxPerDay", "longPauseEvery", "longPauseS", "pageTimeoutS", "maxConsecutiveErrors",
];

export function parseSettings(raw: unknown, l: Limits): BrowserSettings {
  const out = defaultSettings(l);
  if (raw === undefined) return out;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw bad("settings must be an object");
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!(KEYS as string[]).includes(k)) throw bad(`settings has an unknown field "${k}"`);
  const num = (k: keyof BrowserSettings, min: number, max: number, integer = false): void => {
    const v = o[k];
    if (v === undefined) return;
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
      throw bad(`settings.${k} must be ${integer ? "a whole number " : "a number "}from ${min} to ${max}`);
    }
    (out[k] as number) = v;
  };
  if (o.headless !== undefined) {
    if (typeof o.headless !== "boolean") throw bad("settings.headless must be true or false");
    out.headless = o.headless;
  }
  num("minDelayS", l.minDelayFloorS, 3600);
  num("maxDelayS", l.minDelayFloorS, 3600);
  num("maxPerHour", 1, l.maxPerHour, true);
  num("maxPerDay", 1, l.maxPerDay, true);
  num("longPauseEvery", 1, l.longPauseEvery, true);
  num("longPauseS", l.longPauseFloorS, 86400);
  num("pageTimeoutS", 1, 600);
  num("maxConsecutiveErrors", 1, l.maxConsecutiveErrors, true);
  if (o.maxDelayS === undefined && out.maxDelayS < out.minDelayS) out.maxDelayS = out.minDelayS;
  if (out.maxDelayS < out.minDelayS) throw bad("settings.maxDelayS must not be below settings.minDelayS");
  return out;
}

function bad(message: string): ProtocolError {
  return new ProtocolError("bad_settings", message);
}
