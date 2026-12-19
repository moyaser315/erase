import type { Mark, Post, ProjectState } from "@erase/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { safeColor } from "../../theme/tokens.ts";
import { PostRow } from "./PostRow.tsx";
import type { TopicModel } from "./model.ts";

/**
 * Posts as dense rows in a virtualized list: only the rows in view exist, so a topic with thousands of posts
 * scrolls smoothly. `showTopic` adds each post's topic chip (for search across every topic).
 *
 * With `scrollRef` the list scrolls with that element (the whole page, so the header can scroll away);
 * without it the list scrolls on its own.
 */
export function PostList({
  posts,
  model,
  project,
  owner,
  showTopic,
  label,
  onMark,
  empty,
  scrollRef,
}: {
  posts: readonly Post[];
  model: TopicModel;
  project: ProjectState;
  owner: string;
  showTopic: boolean;
  label: string;
  onMark(postId: string, mark: Mark | null): void;
  empty: ReactNode;
  scrollRef?: RefObject<HTMLElement | null>;
}) {
  const own = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  // Where the list starts inside the shared scroller, so the virtualizer knows which rows are in view.
  useLayoutEffect(() => {
    if (!scrollRef) return;
    const update = (): void => {
      const scroller = scrollRef.current;
      const list = listRef.current;
      if (!scroller || !list) return;
      setMargin(list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (observer && scrollRef.current) observer.observe(scrollRef.current.firstElementChild ?? scrollRef.current);
    return () => observer?.disconnect();
  }, [scrollRef, posts.length]);
  const virtual = useVirtualizer({
    count: posts.length,
    getScrollElement: () => (scrollRef ? scrollRef.current : own.current),
    estimateSize: () => 120,
    overscan: 8,
    scrollMargin: scrollRef ? margin : 0,
    getItemKey: (i) => posts[i]!.id,
  });
  if (posts.length === 0) return <div className="flex-1">{empty}</div>;
  const offset = scrollRef ? margin : 0;
  const rows = (
    <div
      ref={listRef}
      className="relative mx-auto w-full max-w-[40rem] border-x border-t border-line bg-surface"
      style={{ height: virtual.getTotalSize() }}
      role="list"
      aria-label={label}
      data-testid="post-list"
    >
      {virtual.getVirtualItems().map((item) => {
        const post = posts[item.index]!;
        const topic = model.lens.primary[post.id];
        const name = topic === undefined ? null : model.lens.names[topic];
        const postLabel = Object.hasOwn(project.labels, post.id) ? project.labels[post.id]! : null;
        return (
          <div
            key={item.key}
            ref={virtual.measureElement}
            data-index={item.index}
            role="listitem"
            className="absolute left-0 top-0 w-full"
            style={{ transform: `translateY(${item.start - offset}px)` }}
          >
            <PostRow
              post={post}
              owner={owner}
              decision={model.decisions.get(post.id) ?? "keep"}
              own={Object.hasOwn(project.post_marks, post.id)}
              category={showTopic && name ? { name, color: safeColor(model.colors.get(String(topic))) } : null}
              relevance={postLabel?.relevance ?? null}
              onMark={onMark}
            />
          </div>
        );
      })}
    </div>
  );
  if (scrollRef) return <div className="px-6 pb-8">{rows}</div>;
  return (
    <div ref={own} className="min-h-0 flex-1 overflow-auto px-6 pb-8">
      {rows}
    </div>
  );
}
