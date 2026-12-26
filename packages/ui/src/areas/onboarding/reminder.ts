import type { Platform } from "../../platform/types.ts";
import { strings } from "./strings.ts";

const FILE = "onboarding-reminder.json";
export const REMINDER_DELAY_MS = 24 * 60 * 60 * 1000;

interface ReminderFile {
  version: 1;
  dueAt: number;
}

/** Remembers "remind me tomorrow" in the app's data folder (no time or place is sent anywhere). */
export async function scheduleReminder(platform: Pick<Platform, "files">, now = Date.now()): Promise<number> {
  const dueAt = now + REMINDER_DELAY_MS;
  const body: ReminderFile = { version: 1, dueAt };
  await platform.files.writeText(FILE, JSON.stringify(body), { atomic: true });
  return dueAt;
}

export type ReminderState = "none" | "waiting" | "due";

export async function reminderState(platform: Pick<Platform, "files">, now = Date.now()): Promise<ReminderState> {
  const text = await platform.files.readText(FILE);
  if (text === null) return "none";
  try {
    const dueAt = (JSON.parse(text) as Partial<ReminderFile>).dueAt;
    if (typeof dueAt !== "number" || !Number.isFinite(dueAt)) return "none";
    return now >= dueAt ? "due" : "waiting";
  } catch {
    return "none";
  }
}

export async function clearReminder(platform: Pick<Platform, "files">): Promise<void> {
  await platform.files.remove(FILE);
}

/**
 * When a reminder is due, shows the local notification once and clears it. Returns whether it fired.
 * Called while the welcome screen is open (the app reopens on it until an archive is chosen).
 */
export async function fireReminderIfDue(platform: Pick<Platform, "files" | "notify">, now = Date.now()): Promise<boolean> {
  if ((await reminderState(platform, now)) !== "due") return false;
  await clearReminder(platform);
  try {
    await platform.notify(strings.reminderTitle, strings.reminderBody);
  } catch {
    // The on-screen notice still shows; a refused system notification is not an error for the user.
  }
  return true;
}
