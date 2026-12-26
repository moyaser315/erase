import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/index.ts";
import { strings } from "./strings.ts";

/** A value the user must paste somewhere else, with a copy button. */
export function CopyField({ label, value, testId }: { label: string; value: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // No clipboard permission: the text is selectable below, so the user can still copy it by hand.
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <span className="text-sm font-semibold">{label}</span>
      <div className="flex items-center gap-2">
        <code dir="ltr" className="min-w-0 flex-1 select-all break-all rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm">
          {value}
        </code>
        <Button variant="secondary" size="sm" onClick={() => void copy()} aria-label={`${strings.wizard.copy}: ${label}`}>
          {copied ? <Check /> : <Copy />}
          {copied ? strings.wizard.copied : strings.wizard.copy}
        </Button>
      </div>
    </div>
  );
}
