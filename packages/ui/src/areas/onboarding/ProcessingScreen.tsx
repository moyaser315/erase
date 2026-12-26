import { CheckCircle2, Circle, Loader2, MinusCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import { StatTile } from "../../components/StatTile.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Progress } from "../../components/ui/progress.tsx";
import { MODEL_TOTAL_BYTES } from "../../model/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { getSource } from "../../sources/registry.ts";
import { useServices } from "../../state/services.tsx";
import { formatDuration } from "../../state/tasks.ts";
import type { ArchiveSummary } from "../../state/summary.ts";
import { ARCHIVE_PATH, PROCESSING_PATH } from "./flow.ts";
import { OnboardingFrame } from "./OnboardingFrame.tsx";
import { initialSteps, processArchive, type ProcessDeps, type StepId, type StepPatch, type StepState } from "./process-archive.ts";
import { useOnboardingStore } from "./store.ts";
import { strings } from "./strings.ts";

interface ViewStep extends StepState {
  etaSeconds: number | null;
  loadedBytes: number;
}

type Run = { phase: "running" } | { phase: "cancelled" } | { phase: "error"; error: unknown } | { phase: "done" };

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

/** Busiest year of an archive and its post count, or `null` for an archive with no dated posts. */
export function busiestYear(summary: ArchiveSummary): { year: string; count: number } | null {
  let best: { year: string; count: number } | null = null;
  for (const [year, count] of Object.entries(summary.postsPerYear)) {
    if (best === null || count > best.count) best = { year, count };
  }
  return best;
}

export interface ProcessingScreenProps {
  /** Replace the steps' work (tests). */
  deps?: ProcessDeps;
}

/** Step 6: one progress bar per step, early insight tiles, and Cancel. Goes to the story when done. */
export function ProcessingScreen({ deps }: ProcessingScreenProps = {}) {
  const services = useServices();
  const platform = usePlatform();
  const navigate = useNavigate();
  const pick = useOnboardingStore((s) => s.pick);
  const summary = useOnboardingStore((s) => s.summary);
  const [steps, setSteps] = useState<Record<StepId, ViewStep>>(() => {
    const base = initialSteps();
    return {
      read: { ...base.read, etaSeconds: null, loadedBytes: 0 },
      model: { ...base.model, etaSeconds: null, loadedBytes: 0 },
      analyze: { ...base.analyze, etaSeconds: null, loadedBytes: 0 },
    };
  });
  const [run, setRun] = useState<Run>({ phase: "running" });
  const controller = useRef<AbortController | null>(null);
  const started = useRef(false);
  // Kept when the run starts so the screen still has them after the flow store is cleared.
  const kept = useRef({ pick, summary });

  const start = (): void => {
    const { pick: p, summary: s } = kept.current;
    if (p === null || s === null) return;
    const abort = new AbortController();
    controller.current = abort;
    setRun({ phase: "running" });
    setSteps((prev) => ({
      read: { ...prev.read, ...initialSteps().read },
      model: { ...prev.model, ...initialSteps().model, loadedBytes: 0 },
      analyze: { ...prev.analyze, ...initialSteps().analyze, etaSeconds: null },
    }));
    void platform.keepAwake(true).catch(() => false);
    processArchive(services, p, s, {
      signal: abort.signal,
      ...(deps ? { deps } : {}),
      onStep: (id: StepId, patch: StepPatch) =>
        setSteps((prev) => ({ ...prev, [id]: { ...prev[id], ...patch, etaSeconds: patch.etaSeconds === undefined ? prev[id].etaSeconds : patch.etaSeconds, loadedBytes: patch.loadedBytes ?? prev[id].loadedBytes } })),
    })
      .then(() => {
        setRun({ phase: "done" });
        useOnboardingStore.store.getState().finish();
        navigate("/story", { replace: true });
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted || (error as { code?: string }).code === "network_cancelled") setRun({ phase: "cancelled" });
        else setRun({ phase: "error", error });
      })
      .finally(() => void platform.keepAwake(false).catch(() => false));
  };

  useEffect(() => {
    if (kept.current.pick === null || kept.current.summary === null) {
      navigate(ARCHIVE_PATH, { replace: true });
      return;
    }
    if (started.current) return;
    started.current = true;
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = summary ?? kept.current.summary;
  if (shown === null) return null;
  const source = getSource(shown.sourceId);
  const busiest = busiestYear(shown);
  const running = run.phase === "running";

  return (
    <OnboardingFrame testId="area-onboarding-processing" title={strings.processingTitle} intro={strings.processingIntro} step={3} wide>
      <section aria-label={strings.firstLook} className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{strings.firstLook}</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatTile
            title={strings.tileYears(source.name)}
            value={shown.years.length.toLocaleString("en")}
            {...(shown.firstYear !== null && shown.lastYear !== null ? { detail: strings.tileYearsDetail(shown.firstYear, shown.lastYear) } : {})}
          />
          <StatTile title={strings.tilePosts} value={shown.postCount.toLocaleString("en")} />
          <StatTile
            title={strings.tileBusiest}
            value={busiest?.year ?? "—"}
            {...(busiest ? { detail: strings.tileBusiestDetail(busiest.count) } : {})}
          />
        </div>
      </section>
      <ol className="flex flex-col gap-3" aria-label="Progress">
        <StepRow
          id="read"
          label={strings.stepRead}
          step={steps.read}
          detail={steps.read.status === "done" ? strings.stepDone : ""}
        />
        <StepRow
          id="model"
          label={strings.stepModel}
          step={steps.model}
          detail={modelDetail(steps.model)}
          note={steps.model.status === "running" || steps.model.status === "waiting" ? `${strings.modelSize(Math.round(MODEL_TOTAL_BYTES / 1_000_000))}. ${strings.modelWhy}` : undefined}
        />
        <StepRow
          id="analyze"
          label={strings.stepAnalyze}
          step={steps.analyze}
          detail={steps.analyze.status === "running" ? (strings.analyzeStages[steps.analyze.detail] ?? strings.analyzeStages.parse ?? "") : steps.analyze.status === "done" ? strings.stepDone : ""}
          eta={steps.analyze.status === "running" ? steps.analyze.etaSeconds : null}
          note={steps.analyze.status === "running" ? strings.analyzeWait : undefined}
        />
      </ol>

      {run.phase === "error" ? (
        <ErrorMessage
          error={run.error}
          onAction={(kind) => {
            if (kind === "choose-file") navigate(ARCHIVE_PATH);
            else start();
          }}
        />
      ) : null}

      {run.phase === "cancelled" ? (
        <div role="status" className="rounded-card border border-line bg-surface p-4" data-testid="processing-cancelled">
          <div className="font-bold">{strings.cancelled}</div>
          <p className="mt-0.5 text-sm text-fg-muted">{strings.cancelledHint}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button onClick={start}>{strings.startAgain}</Button>
            <Button variant="secondary" onClick={() => navigate(ARCHIVE_PATH)}>
              {strings.chooseAnother}
            </Button>
          </div>
        </div>
      ) : null}

      {running ? (
        <div>
          <Button variant="secondary" onClick={() => controller.current?.abort()}>
            {strings.cancel}
          </Button>
        </div>
      ) : null}

    </OnboardingFrame>
  );
}

function modelDetail(step: ViewStep): string {
  if (step.status === "skipped") return strings.stepSkipped;
  if (step.status === "done") return step.detail === "ready" ? strings.modelReady : strings.stepDone;
  if (step.status === "running" && step.loadedBytes > 0) {
    return strings.modelProgress(megabytes(step.loadedBytes), megabytes(MODEL_TOTAL_BYTES));
  }
  return step.status === "waiting" ? strings.stepWaiting : "";
}

function StepRow({
  id,
  label,
  step,
  detail,
  note,
  eta,
}: {
  id: StepId;
  label: string;
  step: StepState;
  detail: string;
  note?: string | undefined;
  eta?: number | null | undefined;
}) {
  const icon =
    step.status === "done" ? (
      <CheckCircle2 className="size-5 text-keep" aria-hidden />
    ) : step.status === "running" ? (
      <Loader2 className="size-5 animate-spin text-accent" aria-hidden />
    ) : step.status === "skipped" ? (
      <MinusCircle className="size-5 text-fg-muted" aria-hidden />
    ) : (
      <Circle className="size-5 text-line" aria-hidden />
    );
  return (
    <li className="rounded-card border border-line bg-surface p-4" data-testid={`step-${id}`} data-status={step.status}>
      <div className="flex items-center gap-3">
        {icon}
        <div className="flex-1 font-semibold">{label}</div>
        {eta !== null && eta !== undefined ? <div className="text-sm text-fg-muted">{strings.timeLeft(formatDuration(eta))}</div> : null}
      </div>
      {step.status === "running" || step.status === "done" ? (
        <Progress value={step.status === "done" ? 1 : step.progress} label={label} className="mt-3" />
      ) : null}
      {detail !== "" ? (
        <div className="mt-2 text-sm text-fg-muted" aria-live="polite">
          {detail}
        </div>
      ) : null}
      {note !== undefined ? <p className="mt-1 text-sm text-fg-muted">{note}</p> : null}
    </li>
  );
}
