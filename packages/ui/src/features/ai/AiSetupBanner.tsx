import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Dialog, DialogContent, Progress } from "../../components/index.ts";
import { useServices } from "../../state/services.tsx";
import { AiSetupCard } from "./AiSetupCard.tsx";
import { loadAiPrefs } from "./prefs.ts";
import { useAiStatus } from "./status.ts";
import { strings } from "./strings.ts";
import { useAiStore } from "./store.ts";

/**
 * A one-line banner for the story screen: tells where the AI topics stand and opens the setup in a dialog.
 * Hides itself when every post is sorted.
 */
export function AiSetupBanner({ onFinished }: { onFinished?: () => void }) {
  const status = useAiStatus();
  const run = useAiStore((s) => s.run);
  const { platform } = useServices();
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const t = strings.banner;

  useEffect(() => {
    let live = true;
    void loadAiPrefs(platform.files).then((p) => live && setSkipped(p.skipped === true));
    return () => {
      live = false;
    };
  }, [platform, open]);

  if (status.phase === "done" && !open) return null;

  let text: string;
  let button: string;
  switch (status.phase) {
    case "none":
      text = skipped ? strings.skipped : t.none;
      button = t.noneButton;
      break;
    case "configured":
      text = t.configured;
      button = t.configuredButton;
      break;
    case "running":
      text = t.running(run.done, run.total);
      button = t.runningButton;
      break;
    default:
      text = t.partial(status.labeled, status.total);
      button = t.partialButton;
  }

  return (
    <>
      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-accent/40 bg-accent/5 px-4 py-3"
        role="region"
        aria-label={t.dialogTitle}
        data-testid="ai-banner"
      >
        <Sparkles className="size-5 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{text}</div>
          {status.phase === "running" && run.total > 0 && <Progress value={run.done / run.total} label={t.dialogTitle} className="mt-2 max-w-sm" />}
        </div>
        <Button size="sm" variant={skipped && status.phase === "none" ? "secondary" : "primary"} onClick={() => setOpen(true)}>
          {button}
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t.dialogTitle} className="w-[min(94vw,42rem)]">
          <AiSetupCard variant="dialog" onClose={() => setOpen(false)} {...(onFinished ? { onFinished } : {})} />
        </DialogContent>
      </Dialog>
    </>
  );
}
