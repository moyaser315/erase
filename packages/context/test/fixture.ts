// Synthetic inputs: hand-written, deterministic, Arabic, Arabizi and mixed text.
import type { ContextInput, ContextPost } from "../src/index.ts";

const TEXTS: Record<string, string[]> = {
  football: [
    "الأهلي كسب المباراة النهاردة والجمهور كان رهيب جدا",
    "ana ba7eb el kora awi, el match el nahar da kan gamed",
    "What a goal in the final minute, unbelievable stuff @rival_fan",
    "الزمالك لازم يتغير المدرب ده مش نافع ⚽ #كورة",
  ],
  coding: [
    "اشتغلت على مشروع Rust جديد وبتعلم الـ borrow checker",
    "el code da mesh sha8al, ba7ses en el bug fel parser",
    "Refactoring the pipeline so every stage is a pure function today",
    "حليت مشكلة الـ memory leak بعد يومين من التجارب 🎉",
  ],
  faith: [
    "اللهم تقبل منا الصيام والقيام في رمضان هذا العام",
    "salah el gom3a ma3 el 3ela kan gamil awi",
    "Reflecting on prayer and patience during the holy month",
    "دعاء اليوم: ربنا آتنا في الدنيا حسنة وفي الآخرة حسنة",
  ],
  gaming: [
    "لعبت ساعتين FIFA وخسرت ٣ مباريات ورا بعض",
    "el game el gedida de 7elwa bas el server beta3ha bayez",
    "Spent the whole weekend grinding ranked and finally hit diamond",
    "الجيم ده محتاج باتش عاجل قبل ما الناس تزهق منه",
  ],
};

export const NAMES: Record<string, string> = { "0": "Football", "1": "كرة القدم والتشجيع", "2": "Programming", "3": "Islamic Faith and Prayer", "4": "Gaming with @buddy_one", "5": "No topic" };

function post(id: number, iso: string, text: string, cat: number, kind: ContextPost["kind"] = "post", lang: ContextPost["lang_class"] = "latin"): [ContextPost, number] {
  return [{ id: String(id), created_at: iso, kind, clean_text: text, text, lang_class: lang }, cat];
}

function lang(t: string): ContextPost["lang_class"] {
  if (/\p{Script=Arabic}/u.test(t)) return "arabic";
  if (/\b(ana|el|awi|ba7|3ela|gamil|sha8al|gedida)\b/u.test(t)) return "arabizi";
  return "latin";
}

/** Years 2016-2024; each year a few posts per topic, shifting weights over time. */
export function syntheticInput(sourceId = "x", accountKey = "x-1001"): ContextInput {
  const posts: ContextPost[] = [];
  const primary: Record<string, number> = {};
  let id = 1;
  const plan: Array<[number, number, string, number]> = []; // year, topic, textKey, n
  for (let y = 2016; y <= 2024; y++) {
    plan.push([y, y <= 2019 ? 0 : 2, y <= 2019 ? "football" : "coding", 8]);
    plan.push([y, 3, "faith", 4]);
    plan.push([y, 4, "gaming", y < 2020 ? 6 : 2]);
    if (y >= 2020) plan.push([y, 1, "football", 3]);
  }
  for (const [y, cat, key, n] of plan) {
    for (let i = 0; i < n; i++) {
      const t = TEXTS[key]![(i + y) % 4]! + ` ${y}-${i}`;
      const month = String(1 + ((i * 3 + y) % 12)).padStart(2, "0");
      const iso = `${y}-${month}-${String(5 + i).padStart(2, "0")}T${String(8 + ((i * 5) % 14)).padStart(2, "0")}:10:00Z`;
      const kind = i % 5 === 4 ? "reply" : i % 7 === 6 ? "repost" : "post";
      const [p] = post(id, iso, t, cat, kind, lang(t));
      primary[p.id] = cat;
      posts.push(p);
      id++;
    }
  }
  return {
    sourceId,
    accountKey,
    posts,
    lens: { primary, names: NAMES, builtin: [5] },
    eras: [
      { start: "2016Q1", end: "2019Q4", category: 0, share: 0.6 },
      { start: "2020Q1", end: "2024Q4", category: 2, share: 0.5 },
    ],
    likes: { total: 200, byTopic: { Programming: 80, Football: 50, "Islamic Faith and Prayer": 30, "Gaming with @buddy_one": 10 } },
    project: { llm_focus: "AI engineering and building in public", llm_category_marks: { "Gaming with @buddy_one": "delete" } },
  };
}

/** Every post text of an input, for leak checks. */
export function allTexts(inputs: readonly ContextInput[]): string[] {
  return inputs.flatMap((i) => i.posts.map((p) => p.text ?? p.clean_text));
}

/** True when `out` holds a substring of `text` that is at least `n` code points long. */
export function sharesRun(out: string, text: string, n = 12): boolean {
  const cps = [...text];
  for (let i = 0; i + n <= cps.length; i++) if (out.includes(cps.slice(i, i + n).join(""))) return true;
  return false;
}
