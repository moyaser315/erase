import { ExternalLink } from "lucide-react";
import { Button, ErrorMessage } from "../../components/index.ts";
import { ERROR_COPY, type ErrorActionKind } from "../../components/index.ts";
import { strings } from "./strings.ts";
import type { RunView } from "./types.ts";

/** What stopped a run, in plain words: a known error code, or a browser stop reason. `null` for a clean finish or a user stop. */
function Reason({ code, onAction }: { code: string; onAction(kind: ErrorActionKind): void }) {
  if (Object.hasOwn(ERROR_COPY, code)) return <ErrorMessage error={{ code }} onAction={onAction} />;
  const text = strings.stops[code];
  return (
    <p role="alert" className="rounded-card border border-danger/40 bg-danger/5 p-4 text-sm" data-testid="stop-reason">
      {text ?? strings.stops["browser_failed"]}
    </p>
  );
}

export function Report({
  view,
  api,
  onAction,
  onContinue,
  onRetryFailed,
  onDisconnect,
  onRevoke,
  onClose,
}: {
  view: RunView;
  /** The method has a connection the user can remove. */
  api: boolean;
  onAction(kind: ErrorActionKind): void;
  onContinue(): void;
  onRetryFailed(): void;
  onDisconnect(): void;
  onRevoke(): void;
  onClose(): void;
}) {
  const finished = view.phase === "finished";
  // After a browser challenge the app must never invite the user to carry on.
  const challenge = view.stopCode === "challenge";
  const stopCode = view.phase === "halted" ? view.stopCode : view.phase === "stopped" ? "user" : null;
  return (
    <div className="flex flex-col gap-4" data-testid="run-report">
      <h4 className="text-lg font-bold">{finished ? strings.report.heading : strings.report.headingStopped}</h4>
      {stopCode !== null ? (
        <Reason code={stopCode} onAction={onAction} />
      ) : null}
      <ul className="flex flex-col gap-1 text-sm">
        <li className="font-semibold" data-testid="report-done">{strings.report.done(view.done)}</li>
        {view.gone > 0 ? <li>{strings.report.gone(view.gone)}</li> : null}
        {view.failed > 0 ? <li className="text-danger">{strings.report.failed(view.failed)}</li> : null}
        {view.remaining > 0 ? <li>{strings.report.left(view.remaining)}</li> : null}
        {view.spentUsd !== null ? <li>{strings.report.spent(view.spentUsd)}</li> : null}
      </ul>
      <p className="text-sm text-fg-muted">{strings.report.backup}</p>
      <div className="flex flex-wrap gap-2">
        {view.remaining > 0 && !challenge ? (
          <Button onClick={onContinue} data-testid="report-continue">
            {strings.report.again}
          </Button>
        ) : null}
        {view.failed > 0 && !challenge ? (
          <Button variant="secondary" onClick={onRetryFailed}>
            {strings.report.retry}
          </Button>
        ) : null}
        <Button variant="secondary" onClick={onClose}>
          {strings.report.close}
        </Button>
      </div>
      {api && finished ? (
        <div className="rounded-card border border-line bg-surface-2 p-4">
          <p className="text-sm text-fg-muted">{strings.report.revokeHint}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={onRevoke} data-testid="report-revoke">
              <ExternalLink /> {strings.report.revoke}
            </Button>
            <Button variant="ghost" size="sm" onClick={onDisconnect}>
              {strings.report.disconnect}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
