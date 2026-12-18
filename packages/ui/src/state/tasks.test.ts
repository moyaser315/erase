import { describe, expect, it } from "vitest";
import { createTaskStore, estimateEta, formatDuration } from "./tasks.ts";
import { UndoStack } from "./undo.ts";

describe("tasks", () => {
  it("estimates time left from progress, and says nothing too early", () => {
    expect(estimateEta(10, 25, 100)).toBe(30);
    expect(estimateEta(1, 50, 100)).toBeNull();
    expect(estimateEta(10, 1, 100)).toBeNull();
    expect(estimateEta(10, 100, 100)).toBeNull();
  });
  it("formats durations in plain words", () => {
    expect(formatDuration(20)).toBe("20 s");
    expect(formatDuration(120)).toBe("about 2 min");
    expect(formatDuration(5400)).toBe("about 1 h 30 min");
  });
  it("tracks a task from start to finish", () => {
    let now = 0;
    const store = createTaskStore(() => now);
    store.getState().start({ id: "a", title: "Reading" });
    now = 10_000;
    store.getState().update("a", { progress: 0.25, detail: "Posts" });
    expect(store.getState().tasks[0]).toMatchObject({ progress: 0.25, detail: "Posts", etaSeconds: 30 });
    store.getState().finish("a");
    expect(store.getState().tasks).toEqual([]);
  });
});

describe("UndoStack", () => {
  it("is bounded", () => {
    const stack = new UndoStack(2);
    for (const label of ["a", "b", "c"]) stack.push({ label, undo() {}, redo() {} });
    expect(stack.undo()?.label).toBe("c");
    expect(stack.undo()?.label).toBe("b");
    expect(stack.undo()).toBeNull();
  });
});
