import type { Mark, Post } from "@erase/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef, type ReactNode } from "react";
import { safeColor } from "../../theme/tokens.ts";
import { PostRow } from "./PostRow.tsx";
import type { TopicModel } from "./model.ts";
import type { ProjectState } from "@erase/core";

/**
 * Posts as cards in a virtualized list: only the cards in view exist, so a topic with thousands of posts
 * scrolls smoothly. `showTopic` adds each post's topic chip (for search across every topic).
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
}: {
  posts: readonly Post[];
  model: TopicModel;
  project: ProjectState;
  owner: string;
  showTopic: boolean;
  label: string;
  onMark(postId: string, mark: Mark | null): void;
  empty: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: posts.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 190,
    overscan: 6,
    getItemKey: (i) => posts[i]!.id,
  });
  if (posts.length === 0) return <div className="flex-1">{empty}</div>;
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-auto px-6 pb-8" data-testid="post-list" role="list" aria-label={label}>
      <div className="relative mx-auto w-full max-w-2xl" style={{ height: virtual.getTotalSize() }}>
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
              className="absolute left-0 top-0 w-full pb-3"
              style={{ transform: `translateY(${item.start}px)` }}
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
    </div>
  );
}
