import schema from "../schema/personal-context.schema.json" with { type: "json" };
import { enabledOnly } from "./review.ts";
import type { PersonalContext } from "./types.ts";

export const PERSONAL_CONTEXT_SCHEMA: unknown = schema;

/** The JSON twin of the Markdown: enabled items only, with a `format` and `version` field. */
export function renderJson(ctx: PersonalContext): string {
  return `${JSON.stringify(enabledOnly(ctx), null, 2)}\n`;
}
