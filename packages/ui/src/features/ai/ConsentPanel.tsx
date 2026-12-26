import type { EstimateResult } from "@erase/core";
import { Loader2, ShieldCheck, Send } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "../../components/index.ts";
import { useApp, useServices } from "../../state/services.tsx";
import { AiError } from "./AiError.tsx";
import { choiceOf, hostLabel, isLocalChoice } from "./config.ts";
import { estimateRun } from "./run.ts";
import { strings } from "./strings.ts";

export interface ConsentPanelProps {
  /** Called with the host the user agreed to (the local address for a local AI). */
  onStart(consentedHost: string): void;
  disabled?: boolean;
}

/** The privacy and cost screen: what is sent where, how much, what it costs, and a consent box each time. */
export function ConsentPanel({ onStart, disabled }: ConsentPanelProps) {
  const services = useServices();
  const project = useApp((s) => s.project);
  const t = strings.consent;
  const boxId = useId();
  const choice = choiceOf(project);
  const local = choice !== null && isLocalChoice(choice);
  const host = choice === null ? "" : hostLabel(choice);
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [agreed, setAgreed] = useState(false);

  const load = async (signal?: AbortSignal): Promise<void> => {
    setError(null);
    setEstimate(null);
    try {
      setEstimate(await estimateRun(services, signal));
    } catch (e) {
      if (!signal?.aborted) setError(e);
    }
  };

  useEffect(() => {
    if (local || choice === null) return;
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
    // The estimate depends on the provider, model and focus the user just chose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, choice?.preset, choice?.model, choice?.baseUrl, project?.llm_focus]);

  if (choice === null) return null;

  if (local) {
    return (
      <div className="rounded-card border border-keep/40 bg-keep/5 p-5" data-testid="consent-local">
        <div className="flex items-center gap-2 text-lg font-bold">
          <ShieldCheck className="size-5 text-keep" aria-hidden /> {t.localTitle}
        </div>
        <p className="mt-1 text-sm text-fg-muted">{t.localBody(host)}</p>
        <p className="mt-1 text-sm text-fg-muted">{t.cached}</p>
        <Button className="mt-4" disabled={disabled} onClick={() => onStart(host)}>
          {t.startLocal}
        </Button>
      </div>
    );
  }

  const total = estimate?.total;
  return (
    <div className="rounded-card border border-borderline/60 bg-surface p-5" data-testid="consent-cloud">
      <div className="flex items-center gap-2 text-lg font-bold">
        <Send className="size-5 text-borderline" aria-hidden /> {t.cloudTitle(host)}
      </div>
      <p className="mt-2 text-sm">{t.cloudIntro}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-fg-muted">
        {t.sentList.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-fg-muted">{t.notSentList}</p>

      {error !== null ? (
        <div className="mt-3">
          <AiError error={error} onRetry={() => void load()} />
        </div>
      ) : total === undefined ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-fg-muted" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden /> {t.estimating}
        </div>
      ) : (
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 rounded-xl bg-surface-2 p-4 text-sm">
          <dt className="text-fg-muted">{t.factHost}</dt>
          <dd className="font-semibold">{total.host}</dd>
          <dt className="text-fg-muted">{t.factPosts}</dt>
          <dd className="font-semibold">{(estimate?.classify?.posts ?? total.posts).toLocaleString("en-US")}</dd>
          <dt className="text-fg-muted">{t.factChars}</dt>
          <dd className="font-semibold">{total.characters.toLocaleString("en-US")}</dd>
          <dt className="text-fg-muted">{t.factRequests}</dt>
          <dd className="font-semibold">{total.requests.toLocaleString("en-US")}</dd>
          <dt className="text-fg-muted">{t.factTokens}</dt>
          <dd className="font-semibold">{t.tokens(total.input_tokens, total.output_tokens)}</dd>
          <dt className="text-fg-muted">{t.factCost}</dt>
          <dd className="font-semibold" data-testid="consent-cost">
            {total.cost_usd === null ? t.costUnknown : t.costValue(total.cost_usd)}
          </dd>
        </dl>
      )}

      <p className="mt-3 text-xs text-fg-muted">{t.cached}</p>
      <label htmlFor={boxId} className="mt-4 flex cursor-pointer items-start gap-3 text-sm font-semibold">
        <input id={boxId} type="checkbox" className="mt-0.5 size-4" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        {t.checkbox(host)}
      </label>
      <Button className="mt-4" disabled={!agreed || total === undefined || disabled} onClick={() => onStart(host)}>
        {t.start}
      </Button>
    </div>
  );
}
