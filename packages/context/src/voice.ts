// Voice statistics: numbers only. No text is kept, quoted or hashed.
import { round4 } from "./text.ts";
import type { ContextInput, ContextPost, Provenance, VoiceItem } from "./types.ts";

const EMOJI = /\p{Extended_Pictographic}/u;
const ARABIC_LETTER = /\p{Script=Arabic}/gu;
const LATIN_LETTER = /\p{Script=Latin}/gu;
const MIXED_MIN_LETTERS = 3;

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1) + 0.5))]!;
}

function dayPart(hour: number): string {
  if (hour < 6) return "night";
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

function item(facet: VoiceItem["facet"], summary: string, values: VoiceItem["values"], provenance: Provenance): VoiceItem {
  return { id: `voice:${facet}`, enabled: true, provenance, sensitive: null, facet, summary, values };
}

/** Voice lines from all inputs' own posts (reposts and posts without text are skipped for text stats). */
export function voiceItems(inputs: readonly ContextInput[], utcOffsetHours: number, base: Omit<Provenance, "data" | "from" | "to">): VoiceItem[] {
  const all: ContextPost[] = inputs.flatMap((i) => [...i.posts]);
  if (all.length === 0) return [];
  const dates = all.map((p) => p.created_at.slice(0, 10)).sort();
  const prov: Provenance = { ...base, data: "posts", from: dates[0]!, to: dates[dates.length - 1]! };
  const own = all.filter((p) => p.kind !== "repost" && p.lang_class !== "none" && p.clean_text.trim() !== "");
  const out: VoiceItem[] = [];

  if (own.length > 0) {
    const n = own.length;
    const count = (c: string) => own.filter((p) => p.lang_class === c).length;
    const ar = count("arabic") / n;
    const az = count("arabizi") / n;
    const la = count("latin") / n;
    const parts = [
      ["Arabic", ar],
      ["Latin-script (mostly English)", la],
      ["Arabizi (Arabic in Latin letters)", az],
    ] as const;
    const listed = parts.filter(([, v]) => v >= 0.01).sort((a, b) => b[1] - a[1]);
    out.push(
      item(
        "languages",
        `Writes in ${listed.map(([name, v]) => `${name} ${pct(v)}`).join(", ")}.`,
        { arabic: round4(ar), arabizi: round4(az), latin: round4(la), textPosts: n },
        prov,
      ),
    );

    const mixed = own.filter((p) => (p.clean_text.match(ARABIC_LETTER)?.length ?? 0) >= MIXED_MIN_LETTERS && (p.clean_text.match(LATIN_LETTER)?.length ?? 0) >= MIXED_MIN_LETTERS).length / n;
    if (mixed >= 0.02) out.push(item("mix", `Mixes Arabic and Latin letters in ${pct(mixed)} of posts.`, { mixedShare: round4(mixed) }, prov));

    const lengths = own.map((p) => [...p.clean_text].length).sort((a, b) => a - b);
    const median = quantile(lengths, 0.5);
    const p90 = quantile(lengths, 0.9);
    const bucket = median < 60 ? "short" : median <= 140 ? "medium" : "long";
    out.push(item("length", `Typical post is ${bucket}: about ${median} characters (90% are under ${p90}).`, { median, p90, bucket }, prov));

    const emojiShare = own.filter((p) => EMOJI.test(p.text ?? p.clean_text)).length / n;
    const level = emojiShare === 0 ? "none" : emojiShare < 0.05 ? "rare" : emojiShare < 0.25 ? "occasional" : "frequent";
    out.push(item("emoji", level === "none" ? "Does not use emoji." : `Emoji use is ${level} (${pct(emojiShare)} of posts).`, { share: round4(emojiShare), level }, prov));
  }

  const parts: Record<string, number> = { post: 0, reply: 0, repost: 0 };
  for (const p of all) parts[p.kind]!++;
  const total = all.length;
  const dominant = (["post", "reply", "repost"] as const).reduce((a, b) => (parts[b]! > parts[a]! ? b : a));
  out.push(
    item(
      "kinds",
      `${pct(parts.post! / total)} original posts, ${pct(parts.reply! / total)} replies, ${pct(parts.repost! / total)} reposts.`,
      { post: round4(parts.post! / total), reply: round4(parts.reply! / total), repost: round4(parts.repost! / total), dominant },
      prov,
    ),
  );

  const hours = new Array<number>(24).fill(0);
  const months = new Set<string>();
  for (const p of all) {
    const d = new Date(p.created_at);
    if (Number.isNaN(d.getTime())) continue;
    hours[(d.getUTCHours() + Math.round(utcOffsetHours) + 24) % 24]!++;
    months.add(p.created_at.slice(0, 7));
  }
  const parts4: Record<string, number> = { night: 0, morning: 0, afternoon: 0, evening: 0 };
  hours.forEach((c, h) => (parts4[dayPart(h)]! += c));
  const peak = Object.keys(parts4).reduce((a, b) => (parts4[b]! > parts4[a]! ? b : a));
  const perMonth = Math.round((total / Math.max(1, months.size)) * 10) / 10;
  out.push(item("rhythm", `Posts about ${perMonth} times in an active month, mostly in the ${peak}.`, { postsPerActiveMonth: perMonth, peakPartOfDay: peak, activeMonths: months.size }, prov));
  return out;
}

