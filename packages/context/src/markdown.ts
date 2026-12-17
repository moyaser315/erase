// Markdown renderer: concise text to paste into custom instructions or a system prompt.
import { hasArabic } from "./text.ts";
import { enabledOnly } from "./review.ts";
import type { PersonalContext } from "./types.ts";

export interface MarkdownOptions {
  /** Approximate token budget; lowest-priority lines are dropped first. Default: no limit. */
  tokenBudget?: number;
  /** Wrap Arabic names in bidi isolates so they stay intact inside English lines. Default true. */
  bidi?: boolean;
}

const FSI = "\u2068";
const PDI = "\u2069";

/** Rough token count: about 4 Latin characters or 2 other characters per token. */
export function estimateTokens(text: string): number {
  let t = 0;
  for (const ch of text) t += /^[\x00-\x7F]$/.test(ch) ? 0.25 : 0.5;
  return Math.ceil(t);
}

interface Line {
  section: number;
  order: number;
  priority: number;
  text: string;
}

const HEADINGS = ["About me", "Current focus", "Topics", "Eras", "Voice", "Interests", "Moved past (do not bring up)", "Shared by choice"];

const CATEGORY_LABEL = { religion: "Faith", politics: "Politics", health: "Health", sexuality: "Sexuality" } as const;

export function renderMarkdown(ctx: PersonalContext, options: MarkdownOptions = {}): string {
  const c = enabledOnly(ctx);
  const iso = (name: string): string => (options.bidi === false || !hasArabic(name) ? name : `${FSI}${name}${PDI}`);
  const lines: Line[] = [];
  let order = 0;
  const add = (section: number, priority: number, text: string) => lines.push({ section, priority, order: order++, text });

  if (c.about) add(0, 0, c.about.text);
  for (const f of c.focus) add(1, f.kind === "declared" ? 1 : 2, `- ${f.text}`);
  c.topics.forEach((t, i) => {
    const years = t.firstSeen.slice(0, 4) === t.lastSeen.slice(0, 4) ? t.firstSeen.slice(0, 4) : `${t.firstSeen.slice(0, 4)}\u2013${t.lastSeen.slice(0, 4)}`;
    const trend = t.trend === "steady" ? "" : `, ${t.trend}`;
    add(2, 3 + Math.floor(i / 3), `- ${iso(t.name)}: ${Math.round(t.weight * 100)}% of posts, ${years}${trend}`);
  });
  const erasNewestFirst = [...c.eras].reverse();
  erasNewestFirst.forEach((e, i) => add(3, 4 + Math.floor(i / 2), `- ${e.summary.split(": ")[0]}: ${e.topics.map(iso).join(", ")}`));
  c.voice.forEach((v) => add(4, v.facet === "languages" ? 2 : 5, `- ${v.summary}`));
  c.interests.forEach((it, i) => add(5, 7 + Math.floor(i / 3), `- ${iso(it.topic)}`));
  c.movedPast.forEach((m) => add(6, 3, `- ${iso(m.topic)}`));
  c.sensitive.forEach((s) => add(7, 6, `- ${CATEGORY_LABEL[s.category]}: ${iso(s.topic)}`));

  const title = "# Personal context\n";
  let chosen = lines;
  if (options.tokenBudget !== undefined) {
    const budget = options.tokenBudget;
    let used = estimateTokens(title);
    const take = new Set<Line>();
    const headed = new Set<number>();
    for (const l of [...lines].sort((a, b) => a.priority - b.priority || a.order - b.order)) {
      const cost = estimateTokens(l.text) + 1 + (headed.has(l.section) ? 0 : estimateTokens(HEADINGS[l.section]!) + 3);
      if (used + cost > budget) continue;
      used += cost;
      take.add(l);
      headed.add(l.section);
    }
    chosen = lines.filter((l) => take.has(l));
  }

  const parts: string[] = [title];
  for (let s = 0; s < HEADINGS.length; s++) {
    const ls = chosen.filter((l) => l.section === s);
    if (ls.length === 0) continue;
    parts.push(`## ${HEADINGS[s]}\n`, `${ls.map((l) => l.text).join("\n")}\n`);
  }
  return parts.join("\n");
}
