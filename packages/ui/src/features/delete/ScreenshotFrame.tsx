import type { ReactNode } from "react";

/**
 * A simple drawing of the page the user will see on X, so they know what to look for. It is made of plain markup, not
 * a screenshot of X's site, so it cannot go out of date in a way that confuses; the `alt` text describes it.
 */
export function ScreenshotFrame({ title, alt, children }: { title: string; alt: string; children: ReactNode }) {
  return (
    <figure className="overflow-hidden rounded-card border border-line bg-bg" role="img" aria-label={alt}>
      <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-3 py-2" aria-hidden>
        <span className="size-2.5 rounded-full bg-danger/70" />
        <span className="size-2.5 rounded-full bg-borderline" />
        <span className="size-2.5 rounded-full bg-keep" />
        <span className="ml-2 truncate rounded-full bg-bg px-3 py-0.5 text-xs text-fg-muted">{title}</span>
      </div>
      <div className="flex flex-col gap-2 p-4 text-sm" aria-hidden>
        {children}
      </div>
    </figure>
  );
}

/** A row of the drawing; `mark` rings the thing the user must find. */
export function FrameRow({ children, mark = false }: { children: ReactNode; mark?: boolean }) {
  return (
    <div className={`rounded-lg border px-3 py-2 ${mark ? "border-accent bg-accent/10 font-semibold ring-2 ring-accent/40" : "border-line bg-surface text-fg-muted"}`}>
      {children}
    </div>
  );
}
