import { ArrowLeft, ArrowRight, ExternalLink, SkipForward, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Mark } from "@erase/core";
import { Button, EmptyState, PostCard, Progress } from "../../components/index.ts";
import { postLink } from "../../components/post/display.ts";
import { usePlatform } from "../../platform/context.tsx";
import { getSource } from "../../sources/registry.ts";
import { useApp, useAppActions } from "../../state/index.ts";
import { categoryColor } from "../../theme/index.ts";
import { cn } from "../../lib/cn.ts";
import { decisionsFor } from "../cleanup/plan.ts";
import type { ReviewItem } from "./queue.ts";
import { strings as t } from "./strings.ts";
import { useReviewStore } from "./store.ts";
import { useReviewBadge, useReviewData } from "./use-review.ts";

const EXIT_MS = 200;

/** Missing `matchMedia` (tests) counts as "reduce motion". */
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Posts the AI was unsure about, one big card at a time. Decisions are saved in the project as they are made. */
export function ReviewScreen() {
  const navigate = useNavigate();
  const platform = usePlatform();
  const actions = useAppActions();
  const project = useApp((s) => s.project);
  const account = useApp((s) => s.account);
  const { queue, postsById, pending, mode } = useReviewData();
  const analysis = useApp((s) => s.analysis);
  const skipped = useReviewStore((s) => s.skipped);
  const historyLength = useReviewStore((s) => s.history.length);
  const [exit, setExit] = useState<Mark | null>(null);
  const busy = useRef(false);
  useReviewBadge();

  const source = getSource(account?.sourceId ?? "x");
  const owner = { username: project?.username ?? account?.handle ?? "" };
  const current: ReviewItem | undefined = pending.find((item) => !skipped.includes(item.id));
  const post = current ? postsById.get(current.id) : undefined;
  const label = current && project && mode === "ai" ? project.labels[current.id] : undefined;
  const decided = queue.length - pending.length;

  const mark = useCallback(
    (value: Mark) => {
      if (!current || busy.current) return;
      const id = current.id;
      const previous = project && Object.hasOwn(project.post_marks, id) ? project.post_marks[id] : undefined;
      const commit = (): void => {
        actions.updateProject(null, (draft) => {
          draft.post_marks[id] = value;
        });
        useReviewStore.store.getState().push({ type: "mark", id, mark: value, previous });
        setExit(null);
        busy.current = false;
      };
      if (prefersReducedMotion()) {
        commit();
        return;
      }
      busy.current = true;
      setExit(value);
      window.setTimeout(commit, EXIT_MS);
    },
    [actions, current, project],
  );

  const skip = useCallback(() => {
    if (!current || busy.current) return;
    useReviewStore.store.getState().push({ type: "skip", id: current.id });
  }, [current]);

  const undo = useCallback(() => {
    if (busy.current) return;
    const step = useReviewStore.store.getState().pop();
    if (!step) return;
    if (step.type === "skip") {
      useReviewStore.store.getState().unskip(step.id);
      return;
    }
    actions.updateProject(null, (draft) => {
      if (step.previous === undefined) delete draft.post_marks[step.id];
      else draft.post_marks[step.id] = step.previous;
    });
  }, [actions]);

  const url = post ? postLink(source, owner.username, post) : null;
  const open = useCallback(() => {
    if (url !== null) void platform.openExternal(url).catch(() => undefined);
  }, [platform, url]);

  // Keys work anywhere on the screen except while typing or on a focused control.
  const handlers = useRef({ mark, skip, undo, open });
  handlers.current = { mark, skip, undo, open };
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const onControl = event.target instanceof HTMLElement && ["BUTTON", "A"].includes(event.target.tagName);
      const h = handlers.current;
      switch (event.key) {
        case "ArrowLeft":
          event.preventDefault();
          h.mark("delete");
          break;
        case "ArrowRight":
          event.preventDefault();
          h.mark("keep");
          break;
        case "u":
        case "U":
          event.preventDefault();
          h.undo();
          break;
        case "s":
        case "S":
          event.preventDefault();
          h.skip();
          break;
        case " ":
          if (onControl) return;
          event.preventDefault();
          h.open();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!project || (mode === "clusters" && queue.length === 0 && analysis && Object.keys(project.category_marks).length === 0)) {
    return (
      <Frame>
        <EmptyState
          title={t.noTopics.title}
          description={t.noTopics.body}
          action={<Button onClick={() => navigate("/topics")}>{t.noTopics.action}</Button>}
        />
      </Frame>
    );
  }
  if (queue.length === 0) {
    const loading = postsById.size === 0;
    return (
      <Frame>
        {loading ? (
          <EmptyState title={t.loading.title} description={t.loading.body} />
        ) : (
          <EmptyState
            title={t.nothing.title}
            description={t.nothing.body}
            action={<Button onClick={() => navigate("/cleanup")}>{t.nothing.action}</Button>}
          />
        )}
      </Frame>
    );
  }
  if (!current || !post) {
    if (pending.length > 0 && !post && current) return <Frame><EmptyState title={t.loading.title} description={t.loading.body} /></Frame>;
    if (pending.length > 0) {
      return (
        <Frame>
          <EmptyState
            title={t.skippedLeft.title}
            description={t.skippedLeft.body(pending.length)}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => useReviewStore.store.getState().clearSkipped()}>{t.skippedLeft.action}</Button>
                <Button variant="secondary" onClick={() => navigate("/cleanup")}>
                  {t.skippedLeft.later}
                </Button>
              </div>
            }
          />
        </Frame>
      );
    }
    const deleted = queue.filter((i) => project.post_marks[i.id] === "delete").length;
    return (
      <Frame>
        <EmptyState
          title={t.done.title}
          description={t.done.body(queue.length - deleted, deleted)}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="lg" onClick={() => navigate("/cleanup")}>
                {t.done.action}
              </Button>
              {historyLength > 0 && (
                <Button size="lg" variant="secondary" onClick={undo}>
                  <Undo2 aria-hidden /> {t.done.undoLast}
                </Button>
              )}
            </div>
          }
        />
      </Frame>
    );
  }

  const topic = label ? label.categories[0] : (current.topic ?? undefined);
  const outcome = (analysis ? decisionsFor(analysis, project).get(current.id) : undefined) ?? "keep";
  const detail =
    current.reason === "disagree" && current.conflict
      ? t.reasonDetail.disagree(current.conflict.deleteTopic, current.conflict.keepTopic)
      : current.reason === "disagree"
        ? ""
        : t.reasonDetail[current.reason];
  return (
    <Frame ownHeading>
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-12">
        <header className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h1 className="text-2xl font-extrabold">{t.title}</h1>
            <span className="font-semibold tabular-nums text-fg-muted" data-testid="review-progress">
              {t.progress(decided + 1, queue.length)}
            </span>
          </div>
          <Progress value={decided / queue.length} label={t.progressLabel} />
        </header>

        <div className="flex flex-col gap-1" data-testid="review-reason">
          <span className="w-fit rounded-full bg-borderline/15 px-3 py-1 text-sm font-bold text-borderline">{t.reasons[current.reason]}</span>
          <p className="text-sm text-fg-muted">
            {detail} {t.ifSkipped[outcome]}
          </p>
        </div>

        <div
          key={current.id}
          data-testid="review-card"
          className={cn(
            "motion-safe:transition-[transform,opacity] motion-safe:duration-200 motion-safe:ease-in",
            exit === "delete" && "-translate-x-[120%] -rotate-6 opacity-0",
            exit === "keep" && "translate-x-[120%] rotate-6 opacity-0",
          )}
        >
          <PostCard
            post={post}
            owner={owner}
            sourceId={source.id}
            category={topic ? { name: topic, color: categoryColor(topic) } : null}
            relevance={label?.relevance}
            className="px-7! py-6! shadow-lg [&_[data-testid=post-text]]:text-2xl! [&_[data-testid=post-text]]:leading-relaxed!"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Button variant="danger" size="lg" onClick={() => mark("delete")} data-testid="review-delete">
            <ArrowLeft aria-hidden /> {t.delete}
          </Button>
          <Button variant="keep" size="lg" onClick={() => mark("keep")} data-testid="review-keep">
            {t.keep} <ArrowRight aria-hidden />
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="ghost" size="sm" onClick={undo} disabled={historyLength === 0} data-testid="review-undo">
            <Undo2 aria-hidden /> {t.undo}
          </Button>
          <Button variant="ghost" size="sm" onClick={skip} data-testid="review-skip">
            <SkipForward aria-hidden /> {t.skip}
          </Button>
          {url !== null && (
            <Button variant="ghost" size="sm" onClick={open} data-testid="review-open">
              <ExternalLink aria-hidden /> {t.openOn(source.name)}
            </Button>
          )}
        </div>
        <p className="text-center text-xs text-fg-muted">{t.keysHint}</p>
      </div>
    </Frame>
  );
}

/** Every Review state has one level-1 heading: the card view shows its own, the others get a screen-reader one. */
function Frame({ children, ownHeading = false }: { children: React.ReactNode; ownHeading?: boolean }) {
  return (
    <div data-testid="area-review">
      {ownHeading ? null : <h1 className="sr-only">{t.title}</h1>}
      {children}
    </div>
  );
}
