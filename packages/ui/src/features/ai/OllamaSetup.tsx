import { Cloud, Download, Laptop, Loader2, ShieldCheck, SkipForward } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AiError } from "./AiError.tsx";
import { Badge, Button, Progress } from "../../components/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { OLLAMA_MODELS, OLLAMA_PRESET, type AiChoice } from "./config.ts";
import { detectOllama, type OllamaState } from "./detect.ts";
import { formatBytes, lowMemoryHint } from "./format.ts";
import { pullModel, type PullProgress } from "./pull.ts";
import { strings } from "./strings.ts";

const OLLAMA_DOWNLOAD_PAGE = "https://ollama.com/download";

export interface OllamaSetupProps {
  onChoose(choice: AiChoice): void;
  onService(): void;
  onSkip(): void;
}

/** Step 1: find Ollama on this computer and offer the three ways forward. */
export function OllamaSetup({ onChoose, onService, onSkip }: OllamaSetupProps) {
  const platform = usePlatform();
  const t = strings.provider;
  const [state, setState] = useState<OllamaState | null>(null);
  const [model, setModel] = useState<string>(lowMemoryHint() ? OLLAMA_MODELS[1].model : OLLAMA_MODELS[0].model);
  const [pull, setPull] = useState<{ progress: PullProgress | null } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [stopped, setStopped] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const check = useCallback(async () => {
    setState(null);
    try {
      setState(await detectOllama(platform));
    } catch {
      setState({ kind: "not-found" });
    }
  }, [platform]);

  useEffect(() => {
    void check();
    return () => controller.current?.abort();
  }, [check]);

  const download = async (): Promise<void> => {
    const abort = new AbortController();
    controller.current = abort;
    setError(null);
    setStopped(false);
    setPull({ progress: null });
    try {
      await pullModel(platform, model, { signal: abort.signal, onProgress: (progress) => setPull({ progress }) });
      setPull(null);
      await check();
    } catch (e) {
      setPull(null);
      if (abort.signal.aborted) setStopped(true);
      else setError(e);
    }
  };

  if (state === null) {
    return (
      <div className="flex items-center gap-3 py-6 text-fg-muted" role="status">
        <Loader2 className="size-5 animate-spin" aria-hidden /> {t.checking}
      </div>
    );
  }

  const choose = (m: string): void => onChoose({ preset: OLLAMA_PRESET, baseUrl: "", model: m });

  return (
    <div className="flex flex-col gap-4">
      {state.kind === "ready" && (
        <OptionCard
          highlight
          icon={<Laptop />}
          title={t.readyTitle}
          badge={t.readyBadge}
          body={t.readyBody(state.model)}
          action={<Button onClick={() => choose(state.model)}>{t.readyButton}</Button>}
        />
      )}

      {state.kind === "no-model" && (
        <div className="rounded-card border-2 border-accent bg-surface p-5" data-testid="ollama-no-model">
          <div className="flex items-center gap-3">
            <Download className="size-5 text-accent" aria-hidden />
            <div className="text-lg font-bold">{t.noModelTitle}</div>
          </div>
          <p className="mt-1 text-sm text-fg-muted">{t.noModelBody}</p>
          <fieldset className="mt-4 flex flex-col gap-2" disabled={pull !== null} aria-label={t.modelGroup}>
            {OLLAMA_MODELS.map((m) => (
              <label key={m.model} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
                <input type="radio" name="ollama-model" className="mt-1" checked={model === m.model} onChange={() => setModel(m.model)} />
                <span className="text-sm">{t.modelOption(m.model, m.sizeGb, m.memoryGb, m.label)}</span>
              </label>
            ))}
          </fieldset>
          {lowMemoryHint() && <p className="mt-2 text-sm text-fg-muted">{t.smallHint}</p>}
          {pull === null ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button onClick={() => void download()}>
                <Download /> {t.downloadButton(model, OLLAMA_MODELS.find((m) => m.model === model)?.sizeGb ?? 9)}
              </Button>
              <span className="text-sm text-fg-muted">{t.downloadHint}</span>
            </div>
          ) : (
            <div className="mt-4" role="status" aria-live="polite">
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-semibold">{t.downloading(model)}</span>
                <span className="text-fg-muted">
                  {pull.progress && pull.progress.totalBytes > 0
                    ? t.downloadProgress(formatBytes(pull.progress.completedBytes), formatBytes(pull.progress.totalBytes))
                    : t.downloadWaiting}
                </span>
              </div>
              <Progress value={pull.progress?.fraction ?? null} label={t.downloading(model)} className="mt-2" />
              <Button variant="ghost" size="sm" className="mt-2" onClick={() => controller.current?.abort()}>
                {t.downloadStop}
              </Button>
            </div>
          )}
          {stopped && <p className="mt-3 text-sm text-fg-muted">{t.downloadStopped}</p>}
          {error !== null && (
            <div className="mt-3">
              <AiError error={error} onRetry={() => void download()} />
            </div>
          )}
        </div>
      )}

      {state.kind === "not-found" && (
        <>
          <div>
            <div className="text-lg font-bold">{t.notFoundTitle}</div>
            <p className="mt-1 text-sm text-fg-muted">{t.notFoundBody}</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => void check()}>
              {t.checkAgain}
            </Button>
          </div>
          <div className="text-sm font-semibold text-fg-muted">{t.chooseTitle}</div>
          <OptionCard
            icon={<Laptop />}
            title={t.installTitle}
            badge={t.installBadge}
            body={t.installBody}
            action={
              <>
                <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-fg-muted">
                  {t.installSteps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
                <Button variant="secondary" onClick={() => void platform.openExternal(OLLAMA_DOWNLOAD_PAGE)}>
                  {t.installButton}
                </Button>
              </>
            }
          />
          <OptionCard icon={<Cloud />} title={t.serviceTitle} badge={t.serviceBadge} body={t.serviceBody} action={<Button variant="secondary" onClick={onService}>{t.serviceButton}</Button>} />
          <OptionCard icon={<SkipForward />} title={t.skipTitle} body={t.skipBody} action={<Button variant="ghost" onClick={onSkip}>{t.skipButton}</Button>} />
        </>
      )}

      {state.kind !== "not-found" && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-sm text-fg-muted">
          <span>{t.other}</span>
          <Button variant="link" size="sm" onClick={onService}>
            {t.otherService}
          </Button>
          <Button variant="link" size="sm" onClick={onSkip}>
            {t.otherSkip}
          </Button>
        </div>
      )}
    </div>
  );
}

function OptionCard({
  icon,
  title,
  badge,
  body,
  action,
  highlight,
}: {
  icon: React.ReactNode;
  title: string;
  badge?: string;
  body: string;
  action: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <div className={`rounded-card border bg-surface p-5 ${highlight ? "border-2 border-accent" : "border-line"}`}>
      <div className="flex items-center gap-3">
        <span className="text-accent [&_svg]:size-5" aria-hidden>
          {icon}
        </span>
        <div className="text-lg font-bold">{title}</div>
        {badge ? (
          <Badge className={badge === strings.provider.readyBadge ? "bg-keep/8 text-keep" : ""}>
            {badge === strings.provider.readyBadge ? <ShieldCheck className="mr-1 size-3" aria-hidden /> : null}
            {badge}
          </Badge>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-fg-muted">{body}</p>
      <div className="mt-3">{action}</div>
    </div>
  );
}
