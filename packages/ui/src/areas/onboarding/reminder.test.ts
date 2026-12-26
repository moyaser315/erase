import { describe, expect, it } from "vitest";
import { memoryPlatform } from "../../platform/memory.ts";
import { REMINDER_DELAY_MS, clearReminder, fireReminderIfDue, reminderState, scheduleReminder } from "./reminder.ts";

describe("remind me tomorrow", () => {
  it("is due only after a day, fires one local notification and then clears", async () => {
    const platform = memoryPlatform();
    const now = 1_700_000_000_000;
    expect(await reminderState(platform, now)).toBe("none");
    await scheduleReminder(platform, now);
    expect(await reminderState(platform, now + 1000)).toBe("waiting");
    expect(await fireReminderIfDue(platform, now + 1000)).toBe(false);
    expect(platform.memory.notifications).toEqual([]);
    expect(await fireReminderIfDue(platform, now + REMINDER_DELAY_MS)).toBe(true);
    expect(platform.memory.notifications).toHaveLength(1);
    expect(await reminderState(platform, now + REMINDER_DELAY_MS)).toBe("none");
    expect(await fireReminderIfDue(platform, now + REMINDER_DELAY_MS)).toBe(false);
  });

  it("ignores a damaged reminder file", async () => {
    const platform = memoryPlatform({ files: { "onboarding-reminder.json": "{nope" } });
    expect(await reminderState(platform)).toBe("none");
    await clearReminder(platform);
  });
});
