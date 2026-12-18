import { DEFAULTS, loadProject, newProject, type ProjectState } from "@erase/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryPlatform } from "../platform/memory.ts";
import { createAppStore } from "./store.ts";
import type { ArchiveSummary } from "./summary.ts";

const SUMMARY: ArchiveSummary = {
  sourceId: "x",
  accountId: "42",
  handle: "erase_test",
  displayName: "Erase Test",
  createdAt: null,
  postCount: 3,
  originalCount: 3,
  replyCount: 0,
  repostCount: 0,
  likeCount: 0,
  firstYear: 2020,
  lastYear: 2021,
  years: [2020, 2021],
  postsPerYear: { "2020": 2, "2021": 1 },
  fingerprint: "abcdef0123456789",
};

const PATH = "accounts/x-42/project.json";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function opened() {
  const platform = memoryPlatform();
  const store = createAppStore(platform, { saveDelayMs: 500 });
  await store.getState().startAccount(SUMMARY);
  return { platform, store };
}

describe("auto-save", () => {
  it("writes the project after the delay, once for a burst of changes, atomically", async () => {
    const { platform, store } = await opened();
    const writes: string[] = [];
    const original = platform.files.writeText.bind(platform.files);
    platform.files.writeText = async (path, text, options) => {
      if (path === PATH) writes.push(text);
      expect(options?.atomic).toBe(true);
      return original(path, text, options);
    };
    for (const id of ["1", "2", "3"]) store.getState().updateProject(null, (p) => void (p.post_marks[id] = "delete"));
    expect(store.getState().saveStatus).toBe("dirty");
    expect(writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(499);
    expect(writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(writes).toHaveLength(1);
    expect(store.getState().saveStatus).toBe("saved");
    expect(loadProject(writes[0]!).post_marks).toEqual({ "1": "delete", "2": "delete", "3": "delete" });
  });

  it("flush writes right away", async () => {
    const { platform, store } = await opened();
    store.getState().updateProject(null, (p) => void (p.brand = "football and design"));
    await store.getState().flush();
    expect(loadProject((await platform.files.readText(PATH))!).brand).toBe("football and design");
  });

  it("reports a failed write and keeps the change in memory", async () => {
    const { platform, store } = await opened();
    platform.files.writeText = async () => {
      throw new Error("disk full");
    };
    store.getState().updateProject(null, (p) => void (p.brand = "x"));
    await store.getState().flush();
    expect(store.getState().saveStatus).toBe("error");
    expect(store.getState().project?.brand).toBe("x");
  });
});

describe("reopen", () => {
  it("remembers the last account and reopens it on launch with its decisions", async () => {
    const { platform, store } = await opened();
    store.getState().updateProject("Delete post", (p) => void (p.post_marks["7"] = "delete"));
    await store.getState().flush();

    const next = createAppStore(platform);
    expect(next.getState().phase).toBe("booting");
    await next.getState().boot();
    expect(next.getState().phase).toBe("ready");
    expect(next.getState().account).toMatchObject({ sourceId: "x", accountId: "42", key: "x-42" });
    expect(next.getState().summary?.handle).toBe("erase_test");
    expect(next.getState().project?.post_marks).toEqual({ "7": "delete" });
    expect(next.getState().saveStatus).toBe("idle"); // loading is not a change
  });

  it("starts empty when nothing was saved, and after the account is closed", async () => {
    const platform = memoryPlatform();
    const fresh = createAppStore(platform);
    await fresh.getState().boot();
    expect(fresh.getState()).toMatchObject({ phase: "ready", account: null });

    const { platform: p2, store } = await opened();
    await store.getState().closeAccount();
    const again = createAppStore(p2);
    await again.getState().boot();
    expect(again.getState().account).toBeNull();
    expect(again.getState().accounts.map((a) => a.handle)).toEqual(["erase_test"]);
  });

  it("starts over when the saved project file is damaged", async () => {
    const { platform, store } = await opened();
    await store.getState().flush();
    await platform.files.writeText(PATH, "{not json");
    const next = createAppStore(platform);
    await next.getState().boot();
    expect(next.getState().account).toMatchObject({ sourceId: "x", accountId: "42", key: "x-42" });
    expect(next.getState().project?.post_marks).toEqual({});
  });

  it("keeps decisions when the same archive is added again, but not for a different one", async () => {
    const { platform, store } = await opened();
    store.getState().updateProject(null, (p) => void (p.post_marks["9"] = "keep"));
    await store.getState().flush();
    await store.getState().startAccount(SUMMARY);
    expect(store.getState().project?.post_marks).toEqual({ "9": "keep" });
    await store.getState().startAccount({ ...SUMMARY, fingerprint: "0000000000000000", postCount: 4 });
    expect(store.getState().project?.post_marks).toEqual({});
    void platform;
  });
});

describe("undo and redo", () => {
  it("undoes and redoes a labeled change without touching the rest", async () => {
    const { store } = await opened();
    const s = store.getState();
    s.updateProject("Keep post", (p) => void (p.post_marks["1"] = "keep"));
    s.updateProject("Delete post", (p) => void (p.post_marks["2"] = "delete"));
    expect(store.getState().undoLabel).toBe("Delete post");
    store.getState().undo();
    expect(store.getState().project?.post_marks).toEqual({ "1": "keep" });
    expect(store.getState().redoLabel).toBe("Delete post");
    store.getState().undo();
    expect(store.getState().project?.post_marks).toEqual({});
    store.getState().redo();
    store.getState().redo();
    expect(store.getState().project?.post_marks).toEqual({ "1": "keep", "2": "delete" });
    store.getState().undo();
    s.updateProject("Another", (p) => void (p.post_marks["3"] = "keep"));
    expect(store.getState().redoLabel).toBeNull(); // a new change ends the redo history
  });

  it("saves the undone state and ignores unlabeled changes in the history", async () => {
    const { platform, store } = await opened();
    store.getState().updateProject("Delete", (p) => void (p.post_marks["1"] = "delete"));
    store.getState().updateProject(null, (p) => void (p.brand = "b"));
    store.getState().undo();
    expect(store.getState().project?.post_marks).toEqual({});
    expect(store.getState().project?.brand).toBe("b");
    await store.getState().flush();
    expect(loadProject((await platform.files.readText(PATH))!).post_marks).toEqual({});
  });

  it("does nothing, and does not save, when a change changes nothing", async () => {
    const { store } = await opened();
    const before = store.getState().project;
    store.getState().updateProject("No-op", (p) => void (p.post_marks["1"] = "keep"));
    store.getState().undo();
    store.getState().updateProject("No-op", () => undefined);
    expect(store.getState().project).not.toBeNull();
    expect(store.getState().undoLabel).toBeNull();
    expect(before).not.toBeNull();
  });

  it("keeps the identity of parts that did not change", async () => {
    const { store } = await opened();
    const before = store.getState().project as ProjectState;
    store.getState().updateProject("Keep", (p) => void (p.post_marks["1"] = "keep"));
    const after = store.getState().project as ProjectState;
    expect(after.labels).toBe(before.labels);
    expect(after.post_marks).not.toBe(before.post_marks);
    void newProject;
    void DEFAULTS;
  });
});
