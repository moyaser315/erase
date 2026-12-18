import { listItems, setItemEnabled, type AboutItem, type PersonalContext, type SectionKey } from "@erase/context";
import { accountDir } from "../../platform/paths.ts";
import type { AppFiles } from "../../platform/types.ts";

export type Budget = "short" | "medium" | "long";
export const BUDGETS: readonly Budget[] = ["short", "medium", "long"];
export const ABOUT_MAX = 600;

/** What the user decided on this page. Saved per account; never part of the project file. */
export interface Choices {
  version: 1;
  /** The About text the user wrote. */
  about: string;
  /** Item id -> on or off, only where it differs from the default. */
  overrides: Record<string, boolean>;
  budget: Budget;
}

export const defaultChoices = (): Choices => ({ version: 1, about: "", overrides: {}, budget: "medium" });

export const choicesPath = (accountKey: string): string => `${accountDir(accountKey)}/context/choices.json`;

export function parseChoices(text: string | null): Choices {
  const base = defaultChoices();
  if (text === null) return base;
  try {
    const raw = JSON.parse(text) as Partial<Choices> | null;
    if (raw === null || typeof raw !== "object") return base;
    const overrides: Record<string, boolean> = {};
    if (raw.overrides && typeof raw.overrides === "object") {
      for (const [id, on] of Object.entries(raw.overrides)) if (typeof on === "boolean") overrides[id] = on;
    }
    return {
      version: 1,
      about: typeof raw.about === "string" ? raw.about.slice(0, ABOUT_MAX) : "",
      overrides,
      budget: BUDGETS.includes(raw.budget as Budget) ? (raw.budget as Budget) : "medium",
    };
  } catch {
    return base;
  }
}

export async function loadChoices(files: AppFiles, accountKey: string): Promise<Choices> {
  return parseChoices(await files.readText(choicesPath(accountKey)));
}

export async function saveChoices(files: AppFiles, accountKey: string, choices: Choices): Promise<void> {
  await files.writeText(choicesPath(accountKey), `${JSON.stringify(choices, null, 2)}\n`, { atomic: true });
}

const ABOUT_PROVENANCE: AboutItem["provenance"] = { sources: [], accounts: [], data: "user", from: null, to: null };

/** The built model with the user's About text and switches applied. */
export function applyChoices(base: PersonalContext, choices: Choices): PersonalContext {
  const text = choices.about.trim();
  let ctx: PersonalContext = {
    ...base,
    about: text === "" ? null : { id: "about", text, enabled: choices.overrides.about ?? true, provenance: ABOUT_PROVENANCE, sensitive: null },
  };
  for (const [id, on] of Object.entries(choices.overrides)) if (id !== "about") ctx = setItemEnabled(ctx, id, on);
  return ctx;
}

/** Switch a whole section: records an override for every item whose state would change. */
export function withSection(choices: Choices, ctx: PersonalContext, section: SectionKey, on: boolean): Choices {
  const overrides = { ...choices.overrides };
  for (const { section: s, item } of listItems(ctx)) if (s === section) overrides[item.id] = on;
  return { ...choices, overrides };
}

export function withItem(choices: Choices, id: string, on: boolean): Choices {
  return { ...choices, overrides: { ...choices.overrides, [id]: on } };
}
