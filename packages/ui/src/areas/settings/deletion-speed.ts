import type { AppFiles } from "../../platform/types.ts";

const PATH = "settings/deletion-speed.json";

/** The fastest the browser deleter may go. The user's settings can only be lower (the same numbers as the core and the sidecar). */
export const HARD_LIMITS = {
  perHour: 120,
  perDay: 800,
  minDelayS: 4,
  /** Longest pause setting offered. */
  maxDelayS: 60,
} as const;

/** What the user chose; every value is slower than or equal to the limits. */
export interface DeletionSpeed {
  version: 1;
  perHour: number;
  perDay: number;
  /** Shortest pause between two actions, seconds. The longest is this plus 5. */
  minDelayS: number;
}

export const DEFAULT_SPEED: DeletionSpeed = { version: 1, perHour: 60, perDay: 400, minDelayS: 6 };

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

/** Brings any values into range: never above the fast limits, never below 1 (or 4 s). */
export function clampSpeed(value: Partial<Record<keyof DeletionSpeed, unknown>>): DeletionSpeed {
  return {
    version: 1,
    perHour: clampInt(value.perHour, 1, HARD_LIMITS.perHour, DEFAULT_SPEED.perHour),
    perDay: clampInt(value.perDay, 1, HARD_LIMITS.perDay, DEFAULT_SPEED.perDay),
    minDelayS: clampInt(value.minDelayS, HARD_LIMITS.minDelayS, HARD_LIMITS.maxDelayS, DEFAULT_SPEED.minDelayS),
  };
}

export async function loadDeletionSpeed(files: AppFiles): Promise<DeletionSpeed> {
  try {
    const text = await files.readText(PATH);
    return text === null ? { ...DEFAULT_SPEED } : clampSpeed(JSON.parse(text) as Record<string, unknown>);
  } catch {
    return { ...DEFAULT_SPEED };
  }
}

export async function saveDeletionSpeed(files: AppFiles, speed: Partial<DeletionSpeed>): Promise<DeletionSpeed> {
  const clean = clampSpeed(speed);
  await files.writeText(PATH, JSON.stringify(clean, null, 2), { atomic: true });
  return clean;
}

/** The settings as the browser deleter's `settings` message wants them (only slower than the defaults). */
export function toBrowserSettings(speed: DeletionSpeed): { minDelayS: number; maxDelayS: number; maxPerHour: number; maxPerDay: number } {
  return { minDelayS: speed.minDelayS, maxDelayS: speed.minDelayS + 5, maxPerHour: speed.perHour, maxPerDay: speed.perDay };
}

/** Posts per day this speed allows at most. */
export function postsPerDay(speed: DeletionSpeed): number {
  const byPause = Math.floor(86_400 / (speed.minDelayS + 2.5));
  return Math.min(speed.perDay, speed.perHour * 24, byPause);
}
