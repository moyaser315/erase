import { useState } from "react";
import { NavLink } from "react-router-dom";
import { StatTile } from "../../components/index.ts";
import { DELETE, KEEP } from "../../theme/index.ts";
import type { CleanupPlan } from "./plan.ts";
import { strings } from "./strings.ts";

const TOPICS_SHOWN = 8;
const KINDS = ["post", "reply", "repost"] as const;
const n = (value: number): string => value.toLocaleString("en");

export function SummarySection({ plan }: { plan: CleanupPlan }) {
  const [all, setAll] = useState(false);
  const s = strings.summary;
  const nothing = plan.deleteIds.length === 0;
  const topics = all ? plan.topics : plan.topics.slice(0, TOPICS_SHOWN);
  return (
    <section aria-labelledby="cleanup-summary" data-testid="cleanup-summary" className="flex flex-col gap-4">
      <h2 id="cleanup-summary" className="text-xl font-bold">
        {s.heading}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <StatTile title={s.remove} value={s.posts(plan.deleteIds.length)} detail={s.shareOfTotal(plan.deleteIds.length, plan.total)} color={DELETE} />
        <StatTile title={s.keep} value={s.posts(plan.keepIds.length)} detail={s.shareOfTotal(plan.keepIds.length, plan.total)} color={KEEP} />
      </div>

      {nothing ? (
        <div className="rounded-card border border-line bg-surface p-4" data-testid="cleanup-nothing">
          <div className="font-semibold">{s.nothingTitle}</div>
          <p className="text-sm text-fg-muted">{s.nothingBody}</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <div className="rounded-card border border-line bg-surface p-4">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-fg-muted">{s.byKind}</h3>
            <table className="w-full text-sm" data-testid="cleanup-kinds">
              <thead>
                <tr className="text-fg-muted">
                  <th className="pb-1 text-start font-normal" />
                  <th className="pb-1 text-end font-normal">{s.removeColumn}</th>
                  <th className="pb-1 text-end font-normal">{s.keepColumn}</th>
                </tr>
              </thead>
              <tbody>
                {KINDS.map((kind) => (
                  <tr key={kind} data-testid={`kind-${kind}`}>
                    <th className="py-1 text-start font-medium">{s.kinds[kind]}</th>
                    <td className="py-1 text-end font-semibold tabular-nums text-danger" data-testid={`kind-${kind}-remove`}>
                      {n(plan.removedByKind[kind])}
                    </td>
                    <td className="py-1 text-end tabular-nums" data-testid={`kind-${kind}-keep`}>
                      {n(plan.keptByKind[kind])}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-card border border-line bg-surface p-4">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-fg-muted">{s.byTopic}</h3>
            <ul className="flex flex-col gap-2" data-testid="cleanup-topics">
              {topics.map((t) => (
                <li key={t.id} data-testid="topic-row" className="text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2 font-medium">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: t.color }} aria-hidden />
                      <span dir="auto" className="truncate">
                        {t.name}
                      </span>
                    </span>
                    <span className="shrink-0 text-fg-muted tabular-nums">{t.removed === 0 ? s.topicStays(t.total) : s.topicRemoved(t.removed, t.total)}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-keep/30" aria-hidden>
                    <div className="h-full bg-danger" style={{ width: `${(t.removed / Math.max(t.total, 1)) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            {plan.topics.length > TOPICS_SHOWN ? (
              <button type="button" className="mt-3 cursor-pointer text-sm font-semibold text-accent hover:underline" onClick={() => setAll(!all)}>
                {all ? s.showFewerTopics : s.showAllTopics(plan.topics.length)}
              </button>
            ) : null}
          </div>
        </div>
      )}

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-fg-muted">
        <span>{s.adjustHint}</span>
        <NavLink to="/topics" className="font-semibold text-accent hover:underline">
          {s.changeTopics}
        </NavLink>
        <NavLink to="/review" className="font-semibold text-accent hover:underline">
          {s.reviewPosts}
        </NavLink>
      </p>
    </section>
  );
}
