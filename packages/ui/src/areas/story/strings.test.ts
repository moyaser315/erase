import { describe, expect, it } from "vitest";
import { quarterRange, strings } from "./strings.ts";

describe("era wording", () => {
  it("shows quarters as months", () => {
    expect(quarterRange("2020Q2", "2021Q1")).toBe("Apr 2020 – Mar 2021");
    expect(quarterRange("2019Q4", "2019Q4")).toBe("Oct 2019 – Dec 2019");
  });

  it("reads small shares as 1 in N and big ones as percent", () => {
    expect(strings.chapters.share(0.34)).toBe("1 in 3 of your posts then");
    expect(strings.chapters.share(0.25)).toBe("1 in 4 of your posts then");
    expect(strings.chapters.share(0.42)).toBe("42% of your posts then");
    expect(strings.chapters.share(0.63)).toBe("63% of your posts then");
  });
});
