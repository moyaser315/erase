import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CoreError, mapPool, oneLine, pyJson, sha256Hex, truncate } from "../../../src/index.ts";
import { defaultSleep } from "../../../src/llm/util.ts";

describe("sha256Hex", () => {
  it("equals node's SHA-256 for ASCII, Arabic, Arabizi, mixed text and block-boundary lengths", () => {
    const texts = [
      "",
      "abc",
      "ana 3ayez a5las el project",
      "الماتش كان جامد النهارده 😂",
      "hahaha هههه mixed مخلوط 3ala2a",
      "x".repeat(55),
      "x".repeat(56),
      "x".repeat(64),
      "ع".repeat(1000),
    ];
    for (const t of texts) expect(sha256Hex(t)).toBe(createHash("sha256").update(t, "utf8").digest("hex"));
  });
});

describe("oneLine", () => {
  it("collapses Python whitespace, including NBSP, \\x1c-\\x1f and NEL, but not the BOM", () => {
    expect(oneLine("  مرحبا \n\t بالعالم\u00a0hi\u0085there\u001cx ")).toBe("مرحبا بالعالم hi there x");
    expect(oneLine("a\ufeffb")).toBe("a\ufeffb");
    expect(oneLine("   ")).toBe("");
  });
});

describe("truncate", () => {
  it("cuts by code points, never inside an emoji or Arabic text", () => {
    expect(truncate("ab😂cd", 3)).toBe("ab😂");
    expect(truncate("مرحبا بالعالم", 5)).toBe("مرحبا");
    expect(truncate("abc", 10)).toBe("abc");
    expect(truncate("abc", 0)).toBe("");
  });
});

describe("pyJson", () => {
  it("formats like json.dumps with ensure_ascii=False", () => {
    expect(pyJson({ a: [1, "ب", null, true], c: { d: 'q"\n' } })).toBe('{"a": [1, "ب", null, true], "c": {"d": "q\\"\\n"}}');
    expect(pyJson([])).toBe("[]");
    expect(pyJson({})).toBe("{}");
  });
});

describe("mapPool", () => {
  it("keeps results in order and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapPool([5, 1, 4, 2, 3], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n));
      running--;
      return n * 2;
    });
    expect(out).toEqual([10, 2, 8, 4, 6]);
    expect(peak).toBe(2);
  });

  it("starts nothing new after a failure and throws the first error", async () => {
    const started: number[] = [];
    await expect(
      mapPool([1, 2, 3, 4], 1, async (n) => {
        started.push(n);
        if (n === 2) throw new Error("boom");
        return n;
      }),
    ).rejects.toThrow("boom");
    expect(started).toEqual([1, 2]);
  });

  it("stops on abort with network_cancelled", async () => {
    const controller = new AbortController();
    const started: number[] = [];
    const run = mapPool(
      [1, 2, 3],
      1,
      async (n) => {
        started.push(n);
        controller.abort();
        return n;
      },
      controller.signal,
    );
    await expect(run).rejects.toMatchObject({ code: "network_cancelled" });
    expect(started).toEqual([1]);
  });
});

describe("defaultSleep", () => {
  it("rejects with network_cancelled when aborted", async () => {
    const controller = new AbortController();
    const wait = defaultSleep(10_000, controller.signal);
    controller.abort();
    await expect(wait).rejects.toBeInstanceOf(CoreError);
  });
});
