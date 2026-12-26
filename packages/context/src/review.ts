// Review helpers: every line can be switched on or off before export. All functions are pure.
import { SECTION_KEYS } from "./types.ts";
import type { AnyItem, PersonalContext, SectionKey } from "./types.ts";

/** Every item with its section, in model order. */
export function listItems(ctx: PersonalContext): Array<{ section: SectionKey | "about"; item: AnyItem }> {
  const out: Array<{ section: SectionKey | "about"; item: AnyItem }> = [];
  if (ctx.about) out.push({ section: "about", item: ctx.about });
  for (const key of SECTION_KEYS) for (const item of ctx[key] as AnyItem[]) out.push({ section: key, item });
  return out;
}

/** A copy with one item switched on or off. Unknown ids leave the context unchanged. */
export function setItemEnabled(ctx: PersonalContext, id: string, enabled: boolean): PersonalContext {
  const flip = <T extends AnyItem>(item: T): T => (item.id === id ? { ...item, enabled } : item);
  return {
    ...ctx,
    about: ctx.about ? flip(ctx.about) : null,
    focus: ctx.focus.map(flip),
    topics: ctx.topics.map(flip),
    eras: ctx.eras.map(flip),
    voice: ctx.voice.map(flip),
    interests: ctx.interests.map(flip),
    movedPast: ctx.movedPast.map(flip),
    sensitive: ctx.sensitive.map(flip),
  };
}

/** A copy with a whole section switched on or off. */
export function setSectionEnabled(ctx: PersonalContext, section: SectionKey | "about", enabled: boolean): PersonalContext {
  let next = ctx;
  for (const { section: s, item } of listItems(ctx)) if (s === section) next = setItemEnabled(next, item.id, enabled);
  return next;
}

/** A copy that holds only the enabled items: what an export may contain. */
export function enabledOnly(ctx: PersonalContext): PersonalContext {
  const on = <T extends AnyItem>(items: T[]): T[] => items.filter((i) => i.enabled);
  return {
    ...ctx,
    about: ctx.about?.enabled ? ctx.about : null,
    focus: on(ctx.focus),
    topics: on(ctx.topics),
    eras: on(ctx.eras),
    voice: on(ctx.voice),
    interests: on(ctx.interests),
    movedPast: on(ctx.movedPast),
    sensitive: on(ctx.sensitive),
  };
}

/** The review model as a file (keeps disabled items; local use only, never export this). */
export function serializeContext(ctx: PersonalContext): string {
  return `${JSON.stringify(ctx, null, 2)}\n`;
}
