import { describe, expect, it } from "vitest";
import { isXHandle, isXId, parseXDate, postUrl } from "../../src/ids.ts";

describe("ids and dates", () => {
  it("parses X dates to UTC", () => {
    expect(parseXDate("Thu Dec 11 09:15:02 +0000 2026")).toBe("2026-12-11T09:15:02Z");
    expect(parseXDate("Thu Dec 11 01:15:02 +0300 2026")).toBe("2026-12-10T22:15:02Z");
    expect(parseXDate("2026-12-11")).toBeNull();
  });
  it("keeps the id and handle rules", () => {
    expect(isXId("1234567890123456789")).toBe(true);
    expect(isXId("12a")).toBe(false);
    expect(isXHandle("erase_test")).toBe(true);
    expect(isXHandle("a/b")).toBe(false);
  });
  it("makes a post url only from a valid handle and id", () => {
    expect(postUrl("erase_test", "1")).toBe("https://x.com/erase_test/status/1");
    expect(postUrl("", "1")).toBeNull();
    expect(postUrl("a/b", "1")).toBeNull();
  });
});
