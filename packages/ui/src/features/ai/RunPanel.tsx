import { CheckCircle2, Pause } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { BackgroundTask, Button } from "../../components/index.ts";
import { useTasks } from "../../state/services.tsx";
import { AiError } from "./AiError.tsx";
import { cancelLabeling, TASK_ID } from "./run.ts";
import { strings } from "./strings.ts";
import { useAiStore } from "./store.ts";

/** The labeling run: progress with time left and Stop, then "continue", "try again" or the result. */
export function RunPanel({ onContinue, onFinished }: { onContinue(): void; onFinished?: () => void }) {
  const run = useAiStore((s) => s.run);
  const task = useTasks((s) => s.tasks.find((t) => t.id === TASK_ID) ?? null);
  const navigate = useNavigate();
  const t = strings.run;

  if (run.phase === "running") {
    return (
      <div className="flex flex-col gap-3" data-testid="run-running">
        {task ? (
          <BackgroundTask task={{ ...task, cancel: cancelLabeling }} />
        ) : (
          <div role="status">{run.detail}</div>
        )}
        <p className="text-sm text-fg-muted">{t.leaveOpen}</p>
      </div>
    );
  }
  if (run.phase === "cancelled") {
    return (
      <div className="flex flex-col gap-3" data-testid="run-cancelled">
        <div className="flex items-center gap-2 text-lg font-bold">
          <Pause className="size-5 text-borderline" aria-hidden /> {t.stoppedTitle}
        </div>
        <p className="text-sm text-fg-muted">{t.stopped}</p>
        <div>
          <Button onClick={onContinue}>{t.continue}</Button>
        </div>
      </div>
    );
  }
  if (run.phase === "error") {
    return (
      <div className="flex flex-col gap-3" data-testid="run-error">
        <AiError error={run.error} onRetry={onContinue} />
        <p className="text-sm text-fg-muted">{t.stopped}</p>
      </div>
    );
  }
  if (run.phase === "done") {
    return (
      <div className="flex flex-col gap-3" data-testid="run-done">
        <div className="flex items-center gap-2 text-lg font-bold">
          <CheckCircle2 className="size-5 text-keep" aria-hidden /> {t.doneTitle}
        </div>
        <p className="text-sm text-fg-muted">{t.doneBody(run.total)}</p>
        {run.failed > 0 && <p className="text-sm text-borderline">{t.doneFailed(run.failed)}</p>}
        <div className="flex gap-3">
          {run.failed > 0 && (
            <Button variant="secondary" onClick={onContinue}>
              {t.retry}
            </Button>
          )}
          <Button
            onClick={() => {
              onFinished?.();
              navigate("/topics");
            }}
          >
            {t.openTopics}
          </Button>
        </div>
      </div>
    );
  }
  return null;
}
