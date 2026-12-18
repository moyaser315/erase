const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `2019-03-01` as `Mar 2019`. */
export function monthYear(date: string): string {
  const year = date.slice(0, 4);
  const month = Number(date.slice(5, 7));
  return month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${year}` : year;
}

/** Years a topic was active, first to last, as numbers. */
export function yearSpan(perYear: Readonly<Record<string, number>>): { first: number; last: number } {
  const years = Object.keys(perYear).map(Number);
  return { first: Math.min(...years), last: Math.max(...years) };
}

/** `2019: 4, 2020: 0, …` for screen readers; every year in the span, including empty ones. */
export function perYearText(perYear: Readonly<Record<string, number>>): string {
  const { first, last } = yearSpan(perYear);
  const parts: string[] = [];
  for (let y = first; y <= last; y++) parts.push(`${y}: ${perYear[y] ?? 0}`);
  return parts.join(", ");
}
