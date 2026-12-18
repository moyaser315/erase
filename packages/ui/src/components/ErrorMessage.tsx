import { AlertTriangle } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { describeError, type ErrorActionKind } from "./errors.ts";
import { Button } from "./ui/button.tsx";

export interface ErrorMessageProps {
  error: unknown;
  /** Called for the action button. `open-settings` navigates to /settings when this is left out. */
  onAction?: (kind: ErrorActionKind) => void;
  className?: string;
}

/** What happened and what to do, in plain English, with a button when there is a fix. */
export function ErrorMessage({ error, onAction, className }: ErrorMessageProps) {
  const copy = describeError(error);
  const navigate = useNavigate();
  const act = (kind: ErrorActionKind): void => {
    if (onAction) onAction(kind);
    else if (kind === "open-settings") navigate("/settings");
  };
  return (
    <div role="alert" className={`flex gap-3 rounded-card border border-danger/35 bg-danger/[0.06] p-4 ${className ?? ""}`}>
      <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
      <div className="min-w-0">
        <div className="font-semibold">{copy.title}</div>
        <p className="mt-0.5 text-sm text-fg-muted">{copy.message}</p>
        {copy.action && (onAction || copy.action.kind === "open-settings") ? (
          <Button className="mt-3" size="sm" variant="secondary" onClick={() => act(copy.action!.kind)}>
            {copy.action.label}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
