// What a platform script provides. The runner and the protocol know nothing about X: a new source adds
// `src/sources/<id>.ts` implementing `Source` and registers it in `src/sources/index.ts`.
import type { ItemKind } from "./protocol.ts";
import type { BrowserSettings } from "./limits.ts";

export type ItemResult =
  | { status: "done" }
  | { status: "gone" }
  | { status: "failed"; code: string };

/** The source cannot go on. `needs-user`: the user must act in the window, then the same item is retried. */
export class StopSignal extends Error {
  readonly kind: "needs-user" | "stop";
  readonly reason: string;
  readonly code: string;
  constructor(kind: "needs-user" | "stop", reason: string, code: string) {
    super(code);
    this.kind = kind;
    this.reason = reason;
    this.code = code;
  }
}

export interface SourceContext {
  /** A Playwright `Page`; typed loosely so the runner stays free of Playwright. */
  page: unknown;
  settings: BrowserSettings;
}

export interface Source {
  readonly id: string;
  /** The only origin this source's script may open. */
  allowedOrigin(): string;
  /** The page the sign-in window opens on. */
  signInUrl(): string;
  /** True when the page shows a signed-in account (read from the URL and the page only), with its handle. */
  readSignedIn(ctx: SourceContext): Promise<{ handle: string } | null>;
  /** Opens the home page and returns the signed-in handle, or throws a `StopSignal`. */
  checkAccount(ctx: SourceContext): Promise<string>;
  /** One browser action for one item. May throw a `StopSignal`. */
  act(ctx: SourceContext, handle: string, item: { id: string; kind: ItemKind }): Promise<ItemResult>;
}
