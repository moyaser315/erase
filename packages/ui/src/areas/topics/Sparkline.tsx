import { safeColor } from "../../theme/tokens.ts";
import { perYearText, yearSpan } from "./format.ts";
import { strings } from "./strings.ts";

/** Posts per year as small bars, every year between the first and the last (empty years are gaps). */
export function Sparkline({ name, perYear, color }: { name: string; perYear: Readonly<Record<string, number>>; color: string }) {
  if (Object.keys(perYear).length === 0) return null;
  const { first, last } = yearSpan(perYear);
  const years: number[] = [];
  for (let y = first; y <= last; y++) years.push(y);
  const max = Math.max(1, ...years.map((y) => perYear[y] ?? 0));
  const w = 100;
  const h = 28;
  const gap = years.length > 1 ? 2 : 0;
  const bar = Math.min(16, (w - gap * (years.length - 1)) / years.length);
  const total = bar * years.length + gap * (years.length - 1);
  const x0 = (w - total) / 2;
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={strings.tile.sparkline(name, perYearText(perYear))}
      className="h-7 w-full"
      preserveAspectRatio="none"
      data-testid="sparkline"
    >
      {years.map((y, i) => {
        const n = perYear[y] ?? 0;
        const bh = n === 0 ? 1 : Math.max(2, (n / max) * h);
        return <rect key={y} x={x0 + i * (bar + gap)} y={h - bh} width={bar} height={bh} rx={1.5} fill={safeColor(color)} opacity={n === 0 ? 0.25 : 0.9} />;
      })}
    </svg>
  );
}
