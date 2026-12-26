// Conservative classifier for special-category topics (religion, politics, health, sexuality).
// It errs toward flagging: a flagged topic is hidden until the user ticks it.
import { fold } from "./text.ts";
import type { SensitiveCategory } from "./types.ts";

/** Latin stems: a token matches when it starts with a stem. */
const LATIN_STEMS: Record<SensitiveCategory, readonly string[]> = {
  religion: ["relig", "faith", "islam", "muslim", "quran", "koran", "pray", "prayer", "christ", "church", "bible", "jewish", "judaism", "hindu", "buddhis", "atheis", "spiritual", "theolog", "ramadan", "sunnah", "hadith", "allah", "mosque", "sermon"],
  politics: ["politic", "election", "govern", "democra", "republican", "parliament", "president", "protest", "revolution", "activis", "propaganda", "geopolit", "ideolog", "liberal", "conservative", "socialis", "communis", "nationalis", "policy", "campaign", "referendum", "sanction"],
  health: ["health", "medic", "disease", "illness", "cancer", "diabet", "therap", "depress", "anxiety", "mental", "disorder", "surgery", "diagnos", "symptom", "pregnan", "addiction", "disabilit", "wellbeing", "hospital", "covid", "vaccin"],
  sexuality: ["sexual", "sexuality", "lgbt", "gay", "lesbian", "bisexual", "queer", "transgender", "erotic", "porn", "dating", "romance", "intimacy"],
};
/** Whole-word Latin matches, for short words that would match too much as stems. */
const LATIN_WORDS: Record<SensitiveCategory, readonly string[]> = {
  religion: ["god", "din", "deen", "salah", "dua", "doaa", "iman"],
  politics: ["vote", "voting", "seyasa", "siyasa", "left", "right wing"],
  health: ["sa7a", "marad", "3alag", "pain", "drug", "drugs"],
  sexuality: ["sex", "trans"],
};
/** Arabic stems (folded), matched at the start of a token after one optional prefix. */
const ARABIC_STEMS: Record<SensitiveCategory, readonly string[]> = {
  religion: ["دين", "اسلام", "مسلم", "صلا", "قران", "دعاء", "الله", "مسيح", "كنيس", "ايمان", "عقيد", "رمضان", "فقه", "شريع", "ملحد", "الحاد", "مسجد", "خطبه", "روحان", "عباد"],
  politics: ["سياس", "انتخاب", "حكوم", "ثوره", "ثورا", "معارض", "رئاس", "برلمان", "ديمقراط", "حزب", "تظاهر", "احتجاج", "دوله", "يمين", "يسار", "اشتراك", "قوميه", "عقوبات", "استفتاء"],
  health: ["صحه", "صحي", "مرض", "علاج", "دواء", "اكتئاب", "قلق", "نفسي", "نفسيه", "سرطان", "سكري", "جراح", "تشخيص", "اعراض", "ادمان", "اعاق", "مستشفي", "كورونا", "لقاح", "عياده"],
  sexuality: ["جنس", "مثلي", "شذوذ", "اباحي", "عاطف", "زواج", "علاقات", "غرام"],
};
/** Short Arabic words matched whole (after one prefix), where a stem would catch too much. */
const ARABIC_WORDS: Record<SensitiveCategory, readonly string[]> = {
  religion: ["دعا", "قس"],
  politics: ["نظام", "سلطه"],
  health: ["طب", "صح", "نفس", "حمل", "طبي", "طبيه", "طبيب", "طبيبه", "اطباء"],
  sexuality: ["حب"],
};
const ARABIC_PREFIXES = ["وال", "بال", "لل", "كال", "فال", "ال", "و", "ب", "ل", "ك", "ف"];

const CATEGORY_ORDER: readonly SensitiveCategory[] = ["religion", "politics", "health", "sexuality"];

function arabicWordMatches(token: string, word: string): boolean {
  if (token === word) return true;
  return ARABIC_PREFIXES.some((p) => token === p + word);
}

function arabicTokenMatches(token: string, stem: string): boolean {
  if (token.startsWith(stem)) return true;
  for (const p of ARABIC_PREFIXES) {
    if (token.startsWith(p) && token.slice(p.length).startsWith(stem)) return true;
  }
  return false;
}

/** Categories a piece of text (topic name, description, focus line) belongs to, in a fixed order. */
export function classifySensitive(text: string): SensitiveCategory | null {
  const folded = fold(text);
  if (folded === "") return null;
  const tokens = folded.split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "");
  const joined = ` ${tokens.join(" ")} `;
  for (const cat of CATEGORY_ORDER) {
    for (const stem of LATIN_STEMS[cat]) if (tokens.some((t) => /^[\p{Script=Latin}\p{N}]+$/u.test(t) && t.startsWith(stem))) return cat;
    for (const w of LATIN_WORDS[cat]) if (joined.includes(` ${w} `)) return cat;
    for (const stem of ARABIC_STEMS[cat]) {
      const s = fold(stem).trim();
      if (tokens.some((t) => /\p{Script=Arabic}/u.test(t) && arabicTokenMatches(t, s))) return cat;
    }
    for (const w of ARABIC_WORDS[cat]) if (tokens.some((t) => arabicWordMatches(t, fold(w)))) return cat;
  }
  return null;
}
