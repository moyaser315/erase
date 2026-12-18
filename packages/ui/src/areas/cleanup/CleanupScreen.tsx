import { Loader2, Sparkles } from "lucide-react";
import { useMemo } from "react";
import { NavLink } from "react-router-dom";
import { Button, EmptyState } from "../../components/index.ts";
import { useApp } from "../../state/index.ts";
import { DeleteSlot } from "./DeleteSlot.tsx";
import { ExportSection } from "./ExportSection.tsx";
import { buildPlan } from "./plan.ts";
import { PreviewSection } from "./PreviewSection.tsx";
import { strings } from "./strings.ts";
import { SummarySection } from "./SummarySection.tsx";

export function CleanupScreen() {
  const account = useApp((s) => s.account);
  const summary = useApp((s) => s.summary);
  const project = useApp((s) => s.project);
  const analysis = useApp((s) => s.analysis);

  const plan = useMemo(() => (analysis && project ? buildPlan(analysis, project) : null), [analysis, project]);

  if (account === null || project === null) {
    return (
      <div data-testid="area-cleanup">
        <EmptyState
          title={strings.noArchiveTitle}
          description={strings.noArchiveBody}
          action={
            <Button asChild>
              <NavLink to="/welcome">{strings.noArchiveAction}</NavLink>
            </Button>
          }
        />
      </div>
    );
  }
  if (plan === null || analysis === null) {
    return (
      <div data-testid="area-cleanup">
        <EmptyState
          icon={<Loader2 className="animate-spin" />}
          title={strings.loadingTitle}
          description={strings.loadingBody}
          action={
            <Button asChild variant="secondary">
              <NavLink to="/story">{strings.loadingAction}</NavLink>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-10 p-6 pb-16 md:p-8" data-testid="area-cleanup">
      <header>
        <h1 className="flex items-center gap-2 text-3xl font-extrabold">
          <Sparkles className="size-7 text-accent" aria-hidden />
          {strings.title}
        </h1>
        <p className="mt-2 max-w-2xl text-fg-muted">{strings.intro}</p>
      </header>
      <SummarySection plan={plan} />
      <PreviewSection posts={analysis.archive.posts} plan={plan} account={account} displayName={summary?.displayName ?? null} />
      <ExportSection archive={analysis.archive} plan={plan} account={account} />
      <DeleteSlot
        account={account}
        selection={{ ids: plan.deleteIds, counts: plan.removedByKind, keptCount: plan.keepIds.length, totalCount: plan.total }}
      />
    </div>
  );
}
