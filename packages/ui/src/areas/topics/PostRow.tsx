import type { Mark, Post, Relevance } from "@erase/core";
import { memo, type KeyboardEvent } from "react";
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

/**
 * A post as a dense row (like X's timeline) with its keep or delete choice on the same line. Keeping is the quiet
 * default; a row marked for deletion gets a red button and a red edge. While focus is anywhere in the row, K keeps it and D deletes it.
 */
export const PostRow = memo(function PostRow({ post, owner, decision, own, category, relevance, onMark }: PostRowProps) {
  const t = strings.post;
  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement) return;
    const key = event.key.toLowerCase();
    if (key !== "k" && key !== "d") return;
    event.preventDefault();
    onMark(post.id, key === "k" ? "keep" : "delete");
  };
  const choice = (mark: Mark, label: string) => (
    <button
      type="button"
      aria-pressed={decision === mark}
      onClick={() => onMark(post.id, mark)}
      className={cn(
        "h-7 cursor-pointer px-3 text-xs font-semibold transition-colors first:rounded-s-full last:rounded-e-full",
        decision === mark
          ? mark === "delete"
            ? "bg-danger text-white"
            : "bg-surface-2 text-fg"
          : "bg-bg text-fg hover:bg-surface-2",
      )}
    >
      {label}
    </button>
  );
  const actions = (
    <>
      {own ? (
        <button
          type="button"
          onClick={() => onMark(post.id, null)}
          title={t.reset}
          aria-label={t.reset}
          className="cursor-pointer text-xs font-semibold text-accent hover:underline"
        >
          {t.resetShort}
        </button>
      ) : null}
      <div role="group" aria-label={t.group} aria-keyshortcuts="K D" title={own ? t.own : t.fromTopic} className="flex overflow-hidden rounded-full border border-line">
        {choice("keep", t.keep)}
        {choice("delete", t.delete)}
      </div>
    </>
  );
  return (
    <div
      data-testid="post-row"
      data-decision={decision}
      data-own={own ? "true" : "false"}
      onKeyDown={onKey}
      className={cn("border-b border-s-2 border-b-line", decision === "delete" ? "border-s-danger bg-danger/5" : "border-s-transparent")}
    >
      <PostCard post={post} owner={{ username: owner }} category={category ?? null} relevance={relevance ?? null} variant="row" actions={actions} />
    </div>
  );
});
