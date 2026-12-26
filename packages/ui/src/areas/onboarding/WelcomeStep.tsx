import { Bell, FolderOpen, Gift, HardDrive, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ErrorMessage } from "../../components/ErrorMessage.tsx";
import { Button } from "../../components/ui/button.tsx";
import { loadDemoArchive } from "../../demo/demo-archive.ts";
import { usePlatform } from "../../platform/context.tsx";
import { useApp, useServices } from "../../state/services.tsx";
import { checkArchive } from "./check-archive.ts";
import { PLATFORM_PATH, PROCESSING_PATH, enabledSources, useStartFlow } from "./flow.ts";
import { fireReminderIfDue } from "./reminder.ts";
import { strings } from "./strings.ts";
import { useOnboardingStore } from "./store.ts";

const PROMISE_ICONS = [HardDrive, Gift, SlidersHorizontal] as const;

/** Step 1: what erase is in three lines, and the two ways in. */
export function WelcomeStep() {
  const platform = usePlatform();
  const services = useServices();
  const navigate = useNavigate();
  const startFlow = useStartFlow();
  const account = useApp((s) => s.account);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [reminderDue, setReminderDue] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fireReminderIfDue(platform).then((fired) => {
      if (fired && !cancelled) setReminderDue(true);
    });
    return () => {
      cancelled = true;
    };
  }, [platform]);

  async function tryDemo(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const only = enabledSources()[0];
      const sourceId = only?.id ?? "x";
      const pick = await loadDemoArchive();
      const summary = await checkArchive(services, pick, sourceId);
      useOnboardingStore.store.getState().setSource(sourceId);
      useOnboardingStore.store.getState().setArchive(pick, summary, true);
      navigate(PROCESSING_PATH);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto" data-testid="area-onboarding">
      <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-7 px-8 py-10">
        <div className="flex flex-col gap-3">
          <div className="text-sm font-extrabold uppercase tracking-[0.2em] text-accent">erase</div>
          <h1 className="text-4xl font-black tracking-tight">{strings.title}</h1>
          <p className="text-lg text-fg-muted">{strings.tagline}</p>
        </div>

        {reminderDue ? (
          <div role="status" className="flex gap-3 rounded-card border border-accent/40 bg-accent/5 p-4" data-testid="reminder-due">
            <Bell className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
            <div>
              <div className="font-bold">{strings.reminderDue}</div>
              <p className="text-sm text-fg-muted">{strings.reminderDueHint}</p>
            </div>
          </div>
        ) : null}

        <ul className="flex flex-col gap-3" aria-label="What erase does">
          {strings.promises.map((line, i) => {
            const Icon = PROMISE_ICONS[i] ?? HardDrive;
            return (
              <li key={line} className="flex items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-accent">
                  <Icon className="size-4.5" aria-hidden />
                </span>
                <span className="text-base">{line}</span>
              </li>
            );
          })}
        </ul>

        {error !== null ? <ErrorMessage error={error} onAction={() => setError(null)} /> : null}

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" disabled={busy} onClick={() => startFlow("archive")} autoFocus>
              <FolderOpen aria-hidden /> {strings.openArchive}
            </Button>
            <Button size="lg" variant="secondary" disabled={busy} onClick={() => void tryDemo()}>
              {busy ? strings.openingDemo : strings.tryDemo}
            </Button>
          </div>
          <p className="text-sm text-fg-muted">{strings.demoHint}</p>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <Button variant="link" size="sm" disabled={busy} onClick={() => startFlow("guide")}>
            {strings.noArchiveYet}
          </Button>
          <Button variant="link" size="sm" className="text-fg-muted" disabled={busy} onClick={() => navigate(PLATFORM_PATH)}>
            {strings.choosePlatform}
          </Button>
          {account !== null ? (
            <Link to="/story" className="text-accent underline-offset-4 hover:underline">
              {strings.backToStory(account.handle)}
            </Link>
          ) : null}
        </div>
      </main>
    </div>
  );
}
