import { useMemo, useState } from "react";
import type { Post } from "@erase/core";
import { PostCard, Switch } from "../../components/index.ts";
import { categoryColor } from "../../theme/index.ts";
import type { AccountRef } from "../../state/index.ts";
import { previewPosts, type CleanupPlan } from "./plan.ts";
import { strings } from "./strings.ts";

export function PreviewSection({
  posts,
  plan,
  account,
  displayName,
}: {
  posts: readonly Post[];
  plan: CleanupPlan;
  account: AccountRef;
  displayName: string | null;
}) {
  const [recruiter, setRecruiter] = useState(false);
  const p = strings.preview;
  const shown = useMemo(() => previewPosts(posts, plan, { hideReplies: recruiter }), [posts, plan, recruiter]);
  const topicByPost = useMemo(() => new Map(posts.map((post, i) => [post.id, plan.csvPrimary[i] ?? -1] as const)), [posts, plan]);
  return (
    <section aria-labelledby="cleanup-preview" data-testid="cleanup-preview" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="cleanup-preview" className="text-xl font-bold">
            {p.heading}
          </h2>
          <p className="text-sm text-fg-muted">{p.description(shown.length)}</p>
        </div>
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <span>
            <span className="block font-semibold">{p.recruiter}</span>
            <span className="block text-fg-muted">{p.recruiterHint}</span>
          </span>
          <Switch checked={recruiter} onCheckedChange={setRecruiter} aria-label={p.recruiter} data-testid="recruiter-toggle" />
        </label>
      </div>
      {plan.deleteIds.length === 0 ? <p className="text-sm text-fg-muted">{p.nothingRemoved}</p> : null}
      {shown.length === 0 ? (
        <div className="rounded-card border border-line bg-surface p-6 text-center text-fg-muted">{p.empty}</div>
      ) : (
        <div className="mx-auto flex max-h-[38rem] w-full max-w-[40rem] flex-col divide-y divide-line overflow-y-auto rounded-card border border-line bg-surface" data-testid="preview-list" tabIndex={0}>
          {shown.map((post) => {
            const idx = topicByPost.get(post.id);
            const name = idx !== undefined && idx >= 0 ? plan.csvLabels[idx] : undefined;
            return (
              <PostCard
                key={post.id}
                post={post}
                owner={{ username: account.handle, displayName }}
                sourceId={account.sourceId}
                category={name ? { name, color: categoryColor(name) } : null}
                variant="row"
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
