import { X } from "lucide-react";
import { formatDuration, type BackgroundTaskInfo } from "../state/tasks.ts";
import { Progress } from "./ui/progress.tsx";

/** A running job in one slim line: title, detail, a thin bar, "2 min left" and Cancel. */
export function BackgroundTask({ task }: { task: BackgroundTaskInfo }) {
  return (
    <div className="flex items-center gap-3 px-4 py-1.5 text-xs" role="status" aria-live="polite">
      <span className="shrink-0 font-semibold">{task.title}</span>
      {task.detail ? <span className="min-w-0 truncate text-fg-muted">{task.detail}</span> : null}
      <Progress value={task.progress} label={task.title} className="h-1 min-w-24 flex-1" />
      {task.etaSeconds !== null && <span className="shrink-0 text-fg-muted">{formatDuration(task.etaSeconds)} left</span>}
      {task.cancel ? (
        <button
          type="button"
          onClick={task.cancel}
          aria-label={`Cancel: ${task.title}`}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-fg-muted hover:bg-surface-2 hover:text-fg"
        >
          <X className="size-3.5" aria-hidden /> Cancel
        </button>
      ) : null}
    </div>
  );
}
