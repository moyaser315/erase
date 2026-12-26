import { CoreError, type LlmCheck } from "@erase/core";
import { useEffect, useState } from "react";
import { Badge, Button, Dialog, DialogContent, toast } from "../../components/index.ts";
import { AiError } from "../../features/ai/AiError.tsx";
import { AiSetupCard } from "../../features/ai/AiSetupCard.tsx";
import { OllamaSetup } from "../../features/ai/OllamaSetup.tsx";
import { ServiceSetup } from "../../features/ai/ServiceSetup.tsx";
import { choiceOf, effectiveModel, hostLabel, isLocalChoice, type AiChoice } from "../../features/ai/config.ts";
import { testConnection } from "../../features/ai/detect.ts";
import { keyHint, removeKey } from "../../features/ai/keys.ts";
import { saveChoice } from "../../features/ai/run.ts";
import { useAiStatus } from "../../features/ai/status.ts";
import { useApp, useServices } from "../../state/services.tsx";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

type View = null | "setup" | "change-ollama" | "change-service";

/** The AI provider: what is used, test it, change it, remove its key, sort the posts. */
export function AiSection({ startOpen }: { startOpen?: boolean }) {
  const services = useServices();
  const project = useApp((s) => s.project);
  const status = useAiStatus();
  const t = strings.ai;
  const choice = choiceOf(project);
  const [view, setView] = useState<View>(startOpen ? "setup" : null);
  const [hint, setHint] = useState<string | null>(null);
  const [check, setCheck] = useState<LlmCheck | null>(null);
  const [testing, setTesting] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const local = choice !== null && isLocalChoice(choice);

  useEffect(() => {
    let live = true;
    setCheck(null);
    if (choice === null || local) setHint(null);
    else void keyHint(services.platform, choice).then((h) => live && setHint(h));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [services.platform, choice?.preset, choice?.baseUrl, local]);

  const name =
    choice === null
      ? null
      : local
        ? t.localName(choice.preset, effectiveModel(choice))
        : t.cloudName(choice.preset, hostLabel(choice), effectiveModel(choice));

  const test = async (): Promise<void> => {
    if (choice === null) return;
    setTesting(true);
    setCheck(null);
    try {
      setCheck(await testConnection(services.platform, choice));
    } finally {
      setTesting(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (choice === null) return;
    await removeKey(services.platform, choice);
    setHint(null);
    setConfirmRemove(false);
    toast(t.keyRemoved);
  };

  const chosen = (c: AiChoice): void => {
    saveChoice(services, c);
    setView(null);
    toast(t.done);
  };

  return (
    <Section id="ai" title={strings.sections.ai}>
      {choice === null ? (
        <p className="text-sm text-fg-muted">{t.none}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold" data-testid="ai-using">
              {t.using(name ?? "")}
            </span>
            <Badge className={local ? "bg-keep/8 text-keep" : "bg-borderline/15 text-borderline"}>{local ? t.badgePrivate : t.badgeOnline}</Badge>
          </div>
          <p className="text-sm text-fg-muted">{local ? t.privateNote : t.cloudNote}</p>
          {!local && <p className="text-sm text-fg-muted">{hint !== null ? t.keyLine(hint) : t.noKey}</p>}
          {status.total > 0 && <p className="text-sm text-fg-muted">{t.sorted(status.labeled, status.total)}</p>}
        </div>
      )}

      {check?.status === "ok" && (
        <p role="status" className="text-sm font-semibold text-keep">
          {t.testOk}
        </p>
      )}
      {check?.status === "unavailable" && <AiError error={new CoreError(check.error ?? "llm_unavailable", "")} onRetry={() => void test()} inSettings />}

      <div className="flex flex-wrap gap-3">
        {project !== null && (
          <Button onClick={() => setView("setup")}>{choice === null ? t.setUp : status.phase === "partial" ? t.continueSort : t.sortNow}</Button>
        )}
        {choice !== null && (
          <Button variant="secondary" disabled={testing} onClick={() => void test()}>
            {testing ? t.testing : t.test}
          </Button>
        )}
        <Button variant="secondary" onClick={() => setView(choice !== null && !local ? "change-service" : "change-ollama")}>
          {t.change}
        </Button>
        {choice !== null && !local && hint !== null && (
          <Button variant="ghost" onClick={() => setConfirmRemove(true)}>
            {t.removeKey}
          </Button>
        )}
      </div>

      <Dialog open={view === "setup"} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent title={t.dialogTitle} className="w-[min(94vw,42rem)]">
          <AiSetupCard variant="dialog" onClose={() => setView(null)} />
        </DialogContent>
      </Dialog>

      <Dialog open={view === "change-ollama" || view === "change-service"} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent title={t.changeTitle} className="w-[min(94vw,40rem)]">
          {view === "change-ollama" ? (
            <OllamaSetup onChoose={chosen} onService={() => setView("change-service")} onSkip={() => setView(null)} />
          ) : (
            <ServiceSetup initial={choice} inSettings onSaved={chosen} onBack={() => setView("change-ollama")} />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent title={t.removeKey} description={t.removeKeyConfirm}>
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setConfirmRemove(false)}>
              {strings.data.cancel}
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              {t.removeKey}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
