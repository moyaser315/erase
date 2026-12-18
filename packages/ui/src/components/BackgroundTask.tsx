import { X } from "lucide-react";
import { formatDuration, type BackgroundTaskInfo } from "../state/tasks.ts";
import { Progress } from "./ui/progress.tsx";
import { Button } from "./ui/button.tsx";

/** A running job: title, one line of detail, a bar, "about 2 min left" and Cancel. */
export function BackgroundTask({ task }: { task: BackgroundTaskInfo }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-line bg-bg px-4 py-3 shadow-xs" role="status" aria-live="polite">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <div className="truncate text-sm font-semibold">{task.title}</div>
          {task.etaSeconds !== null && <div className="shrink-0 text-xs text-fg-muted">{formatDuration(task.etaSeconds)} left</div>}
        </div>
        {task.detail ? <div className="truncate text-xs text-fg-muted">{task.detail}</div> : null}
        <Progress value={task.progress} label={task.title} className="mt-2" />
      </div>
      {task.cancel ? (
        <Button variant="ghost" size="sm" onClick={task.cancel} aria-label={`Cancel: ${task.title}`}>
          <X /> Cancel
        </Button>
      ) : null}
    </div>
  );
}
