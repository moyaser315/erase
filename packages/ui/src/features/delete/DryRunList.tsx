import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef } from "react";
import type { PlannedStep, Post } from "@erase/core";
import { PostCard } from "../../components/index.ts";
import { strings } from "./strings.ts";

/**
 * The exact posts a run would delete, as cards, in a virtualized list (thousands are fine). Post text is shown as
 * React text, Arabic right to left. Under each card: the request a real run would send.
 */
export function DryRunList({
  steps,
  posts,
  owner,
  sourceId,
}: {
  steps: readonly PlannedStep[];
  posts: ReadonlyMap<string, Post>;
  owner: { username: string; displayName?: string | null };
  sourceId: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: steps.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 200,
    overscan: 4,
    getItemKey: (i) => steps[i]!.id,
    initialRect: { width: 640, height: 480 },
  });
  return (
    <div
      ref={scroller}
      className="max-h-[480px] overflow-auto rounded-card border border-line bg-surface-2 p-3"
      role="list"
      aria-label={strings.review.list}
      data-testid="dry-run-list"
      tabIndex={0}
    >
      <div className="relative mx-auto w-full max-w-xl" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((item) => {
          const step = steps[item.index]!;
          const post = posts.get(step.id);
          return (
            <div
              key={item.key}
              ref={virtual.measureElement}
              data-index={item.index}
              role="listitem"
              className="absolute left-0 top-0 w-full pb-3"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              {post !== undefined ? <PostCard post={post} owner={owner} sourceId={sourceId} /> : null}
              <p className="mt-1 px-1 text-xs text-fg-muted" dir="ltr">
                {strings.review.stepNote(step.action)}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
