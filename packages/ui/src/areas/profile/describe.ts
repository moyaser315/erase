import type { AnyItem, EraItem, FocusItem, InterestItem, MovedPastItem, PersonalContext, Provenance, SectionKey, SensitiveItem, TopicItem, VoiceItem } from "@erase/context";
import { getSource } from "../../sources/registry.ts";
import { strings } from "./strings.ts";

const yearOf = (date: string | null): string => (date ? date.slice(0, 4) : "");

function range(p: Provenance): string {
  const a = yearOf(p.from);
  const b = yearOf(p.to);
  if (!a && !b) return "";
  return a === b || !b ? a : `${a}–${b}`;
}

function sourceNames(p: Provenance): string {
  const names = p.sources.map((id) => {
    try {
      return getSource(id)?.name ?? id;
    } catch {
      return id;
    }
  });
  return names.join(", ") || "your account";
}

/** "from 1,240 posts, 2016–2024, X": where a line comes from, in small text. */
export function provenanceText(ctx: PersonalContext, p: Provenance): string {
  const t = strings.provenance;
  const names = sourceNames(p);
  switch (p.data) {
    case "user":
      return t.user;
    case "project":
      return t.project;
    case "likes":
      return t.likes(names);
    case "eras":
      return t.eras(range(p), names);
    default: {
      const matching = ctx.sources.filter((s) => p.sources.includes(s.sourceId));
      const count = matching.length ? matching.reduce((n, s) => n + s.posts, 0) : null;
      return t.posts(count, range(p), names);
    }
  }
}

export interface Line {
  label: string;
  detail?: string;
}

/** The words for one line: a label (may be Arabic) and a short detail. */
export function lineOf(section: SectionKey | "about", item: AnyItem): Line {
  switch (section) {
    case "about":
      return { label: (item as { text: string }).text };
    case "focus":
      return { label: (item as FocusItem).text };
    case "topics": {
      const t = item as TopicItem;
      return { label: t.name, detail: strings.topicDetail(t.posts, strings.trend[t.trend]) };
    }
    case "eras":
      return { label: (item as EraItem).summary };
    case "voice":
      return { label: (item as VoiceItem).summary };
    case "interests": {
      const i = item as InterestItem;
      return { label: i.topic, detail: strings.interestDetail(i.likes) };
    }
    case "movedPast": {
      const m = item as MovedPastItem;
      return { label: m.topic, detail: strings.reason[m.reason] };
    }
    default: {
      const s = item as SensitiveItem;
      return { label: s.topic, detail: strings.categoryLabel[s.category] };
    }
  }
}
