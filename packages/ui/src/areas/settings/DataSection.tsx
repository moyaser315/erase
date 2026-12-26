import { ShieldCheck } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Badge, Button, Dialog, DialogContent, Input, toast } from "../../components/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { modelStatus, removeModel, type ModelStatus } from "../../model/index.ts";
import { useApp, useAppActions } from "../../state/services.tsx";
import { Section } from "./Section.tsx";
import { strings } from "./strings.ts";

/** Where files are, what "on this computer only" means, remove the account's data, remove the model. */
export function DataSection() {
  const platform = usePlatform();
  const actions = useAppActions();
  const account = useApp((s) => s.account);
  const t = strings.data;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [model, setModel] = useState<ModelStatus | null>(null);
  const fieldId = useId();

  useEffect(() => {
    let live = true;
    void modelStatus(platform).then((s) => live && setModel(s));
    return () => {
      live = false;
    };
  }, [platform]);

  const confirmed = typed.trim().toLowerCase() === t.confirmPhrase;

  const removeData = async (): Promise<void> => {
    if (account === null || !confirmed) return;
    await actions.removeAccount(account.key);
    setOpen(false);
    setTyped("");
    toast(t.removed);
  };

  return (
    <Section id="data" title={strings.sections.data}>
      <div className="flex items-start gap-3">
        <Badge className="bg-keep/8 text-keep">
          <ShieldCheck className="mr-1 size-3" aria-hidden />
          {t.badge}
        </Badge>
      </div>
      <p className="text-sm text-fg-muted">{t.explain}</p>
      <p className="text-sm">{t.where(t.wherePaths[platform.appInfo.os])}</p>
      <p className="text-sm text-fg-muted">{t.keys}</p>

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <div className="font-semibold">{t.modelTitle}</div>
        <p className="text-sm text-fg-muted" data-testid="model-status">
          {model === "ready" ? t.modelReady : t.modelMissing}
        </p>
        <p className="text-xs text-fg-muted">{t.modelRemoveHelp}</p>
        <p className="text-xs text-fg-muted">{t.ollamaNote}</p>
        <div>
          <Button
            variant="secondary"
            disabled={model !== "ready"}
            onClick={() =>
              void removeModel(platform).then(async () => {
                setModel(await modelStatus(platform));
                toast(t.modelRemoved);
              })
            }
          >
            {t.modelRemove}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <div className="font-semibold">{t.removeAccountTitle}</div>
        {account === null ? (
          <p className="text-sm text-fg-muted">{t.noAccount}</p>
        ) : (
          <>
            <p className="text-sm text-fg-muted">{t.removeAccountBody(account.handle)}</p>
            <div>
              <Button variant="danger" onClick={() => setOpen(true)}>
                {t.removeAccountButton}
              </Button>
            </div>
          </>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t.removeAccountTitle} description={account ? t.removeAccountBody(account.handle) : ""}>
          <label htmlFor={fieldId} className="text-sm font-semibold">
            {t.confirmLabel(t.confirmPhrase)}
          </label>
          <Input id={fieldId} className="mt-2" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
          <div className="mt-4 flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t.cancel}
            </Button>
            <Button variant="danger" disabled={!confirmed} onClick={() => void removeData()}>
              {t.confirmButton}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
