import { Sparkles } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Card, CardDescription, CardTitle } from "../../components/index.ts";
import { useApp, useServices } from "../../state/services.tsx";
import { ConsentPanel } from "./ConsentPanel.tsx";
import { FocusEditor } from "./FocusEditor.tsx";
import { OllamaSetup } from "./OllamaSetup.tsx";
import { RunPanel } from "./RunPanel.tsx";
import { ServiceSetup } from "./ServiceSetup.tsx";
import { choiceOf, hostLabel, isLocalChoice, type AiChoice } from "./config.ts";
import { saveAiPrefs, loadAiPrefs } from "./prefs.ts";
import { saveChoice, saveFocus, startLabeling } from "./run.ts";
import { strings } from "./strings.ts";
import { useAiStore } from "./store.ts";

type Step = "provider" | "service" | "focus" | "review" | "run";
const STEP_NUMBER: Record<Step, number> = { provider: 1, service: 1, focus: 2, review: 3, run: 4 };

export interface AiSetupCardProps {
  /** `full` is a page card; `dialog` has no border (it sits in a dialog). */
  variant?: "full" | "dialog";
  onClose?: () => void;
  /** Called when the user leaves after a finished run. */
  onFinished?: () => void;
}

/** The guided setup: choose the AI, say what the account is about, check what is sent, sort the posts. */
export function AiSetupCard({ variant = "full", onClose, onFinished }: AiSetupCardProps) {
  const services = useServices();
  const project = useApp((s) => s.project);
  const runPhase = useAiStore((s) => s.run.phase);
  const choice = choiceOf(project);
  const [step, setStep] = useState<Step>(runPhase !== "idle" ? "run" : choice === null ? "provider" : "review");
  const t = strings.card;

  const chosen = (c: AiChoice): void => {
    saveChoice(services, c);
    setStep("focus");
  };

  const skipAi = async (): Promise<void> => {
    const prefs = await loadAiPrefs(services.platform.files);
    await saveAiPrefs(services.platform.files, { ...prefs, skipped: true });
    onClose?.();
  };

  const start = (consentedHost: string): void => {
    setStep("run");
    void startLabeling(services, { consentedHost }).catch((error: unknown) => {
      const ui = useAiStore.store.getState();
      if (ui.run.phase !== "error") ui.setRun({ phase: "error", error });
    });
  };

  const body = (
    <div className="flex flex-col gap-5">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-fg-muted">
          <Sparkles className="size-4 text-accent" aria-hidden />
          {t.stepOf(STEP_NUMBER[step], t.steps.length)}: {t.steps[STEP_NUMBER[step] - 1]}
        </div>
        <CardTitle className="mt-1 text-2xl">{step === "focus" ? strings.focus.title : step === "service" ? strings.service.title : step === "run" ? strings.run.taskTitle : step === "review" ? strings.consent.title : strings.provider.title}</CardTitle>
        {step === "provider" && <CardDescription className="mt-1">{t.intro}</CardDescription>}
        {step === "focus" && <CardDescription className="mt-1">{strings.focus.help}</CardDescription>}
      </div>

      {step === "provider" && <OllamaSetup onChoose={chosen} onService={() => setStep("service")} onSkip={() => void skipAi()} />}
      {step === "service" && <ServiceSetup initial={choice} onSaved={chosen} onBack={() => setStep("provider")} saveLabel={t.next} />}
      {step === "focus" && (
        <FocusEditor
          bare
          value={project?.llm_focus ?? ""}
          onBack={() => setStep(choice !== null && !isLocalChoice(choice) ? "service" : "provider")}
          onSkip={() => {
            saveFocus(services, "");
            setStep("review");
          }}
          onSave={(focus) => {
            saveFocus(services, focus);
            setStep("review");
          }}
          saveLabel={t.next}
        />
      )}
      {step === "review" && choice !== null && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge>{isLocalChoice(choice) ? `${choice.preset} on this computer` : `${choice.preset} (${hostLabel(choice)})`}</Badge>
            {project?.llm_focus ? <Badge dir="auto">{project.llm_focus}</Badge> : null}
            <Button variant="link" size="sm" onClick={() => setStep("provider")}>
              {t.changeAi}
            </Button>
            <Button variant="link" size="sm" onClick={() => setStep("focus")}>
              {t.changeFocus}
            </Button>
          </div>
          <ConsentPanel onStart={start} />
        </div>
      )}
      {step === "run" && <RunPanel onContinue={() => setStep("review")} {...(onFinished ? { onFinished } : {})} />}
      {onClose && step !== "run" && (
        <div>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t.close}
          </Button>
        </div>
      )}
    </div>
  );
  return variant === "full" ? <Card className="mx-auto w-full max-w-2xl">{body}</Card> : body;
}
