import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { StatTile } from "../../components/StatTile.tsx";
import { Button } from "../../components/ui/button.tsx";
import { getSource } from "../../sources/registry.ts";
import { ARCHIVE_PATH, PROCESSING_PATH } from "./flow.ts";
import { OnboardingFrame } from "./OnboardingFrame.tsx";
import { useOnboardingStore } from "./store.ts";
import { strings } from "./strings.ts";

/** Step 5: "Is this you?" with the account found in the archive. */
export function ConfirmScreen() {
  const navigate = useNavigate();
  const summary = useOnboardingStore((s) => s.summary);

  useEffect(() => {
    if (summary === null) navigate(ARCHIVE_PATH, { replace: true });
  }, [summary, navigate]);
  if (summary === null) return null;

  const source = getSource(summary.sourceId);
  const Icon = source.icon;
  const years =
    summary.firstYear !== null && summary.lastYear !== null
      ? strings.confirmYearsLine(source.name, strings.confirmYears(summary.firstYear, summary.lastYear))
      : null;

  return (
    <OnboardingFrame testId="area-onboarding-confirm" title={strings.confirmTitle} backTo={ARCHIVE_PATH} step={2}>
      <section aria-label="Account found in the archive" className="rounded-card border border-line bg-surface p-5" data-testid="confirm-card">
        <div className="flex items-center gap-4">
          <span
            className="flex size-14 shrink-0 items-center justify-center rounded-full bg-surface-2"
            style={{ color: source.accent }}
            aria-hidden
          >
            <Icon className="size-7" />
          </span>
          <div className="min-w-0">
            {summary.displayName !== null && summary.displayName !== "" ? (
              <div dir="auto" className="truncate text-xl font-extrabold" data-testid="confirm-name">
                {summary.displayName}
              </div>
            ) : null}
            {summary.handle !== "" ? (
              <div dir="ltr" className="truncate text-lg text-fg-muted" data-testid="confirm-handle">
                @{summary.handle}
              </div>
            ) : (
              <div className="text-lg text-fg-muted" data-testid="confirm-handle">
                {strings.confirmNoHandle}
              </div>
            )}
            {years !== null ? (
              <div className="mt-0.5 text-sm text-fg-muted" data-testid="confirm-years">
                {years}
              </div>
            ) : null}
          </div>
        </div>
        <div className="mt-5 grid grid-cols-3 gap-3">
          <StatTile title={strings.confirmPosts} value={summary.originalCount.toLocaleString("en")} />
          <StatTile title={strings.confirmReplies} value={summary.replyCount.toLocaleString("en")} />
          <StatTile title={strings.confirmReposts} value={summary.repostCount.toLocaleString("en")} />
        </div>
        <p className="mt-4 text-sm text-fg-muted">{strings.confirmNote}</p>
      </section>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={() => navigate(PROCESSING_PATH)} autoFocus>
          {strings.confirmYes}
        </Button>
        <Button size="lg" variant="secondary" onClick={() => navigate(ARCHIVE_PATH)}>
          {strings.confirmNo}
        </Button>
      </div>
    </OnboardingFrame>
  );
}
