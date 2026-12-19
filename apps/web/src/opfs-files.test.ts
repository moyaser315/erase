import { describe, expect, it } from "vitest";
import { fakeOpfsRoot } from "./fake-opfs.ts";
import { createOpfsFiles } from "./opfs-files.ts";

const bytes = (...n: number[]): Uint8Array => new Uint8Array(n);

describe.each([
  ["with move", true],
  ["without move (copy fallback)", false],
])("OPFS file store, %s", (_name, withMove) => {
  const make = () => createOpfsFiles(fakeOpfsRoot(withMove));

  it("writes and reads text, including Arabic, Arabizi and mixed text, under the account layout", async () => {
    const files = make();
    const path = "accounts/x-123/project.json";
    const text = JSON.stringify({ a: "مرحبا يا صديقي", b: "ana 3ayez a2ol 7aga", c: "mix مزيج mixed 🙂" });
    await files.writeText(path, text, { atomic: true });
    expect(await files.readText(path)).toBe(text);
    expect(await files.exists(path)).toBe(true);
    expect(await files.exists("accounts/x-123")).toBe(true);
    expect(await files.exists("accounts/x-999/project.json")).toBe(false);
  });

  it("returns null for missing files and an empty list for missing folders", async () => {
    const files = make();
    expect(await files.readText("nope/a.json")).toBeNull();
    expect(await files.readBytes("a.json")).toBeNull();
    expect(await files.list("accounts")).toEqual([]);
  });

  it("overwrites shorter content completely", async () => {
    const files = make();
    await files.writeBytes("a/b.bin", bytes(1, 2, 3, 4, 5));
    await files.writeBytes("a/b.bin", bytes(9));
    expect([...(await files.readBytes("a/b.bin"))!]).toEqual([9]);
  });

  it("appends", async () => {
    const files = make();
    await files.appendBytes("logs/run.log", bytes(1, 2));
    await files.appendBytes("logs/run.log", bytes(3));
    expect([...(await files.readBytes("logs/run.log"))!]).toEqual([1, 2, 3]);
  });

  it("lists files and folders sorted", async () => {
    const files = make();
    await files.writeText("accounts/x-2/project.json", "{}");
    await files.writeText("accounts/x-1/project.json", "{}");
    await files.writeText("accounts/settings.json", "{}");
    expect(await files.list("accounts")).toEqual([
      { name: "settings.json", isDir: false },
      { name: "x-1", isDir: true },
      { name: "x-2", isDir: true },
    ]);
  });

  it("renames over an existing file", async () => {
    const files = make();
    await files.writeText("p/a.tmp", "new");
    await files.writeText("p/a.json", "old");
    await files.rename("p/a.tmp", "p/a.json");
    expect(await files.readText("p/a.json")).toBe("new");
    expect(await files.exists("p/a.tmp")).toBe(false);
  });

  it("fails to rename a missing file", async () => {
    await expect(make().rename("p/missing.json", "p/b.json")).rejects.toMatchObject({ code: "project_invalid" });
  });

  it("removes files, and folders only when recursive; removing nothing is fine", async () => {
    const files = make();
    await files.writeText("models/m/a.json", "{}");
    await files.remove("models/m/a.json");
    expect(await files.exists("models/m/a.json")).toBe(false);
    await files.writeText("models/m/b.json", "{}");
    await expect(files.remove("models", {})).rejects.toBeDefined();
    await files.remove("models", { recursive: true });
    expect(await files.exists("models")).toBe(false);
    await files.remove("never/existed.json");
  });

  it("keeps quick writes to one file in order", async () => {
    const files = make();
    await Promise.all(Array.from({ length: 20 }, (_, i) => files.writeText("p/n.json", String(i))));
    expect(await files.readText("p/n.json")).toBe("19");
  });

  it("refuses paths outside the data folder", async () => {
    const files = make();
    for (const bad of ["../x", "a/../b", "/abs", "a//b", ".hidden/x", "a\\b", ""]) {
      await expect(files.writeText(bad, "x")).rejects.toMatchObject({ code: "project_invalid" });
      await expect(files.readText(bad)).rejects.toMatchObject({ code: "project_invalid" });
    }
  });
});
