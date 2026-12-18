import { CoreError } from "@erase/core";
import { useNavigate } from "react-router-dom";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import type { ErrorActionKind } from "../../components/errors.ts";
import { ConsentRequired } from "./run.ts";
import { toast } from "../../components/ui/toaster.tsx";
import { strings } from "./strings.ts";

/** An AI problem in plain words with one fix button ("Open settings", "Try again"). */
export function AiError({ error, onRetry, inSettings }: { error: unknown; onRetry?: () => void; inSettings?: boolean }) {
  const navigate = useNavigate();
  const shown = error instanceof ConsentRequired ? new CoreError("llm_not_configured", "consent needed") : error;
  const act = (kind: ErrorActionKind): void => {
    if (kind === "retry") onRetry?.();
    else if (kind === "start-ollama") {
      toast(strings.errors.startOllama);
      onRetry?.();
    } else if (kind === "open-settings") {
      if (inSettings) toast(strings.errors.checkKey);
      else navigate("/settings");
    }
  };
  return <ErrorMessage error={shown} onAction={act} />;
}
