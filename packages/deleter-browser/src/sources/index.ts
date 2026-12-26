// Registry of sources. A new platform adds `src/sources/<id>.ts` and one line here.
import type { Source } from "../source.ts";
import { XSource } from "./x.ts";

export const SOURCE_IDS = ["x"] as const;

/** `baseUrl` is only passed by tests (a local page server); the app never sets it. */
export function createSource(id: string, baseUrl?: string): Source | null {
  switch (id) {
    case "x":
      return new XSource(baseUrl);
    default:
      return null;
  }
}
