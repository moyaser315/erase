import { Loader2, Pause, Play, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Progress, Switch } from "../../components/index.ts";
import { strings } from "./strings.ts";
import type { RunControls, RunView } from "./types.ts";

/** Re-renders every second while `active`, so waits count down. */
function useNow(now: () => number, active: boolean): number {
  const [value, setValue] = useState(now());
  useEffect(() => {
    if (!active) return;
    setValue(now());
    const id = setInterval(() => setValue(now()), 1000);
    return () => clearInterval(id);
  }, [active, now]);
  return value;
}

/** What the run is doing right now, in words. Waiting for a limit is a normal state, not an error. */
export function statusLine(view: RunView, nowMs: number): string {
  const wait = view.waitingUntil === null ? 0 : Math.max(0, view.waitingUntil - nowMs / 1000);
  switch (view.phase) {
    case "starting":
      return strings.run.starting;
    case "paused":
      return strings.run.paused;
    case "waiting-limit":
      return strings.run.waitingLimit(wait);
    case "waiting-pace":
      return strings.run.waitingPace(wait);
    case "waiting-user":
      return strings.run.waitingUserLogin;
    default:
      return strings.run.running;
  }
}

export function RunPanel({
  view,
  controls,
  awake,
  onAwake,
  now,
}: {
  view: RunView;
  controls: RunControls | null;
  awake: boolean;
  onAwake(on: boolean): void;
  now: () => number;
}) {
  const nowMs = useNow(now, view.waitingUntil !== null);
  const finishedCount = view.done + view.gone + view.failed;
  const paused = view.phase === "paused";
  const needsUser = view.phase === "waiting-user";
  return (
    <div className="flex flex-col gap-4" data-testid="run-panel">
      <div>
        <h4 className="text-lg font-bold">{strings.run.heading}</h4>
        <p className="flex items-center gap-2 text-sm text-fg-muted" role="status" data-testid="run-status">
          {!paused && !needsUser ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {statusLine(view, nowMs)}
        </p>
      </div>
      <Progress value={view.total === 0 ? null : finishedCount / view.total} label={strings.run.progress(view.done + view.gone, view.total)} />
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm" data-testid="run-numbers">
        <div>
          <dt className="sr-only">Done</dt>
          <dd className="font-semibold">{strings.run.progress(view.done + view.gone, view.total)}</dd>
        </div>
        <div>
          <dt className="sr-only">Left</dt>
          <dd>{strings.run.left(view.remaining)}</dd>
        </div>
        {view.etaS !== null && view.etaS > 0 ? (
          <div>
            <dt className="sr-only">Time</dt>
            <dd>{strings.run.eta(view.etaS)}</dd>
          </div>
        ) : null}
        {view.spentUsd !== null ? (
          <div>
            <dt className="sr-only">Cost</dt>
            <dd>{strings.run.credits(view.spentUsd)}</dd>
          </div>
        ) : null}
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        {needsUser ? (
          <Button onClick={() => controls?.resume()} data-testid="run-continue">
            <Play /> {strings.run.continue}
          </Button>
        ) : paused ? (
          <Button onClick={() => controls?.resume()} data-testid="run-resume">
            <Play /> {strings.run.resume}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => controls?.pause()} disabled={controls === null} data-testid="run-pause">
            <Pause /> {strings.run.pause}
          </Button>
        )}
        <Button variant="secondary" onClick={() => controls?.stop()} disabled={controls === null} data-testid="run-stop">
          <Square /> {strings.run.stop}
        </Button>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <Switch checked={awake} onCheckedChange={onAwake} aria-label={strings.run.keepAwake} data-testid="keep-awake" />
          {strings.run.keepAwake}
        </label>
      </div>
      <p className="text-xs text-fg-muted">{strings.run.stopHint}</p>
    </div>
  );
}
