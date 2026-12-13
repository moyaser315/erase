import { describe, expect, it } from "vitest";
import { cTfIdf, labelCategories, labelText } from "../../src/label.ts";

describe("c-TF-IDF", () => {
  // Category 0 tokens: rust×2, code×2, build×1 (5). Category 1: قهوة×2, الصباح×1, code×1 (4).
  // A = 9/2 = 4.5; f(rust)=2, f(code)=3, f(build)=1, f(قهوة)=2, f(الصباح)=1.
  const texts = ["Rust code rust", "the code & build", "قهوة الصباح", "قَهوة code", "ignored text here"];
  const categories = [0, 0, 1, 1, -1];

  it("scores terms per the spec formula", () => {
    const scored = cTfIdf(texts, categories);
    const s0 = Object.fromEntries(scored[0]!.map((t) => [t.term, t.score]));
    expect(s0.rust).toBeCloseTo((2 / 5) * Math.log(1 + 4.5 / 2), 12);
    expect(s0.code).toBeCloseTo((2 / 5) * Math.log(1 + 4.5 / 3), 12);
    expect(s0.build).toBeCloseTo((1 / 5) * Math.log(1 + 4.5 / 1), 12);
    const s1 = Object.fromEntries(scored[1]!.map((t) => [t.term, t.score]));
    expect(s1["قهوة"]).toBeCloseTo((2 / 4) * Math.log(3.25), 12);
    expect(s1["الصباح"]).toBeCloseTo((1 / 4) * Math.log(5.5), 12);
    expect(s1.code).toBeCloseTo((1 / 4) * Math.log(2.5), 12);
  });

  it("orders terms by score and ignores category -1", () => {
    expect(labelCategories(texts, categories)).toEqual([
      ["rust", "code", "build"],
      ["قهوة", "الصباح", "code"],
    ]);
  });

  it("breaks ties alphabetically and limits to topTerms", () => {
    expect(labelCategories(["zeta beta alpha gamma"], [0], { topTerms: 3 })).toEqual([["alpha", "beta", "gamma"]]);
  });

  it("handles Arabizi and empty categories", () => {
    expect(labelCategories(["ana mesh 3aref", "😂"], [0, 1])).toEqual([["3aref", "ana", "mesh"], []]);
  });

  it("formats a display label", () => {
    expect(labelText(["rust", "code", "build", "ship"])).toBe("rust · code · build");
  });
});
