import { SourceRegistry } from "@erase/core";
import { describe, expect, it } from "vitest";
import { templateSource } from "../../src/index.ts";

describe("templateSource", () => {
  it("registers and ignores other platforms' files", () => {
    const registry = new SourceRegistry([templateSource]);
    expect(registry.get("template").name).toBe("Template");
    expect(registry.detect(["data/tweets.js"])).toEqual([]);
  });
  // TODO: parse a small hand-written fixture (Arabic, Arabizi and mixed text), links, ids, exports, cleanup.
});
