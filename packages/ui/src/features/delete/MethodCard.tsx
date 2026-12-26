import { Cloud, Globe } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, Button } from "../../components/index.ts";
import { cn } from "../../lib/cn.ts";

/** One way to delete, as a card next to the others. Plain words, the cost and time up front, one button. */
export function MethodCard({
  kind,
  title,
  tagline,
  recommended,
  selected,
  unavailable,
  status,
  children,
  chooseLabel,
  selectedLabel,
  onChoose,
  testId,
}: {
  kind: "api" | "browser";
  title: string;
  tagline: string;
  recommended?: string | undefined;
  selected: boolean;
  /** The plain reason this method cannot run here, or `null`. */
  unavailable: string | null;
  status: ReactNode;
  children: ReactNode;
  chooseLabel: string;
  selectedLabel: string;
  onChoose(): void;
  testId: string;
}) {
  const Icon = kind === "api" ? Cloud : Globe;
  return (
    <div
      className={cn("flex flex-col gap-3 rounded-card border p-4", selected ? "border-accent bg-accent/5 ring-2 ring-accent/30" : "border-line bg-surface", unavailable !== null && "opacity-80")}
      data-testid={testId}
      aria-current={selected ? "true" : undefined}
    >
      <div className="flex items-start gap-3">
        <Icon className={cn("mt-0.5 size-5 shrink-0", kind === "api" ? "text-accent" : "text-fg-muted")} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold">{title}</h3>
            {recommended !== undefined ? <Badge className="bg-keep/8 text-keep">{recommended}</Badge> : null}
          </div>
          <p className="text-sm text-fg-muted">{tagline}</p>
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 text-sm">{children}</div>
      <div className="text-sm font-semibold" data-testid={`${testId}-status`}>
        {unavailable !== null ? <span className="text-fg-muted">{unavailable}</span> : status}
      </div>
      <Button variant={selected ? "secondary" : "primary"} disabled={unavailable !== null || selected} onClick={onChoose} data-testid={`${testId}-choose`}>
        {selected ? selectedLabel : chooseLabel}
      </Button>
    </div>
  );
}
