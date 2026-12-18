import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/index.ts";
import { BUDGETS, type Budget } from "./choices.ts";
import { strings } from "./strings.ts";

export type Format = "markdown" | "json";

interface Props {
  markdown: string;
  json: string;
  tokens: number;
  budget: Budget;
  onBudget(b: Budget): void;
  format: Format;
  onFormat(f: Format): void;
  onCopy(): Promise<boolean>;
  onSave(): void;
  empty: boolean;
}

export function PreviewActions({ onCopy, onSave, disabled }: { onCopy(): Promise<boolean>; onSave(): void; disabled: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        disabled={disabled}
        data-testid="profile-copy"
        onClick={async () => {
          const ok = await onCopy();
          setCopied(ok);
          if (ok) setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {strings.copy}
      </Button>
      <Button variant="secondary" disabled={disabled} onClick={onSave} data-testid="profile-save">
        <Download aria-hidden /> {strings.save}
      </Button>
    </div>
  );
}

/** Text and JSON versions of the profile, the length slider and live counts. */
export function Preview({ markdown, json, tokens, budget, onBudget, format, onFormat, onCopy, onSave, empty }: Props) {
  const p = strings.preview;
  const shown = format === "markdown" ? markdown : json;
  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-sm" data-testid="profile-preview" aria-label={p.title}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{p.title}</h2>
        <Tabs value={format} onValueChange={(v) => onFormat(v as Format)}>
          <TabsList>
            <TabsTrigger value="markdown" data-testid="tab-markdown">{p.markdown}</TabsTrigger>
            <TabsTrigger value="json" data-testid="tab-json">{p.json}</TabsTrigger>
          </TabsList>
          <TabsContent value="markdown" />
          <TabsContent value="json" />
        </Tabs>
      </div>

      <label className="flex flex-col gap-1.5 text-sm font-medium" htmlFor="profile-length">
        <span className="flex items-center justify-between">
          {p.length}
          <span className="text-fg-muted" data-testid="budget-label">
            {p[budget]}
          </span>
        </span>
        <input
          id="profile-length"
          type="range"
          min={0}
          max={BUDGETS.length - 1}
          step={1}
          value={BUDGETS.indexOf(budget)}
          onChange={(e) => onBudget(BUDGETS[Number(e.target.value)] ?? "medium")}
          aria-label={p.lengthLabel}
          aria-valuetext={p[budget]}
          className="w-full cursor-pointer accent-accent"
          data-testid="profile-budget"
        />
        <span className="flex justify-between text-xs font-normal text-fg-muted" aria-hidden>
          <span>{p.short}</span>
          <span>{p.medium}</span>
          <span>{p.long}</span>
        </span>
      </label>

      {empty ? (
        <p className="rounded-control bg-surface-2 p-4 text-sm text-fg-muted" data-testid="profile-empty">
          {p.empty}
        </p>
      ) : (
        <pre
          dir="auto"
          tabIndex={0}
          aria-label={p.label}
          className="max-h-[clamp(8rem,calc(100vh-40rem),22rem)] overflow-auto whitespace-pre-wrap break-words rounded-control border border-line bg-surface-2 p-3 font-mono text-[13px] leading-relaxed"
          data-testid="profile-output"
        >
          {shown}
        </pre>
      )}
      {format === "json" ? <p className="text-xs text-fg-muted">{p.jsonNote}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-fg-muted tabular-nums" data-testid="profile-counts" role="status">
          {p.counts(shown.length, format === "markdown" ? tokens : Math.ceil(shown.length / 4))}
        </span>
        <PreviewActions onCopy={onCopy} onSave={onSave} disabled={empty} />
      </div>
    </section>
  );
}
