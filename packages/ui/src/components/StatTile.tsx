import { safeColor, ACCENT } from "../theme/tokens.ts";

export interface StatTileProps {
  title: string;
  value: string;
  detail?: string;
  color?: string;
}

/** One headline number. */
export function StatTile({ title, value, detail, color = ACCENT }: StatTileProps) {
  return (
    <div className="relative overflow-hidden rounded-card border border-line bg-surface px-4 py-3.5 shadow-sm" data-testid="stat-tile">
      <span aria-hidden className="absolute inset-y-3 start-0 w-1 rounded-e-full" style={{ background: safeColor(color) }} />
      <div className="text-xs font-medium uppercase tracking-wider text-fg-muted">{title}</div>
      <div dir="auto" className="my-1 break-words text-2xl font-bold leading-tight tracking-tight tabular-nums">
        {value}
      </div>
      {detail ? (
        <div dir="auto" className="text-sm text-fg-muted">
          {detail}
        </div>
      ) : null}
    </div>
  );
}
