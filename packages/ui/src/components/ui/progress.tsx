import { Progress as P } from "radix-ui";
import { cn } from "../../lib/cn.ts";

/** `value` is 0 to 1; `null` shows an animated bar for work of unknown length. */
export function Progress({ value, className, label }: { value: number | null; className?: string; label?: string }) {
  const percent = value === null ? null : Math.max(0, Math.min(100, Math.round(value * 100)));
  return (
    <P.Root
      value={percent}
      aria-label={label}
      className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-line-strong/35", className)}
    >
      <P.Indicator
        className={cn(
          "h-full rounded-full bg-accent transition-[width] duration-300 ease-out",
          percent === null && "w-1/3 animate-[indeterminate_1.4s_ease-in-out_infinite]",
        )}
        style={percent === null ? undefined : { width: `${percent}%` }}
      />
    </P.Root>
  );
}
