import { describe, expect, it } from "vitest";
import { isLabelName, isLine, isWellFormed, labelDescription, labelName, pyStrip } from "../../src/validation.ts";

describe("labelName", () => {
  it("accepts Arabic, Arabizi and mixed names and strips them", () => {
    expect(labelName("الأهلي · كورة")).toBe("الأهلي · كورة");
    expect(labelName("3ayesh el youm")).toBe("3ayesh el youm");
    expect(labelName("  exams لازم \u3000")).toBe("exams لازم");
    expect(labelName("\x1fHumor\x1c")).toBe("Humor"); // Python strips C0 separators, JavaScript trim() does not
    expect(isLabelName("Tech")).toBe(true);
    expect(isLabelName(" Tech")).toBe(false);
  });

  it("counts characters, not UTF-16 units", () => {
    expect(labelName("ك".repeat(60))).not.toBeNull();
    expect(labelName("ك".repeat(61))).toBeNull();
    expect(labelName("😀".repeat(60))).not.toBeNull();
    expect(labelName("😀".repeat(61))).toBeNull();
  });

  it.each(["", "   ", "a\nb", "a\tb", "[x](https://a.example)", "a(b)", "a!b", "<b>", "a`b", "a*b", "a_b", "#tag", "a|b", "a\x7fb", "\ud800x"])(
    "refuses %j",
    (v) => {
      expect(labelName(v)).toBeNull();
    },
  );

  it("refuses values that are not strings", () => {
    for (const v of [1, null, undefined, {}, ["a"]]) expect(labelName(v)).toBeNull();
  });
});

describe("labelDescription", () => {
  it("allows empty, one line and 200 characters", () => {
    expect(labelDescription("")).toBe("");
    expect(labelDescription(" كورة and 3arabi ")).toBe("كورة and 3arabi");
    expect(labelDescription("ك".repeat(200))).not.toBeNull();
    expect(labelDescription("ك".repeat(201))).toBeNull();
    expect(labelDescription("a\nb")).toBeNull();
    expect(labelDescription("a [link](x) _b_ <i>c</i>")).not.toBeNull();
  });
});

describe("pyStrip, isLine and ids", () => {
  it("strips what Python strips", () => {
    expect(pyStrip("\u0085\u00a0 x \u2028")).toBe("x");
    expect(pyStrip("\ufeffx")).toBe("\ufeffx"); // JavaScript trim() would remove the BOM
  });

  it("checks lines and well-formed text", () => {
    expect(isLine("", 5)).toBe(true);
    expect(isLine("abcdef", 5)).toBe(false);
    expect(isLine("a\nb", 9)).toBe(false);
    expect(isWellFormed("ok 😀")).toBe(true);
    expect(isWellFormed("\udc00")).toBe(false);
  });

});
