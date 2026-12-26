import { Bell, CheckCircle2, Clock, ExternalLink, Image } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/ui/button.tsx";
import { usePlatform } from "../../platform/context.tsx";
import { getSource } from "../../sources/registry.ts";
import { ARCHIVE_PATH, WELCOME_PATH } from "./flow.ts";
import { OnboardingFrame } from "./OnboardingFrame.tsx";
import { scheduleReminder } from "./reminder.ts";
import { useOnboardingStore } from "./store.ts";
import { genericGuide, guides, strings, type GuideStep } from "./strings.ts";

/** Step 3: how to get the archive, with an honest wait time and a "remind me tomorrow" button. */
export function GuideScreen() {
  const platform = usePlatform();
  const navigate = useNavigate();
  const sourceId = useOnboardingStore((s) => s.sourceId);
  const source = getSource(sourceId);
  const guide = guides[source.id] ?? genericGuide;
  const [reminder, setReminder] = useState<"idle" | "set" | "failed">("idle");

  async function remind(): Promise<void> {
    try {
      await scheduleReminder(platform);
      setReminder("set");
    } catch {
      setReminder("failed");
    }
  }

  function openHelp(): void {
    if (guide.helpUrl !== null) void platform.openExternal(guide.helpUrl).catch(() => undefined);
  }

  return (
    <OnboardingFrame
      testId="area-onboarding-guide"
      title={strings.guideTitle(source.name)}
      intro={strings.guideIntro}
      backTo={WELCOME_PATH}
      wide
    >
      <div role="note" className="flex gap-3 rounded-card border border-borderline/50 bg-borderline/10 p-4" data-testid="guide-wait">
        <Clock className="mt-0.5 size-5 shrink-0 text-borderline" aria-hidden />
        <p className="font-semibold">{guide.wait}</p>
      </div>

      <ol className="flex flex-col gap-4">
        {guide.steps.map((step, i) => (
          <GuideStepRow key={step.title} step={step} index={i + 1} total={guide.steps.length} />
        ))}
      </ol>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" onClick={() => navigate(ARCHIVE_PATH)}>
            {strings.haveArchive}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => void remind()} disabled={reminder === "set"}>
            {reminder === "set" ? <CheckCircle2 aria-hidden /> : <Bell aria-hidden />} {strings.remindMe}
          </Button>
          {guide.helpUrl !== null ? (
            <Button variant="link" onClick={openHelp}>
              {strings.openHelpPage(source.name)} <ExternalLink aria-hidden />
            </Button>
          ) : null}
        </div>
        <div aria-live="polite" className="text-sm">
          {reminder === "set" ? (
            <>
              <p className="font-semibold text-keep">{strings.reminderSet}</p>
              <p className="text-fg-muted">{strings.reminderSetHint}</p>
            </>
          ) : null}
          {reminder === "failed" ? <p className="text-danger">{strings.reminderFailed}</p> : null}
        </div>
      </div>
    </OnboardingFrame>
  );
}

function GuideStepRow({ step, index, total }: { step: GuideStep; index: number; total: number }) {
  return (
    <li className="grid gap-4 rounded-card border border-line bg-surface p-4 sm:grid-cols-[1fr_16rem]" data-testid="guide-step">
      <div className="flex gap-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-white" aria-hidden>
          {index}
        </span>
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{strings.guideStep(index, total)}</div>
          <h2 className="text-base font-bold">{step.title}</h2>
          <p className="mt-1 text-sm text-fg-muted">{step.body}</p>
        </div>
      </div>
      <ScreenshotFrame caption={step.frame} />
    </li>
  );
}

/** A stand-in for a screenshot of the platform's page, until real screenshots are added. */
function ScreenshotFrame({ caption }: { caption: string }) {
  return (
    <div
      role="img"
      aria-label={`Screenshot placeholder: ${caption}`}
      className="flex aspect-video min-h-24 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line bg-surface-2 p-3 text-center text-xs text-fg-muted"
    >
      <Image className="size-5 opacity-60" aria-hidden />
      <span>{caption}</span>
    </div>
  );
}
