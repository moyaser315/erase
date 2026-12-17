import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { limits, parseSettings, testLimits } from "../src/limits.ts";
import { PROTOCOL_VERSION, ProtocolError, confirmTokenFor, newNonce, parseCommand } from "../src/protocol.ts";

const NONCE = "n0nce-of-this-process";
const parse = (o: unknown, l = limits, nonce = NONCE) => parseCommand(JSON.stringify(o), l, nonce);
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as ProtocolError).code;
  }
  return "no error";
};
const run = (extra: Record<string, unknown> = {}) => ({
  type: "run", source: "x", handle: "erase_test", profileDir: "/data/erase/profile",
  items: [{ id: "101", kind: "post" }, { id: "901", kind: "repost" }], ...extra,
});

describe("protocol validation", () => {
  it("accepts hello with this protocol version only", () => {
    expect(parse({ type: "hello", protocol: PROTOCOL_VERSION, ref: "a" })).toEqual({ type: "hello", ref: "a", protocol: 1 });
    expect(code(() => parse({ type: "hello", protocol: 2 }))).toBe("unsupported_protocol");
  });

  it("rejects bad JSON, non-objects, unknown commands and unknown fields", () => {
    expect(code(() => parseCommand("{nope", limits, NONCE))).toBe("bad_json");
    expect(code(() => parse([1]))).toBe("bad_command");
    expect(code(() => parse({ type: "format-disk" }))).toBe("unknown_command");
    expect(code(() => parse({ type: "pause", extra: 1 }))).toBe("bad_command");
    expect(code(() => parse({ type: 5 }))).toBe("bad_command");
    expect(code(() => parse({ type: "hello", protocol: 1, ref: "" }))).toBe("bad_command");
  });

  it("makes a run a dry run unless execute is true with the confirmation token for exactly those ids", () => {
    const dry = parse(run());
    expect(dry.type === "run" && dry.execute).toBe(false);
    const ids = ["101", "901"];
    const real = parse(run({ execute: true, confirmToken: confirmTokenFor(ids, NONCE) }));
    expect(real.type === "run" && real.execute).toBe(true);
    expect(code(() => parse(run({ execute: true })))).toBe("not_confirmed");
    expect(code(() => parse(run({ execute: true, confirmToken: confirmTokenFor(["101"], NONCE) })))).toBe("not_confirmed");
    expect(code(() => parse(run({ execute: true, confirmToken: confirmTokenFor(["901", "101"], NONCE) })))).toBe("not_confirmed");
    expect(code(() => parse(run({ execute: "yes", confirmToken: "x" })))).toBe("bad_command");
  });

  it("binds the confirmation token to this process's nonce: the old sha256(ids) token and another process's token are refused", () => {
    const ids = ["101", "901"];
    const token = confirmTokenFor(ids, NONCE);
    expect(token).toMatch(/^v2:2:[0-9a-f]{64}$/);
    expect(confirmTokenFor(ids, "another-nonce")).not.toBe(token);
    expect(code(() => parse(run({ execute: true, confirmToken: token }), limits, "another-nonce"))).toBe("not_confirmed");
    const idsOnly = `v1:2:${createHash("sha256").update(ids.join("\n")).digest("hex")}`;
    expect(code(() => parse(run({ execute: true, confirmToken: idsOnly })))).toBe("not_confirmed");
  });

  it("makes a fresh nonce per process", () => {
    expect(newNonce()).not.toBe(newNonce());
    expect(newNonce()).toMatch(/^[0-9a-f]{32}$/);
  });

  it("validates ids, kinds, handles, source ids and paths so none can reach a URL or selector", () => {
    for (const id of ["../../home", '1"],a[href', "", "12a", "1".repeat(21), 5]) {
      expect(code(() => parse(run({ items: [{ id, kind: "post" }] })))).toBe("bad_command");
    }
    expect(code(() => parse(run({ items: [{ id: "1", kind: "like" }] })))).toBe("bad_command");
    expect(code(() => parse(run({ items: [] })))).toBe("bad_command");
    expect(code(() => parse(run({ items: [{ id: "1", kind: "post" }, { id: "1", kind: "reply" }] })))).toBe("bad_command");
    expect(code(() => parse(run({ items: [{ id: "1", kind: "post", x: 1 }] })))).toBe("bad_command");
    for (const handle of ["a/b", "", "way_too_long_handle_name", "a b", "é"]) expect(code(() => parse(run({ handle })))).toBe("bad_command");
    expect(code(() => parse(run({ source: "../x" })))).toBe("bad_command");
    expect(code(() => parse(run({ profileDir: "relative/dir" })))).toBe("bad_command");
    expect(code(() => parse(run({ profileDir: "/data/../etc" })))).toBe("bad_command");
    expect(code(() => parse(run({ history: [1, "2"] })))).toBe("bad_command");
  });

  it("accepts Arabic text in refs without letting it change behaviour", () => {
    expect(parse({ type: "stop", ref: "إيقاف-arabizi-eywa" })).toEqual({ type: "stop", ref: "إيقاف-arabizi-eywa" });
  });

  it("opens the sign-in window only with an absolute profile folder", () => {
    expect(parse({ type: "open-sign-in", source: "x", profileDir: "/a/erase" })).toMatchObject({ preferChrome: true });
    expect(code(() => parse({ type: "open-sign-in", source: "x" }))).toBe("bad_command");
  });
});

describe("settings only allow slower than the prototype's limits", () => {
  it("fills in the prototype's defaults", () => {
    expect(parseSettings(undefined, limits)).toMatchObject({ minDelayS: 4, maxDelayS: 9, maxPerHour: 120, maxPerDay: 800, longPauseEvery: 25, longPauseS: 120, maxConsecutiveErrors: 3, headless: false });
  });
  it("rejects anything faster, never clamps it", () => {
    for (const s of [{ minDelayS: 3.9 }, { maxPerHour: 121 }, { maxPerDay: 801 }, { longPauseEvery: 26 }, { longPauseS: 59 }, { maxConsecutiveErrors: 4 }, { maxPerHour: 0 }, { minDelayS: -1 }, { maxPerHour: 1.5 }, { minDelayS: "4" }, { minDelayS: null }]) {
      expect(code(() => parseSettings(s, limits)), JSON.stringify(s)).toBe("bad_settings");
    }
    expect(code(() => parseSettings({ minDelayS: 10, maxDelayS: 5 }, limits))).toBe("bad_settings");
    expect(code(() => parseSettings({ turbo: true }, limits))).toBe("bad_settings");
  });
  it("accepts slower and lower values", () => {
    expect(parseSettings({ minDelayS: 20, maxPerHour: 30, maxPerDay: 100, longPauseS: 600 }, limits)).toMatchObject({ minDelayS: 20, maxDelayS: 20, maxPerHour: 30, maxPerDay: 100, longPauseS: 600 });
  });
  it("lifts only the delay floors in the test limits", () => {
    expect(parseSettings({ minDelayS: 0, maxDelayS: 0 }, testLimits)).toMatchObject({ minDelayS: 0 });
    expect(code(() => parseSettings({ maxPerHour: 121 }, testLimits))).toBe("bad_settings");
  });
});
