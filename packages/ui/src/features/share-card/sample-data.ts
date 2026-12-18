import type { Post } from "@erase/core";
import { clusterLens } from "@erase/core";
import { syntheticPost } from "../../test/factories.ts";

// Made-up posts (Arabic, Arabizi, English and mixed) for tests and for looking at the cards.
export const TEXTS: Array<[string, Post["lang_class"]]> = [
  ["الزمالك فاز النهارده والجمهور مبسوط جدا", "arabic"],
  ["ana 3ayez a5las el project el nharda", "arabizi"],
  ["Shipping the new build tonight, wish me luck", "latin"],
  ["شغال على project جديد with my friend ahmed", "latin"],
  ["مين شاف ماتش امبارح؟", "arabic"],
  ["el gam3a bokra we mafish mo7adra", "arabizi"],
];
export const NAMES = ["الكرة المصرية", "Coding and software", "University life"];

export function samplePosts(): Post[] {
  const out: Post[] = [];
  let n = 0;
  for (let year = 2019; year <= 2024; year++) {
    for (let q = 0; q < 4; q++) {
      for (let k = 0; k < 6; k++) {
        const [text, lang] = TEXTS[n % TEXTS.length]!;
        out.push(
          syntheticPost({
            id: String(1700000000000000000n + BigInt(n * 7919)),
            created_at: `${year}-${String(q * 3 + 1).padStart(2, "0")}-${String(5 + k).padStart(2, "0")}T${String(20 + (k % 4)).padStart(2, "0")}:10:00Z`,
            text,
            clean_text: text,
            lang_class: lang,
            mentions: ["someone_else"],
            reply_to_handle: k % 2 === 0 ? "other_person" : null,
          }),
        );
        n++;
      }
    }
  }
  return out;
}

export function sampleLens(ps: Post[]) {
  const primary: Record<string, number> = {};
  ps.forEach((p, i) => {
    const year = Number(p.created_at.slice(0, 4));
    primary[p.id] = year < 2021 ? 0 : year < 2023 ? 1 : i % 5 === 0 ? 0 : 2;
  });
  return clusterLens(primary, { 0: NAMES[0]!, 1: NAMES[1]!, 2: NAMES[2]! });
}

