import type { Mark, Post, Relevance } from "@erase/core";
import { memo } from "react";
import { PostCard } from "../../components/index.ts";
import { cn } from "../../lib/cn.ts";
import { strings } from "./strings.ts";

export interface PostRowProps {
  post: Post;
  owner: string;
  decision: Mark;
  /** True when the user chose for this post themselves. */
  own: boolean;
  category?: { name: string; color: string } | null;
  relevance?: Relevance | null;
  onMark(postId: string, mark: Mark | null): void;
}

/** A post card with its own keep or delete choice underneath. */
export const PostRow = memo(function PostRow({ post, owner, decision, own, category, relevance, onMark }: PostRowProps) {
  const t = strings.post;
  const choice = (mark: Mark, label: string) => (
    <button
      type="button"
      aria-pressed={decision === mark}
      onClick={() => onMark(post.id, mark)}
      className={cn(
        "h-8 cursor-pointer rounded-full border px-4 text-sm font-semibold transition-colors",
        decision === mark
          ? mark === "delete"
            ? "border-danger bg-danger text-white"
            : "border-keep bg-keep text-white"
          : "border-line bg-bg text-fg hover:bg-surface-2",
      )}
    >
      {label}
    </button>
  );
  return (
    <div data-testid="post-row" data-decision={decision} data-own={own ? "true" : "false"} className={cn("rounded-card", decision === "delete" && "bg-danger/5 ring-1 ring-danger/40")}>
      <PostCard post={post} owner={{ username: owner }} category={category ?? null} relevance={relevance ?? null} />
      <div role="group" aria-label={t.group} className="flex flex-wrap items-center gap-2 px-1 pb-2 pt-2">
        {choice("keep", t.keep)}
        {choice("delete", t.delete)}
        <span className="text-xs text-fg-muted">{own ? t.own : t.fromTopic}</span>
        {own ? (
          <button type="button" onClick={() => onMark(post.id, null)} className="cursor-pointer text-xs font-semibold text-accent hover:underline">
            {t.reset}
          </button>
        ) : null}
      </div>
    </div>
  );
});
