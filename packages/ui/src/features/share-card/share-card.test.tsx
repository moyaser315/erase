import type { Post } from "@erase/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_INCLUDE, DESIGN_IDS, SIZE_IDS } from "./designs.ts";
import { buildShareData, safeTopicName } from "./model.ts";
import { NAMES, samplePosts, sampleLens } from "./sample-data.ts";
import { ShareCard } from "./ShareCard.tsx";

describe("share card data", () => {
  const ps = samplePosts();
  const data = buildShareData({ posts: ps, lens: sampleLens(ps), handle: "@my_name", offsetHours: 2 });

  it("has eras, topics and rhythm", () => {
    expect(data.eras.length).toBeGreaterThan(1);
    expect(data.topics.map((t) => t.name)).toContain(NAMES[0]);
    expect(data.rhythm.peakHour).not.toBeNull();
    expect(data.rhythm.busiestDay).not.toBeNull();
    expect(data.languages.arabic).toBeGreaterThan(0);
    expect(data.languages.arabizi).toBeGreaterThan(0);
    expect(data.then.year).toBe(2019);
    expect(data.now.year).toBe(2024);
  });

  it("holds no post text, post ids or other people's handles", () => {
    const json = JSON.stringify(data);
    for (const p of ps) {
      expect(json).not.toContain(p.text);
      expect(json).not.toContain(p.id);
    }
    expect(json).not.toContain("other_person");
    expect(json).not.toContain("someone_else");
  });

  it("renders every design, size and theme without any post text, id or other handle", () => {
    for (const design of DESIGN_IDS) {
      for (const size of SIZE_IDS) {
        for (const theme of ["light", "dark"] as const) {
          const html = renderToStaticMarkup(
            <ShareCard design={design} size={size} theme={theme} data={data} include={{ ...DEFAULT_INCLUDE, handle: true }} />,
          );
          expect(html).toContain("erase");
          for (const p of ps) {
            expect(html).not.toContain(p.text);
            expect(html).not.toContain(p.id);
          }
          expect(html).not.toContain("other_person");
          expect(html).not.toContain("someone_else");
        }
      }
    }
  });

  it("shows the handle only when asked", () => {
    const off = renderToStaticMarkup(<ShareCard design="topics" size="x" theme="light" data={data} include={DEFAULT_INCLUDE} />);
    const on = renderToStaticMarkup(<ShareCard design="topics" size="x" theme="light" data={data} include={{ ...DEFAULT_INCLUDE, handle: true }} />);
    expect(off).not.toContain("my_name");
    expect(on).toContain("@my_name");
  });

  it("renders Arabic topic names right to left", () => {
    const html = renderToStaticMarkup(<ShareCard design="topics" size="x" theme="light" data={data} include={DEFAULT_INCLUDE} />);
    expect(html).toMatch(/dir="auto"[^>]*>الكرة المصرية/);
  });

  it("cleans topic names of handles, links and ids", () => {
    expect(safeTopicName("football @someone #goal https://x.com/a 1700000000000000001")).toBe("football");
    expect(safeTopicName("@a @b")).toBe("Other");
    expect(safeTopicName("x".repeat(80)).length).toBeLessThanOrEqual(32);
  });
});
