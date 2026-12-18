import type { Mark, Post } from "@erase/core";
import { useEffect, useMemo, useRef } from "react";
import { toast } from "../../components/index.ts";
import { useApp, useAppActions } from "../../state/services.tsx";
import {
  buildModel,
  hideTopic,
  mergeTopics,
  renameTopic,
  setPostMark,
  setTopicMark,
  topicStatuses,
  type TopicModel,
  type TopicStatus,
} from "./model.ts";
import { strings } from "./strings.ts";

export interface TopicData {
  /** Null until the posts are ready. */
  model: TopicModel | null;
  statuses: Map<number, TopicStatus>;
  /** Handle of the account, without `@`. */
  owner: string;
  /** Reason there is nothing to show yet. */
  waiting: "account" | "analysis" | null;
}

/** The model of the open account, rebuilt when the project or analysis changes; keeps the sidebar counter live. */
export function useTopicData(): TopicData {
  const project = useApp((s) => s.project);
  const analysis = useApp((s) => s.analysis);
  const summary = useApp((s) => s.summary);
  const posts: readonly Post[] | null = analysis?.archive.posts ?? null;
  const model = useMemo(() => (project && posts ? buildModel(posts, project, analysis) : null), [project, posts, analysis]);
  const statuses = useMemo(() => (model && project ? topicStatuses(model, project) : new Map<number, TopicStatus>()), [model, project]);
  return {
    model,
    statuses,
    owner: project?.username || summary?.handle || "",
    waiting: project === null ? "account" : model === null ? "analysis" : null,
  };
}

/** Every change the topics screens make. Each is one undoable step with an "Undo" toast. */
export function useTopicActions(model: TopicModel | null) {
  const actions = useAppActions();
  const modelRef = useRef(model);
  modelRef.current = model;
  return useMemo(() => {
    const say = (message: string): void => {
      toast(message, { action: { label: strings.edit.undo, onClick: () => actions.undo() }, duration: 8000 });
    };
    return {
      /** Delete (or keep) every post of a topic. */
      markTopic(id: number, mark: Mark): void {
        const m = modelRef.current;
        if (m === null) return;
        const name = m.lens.names[id] ?? "";
        const count = m.profiles.find((p) => p.id === id)?.count ?? 0;
        actions.updateProject(mark === "delete" ? "Delete topic" : "Keep topic", (draft) => setTopicMark(m, draft, id, mark));
        say(mark === "delete" ? strings.marks.topicDelete(name, count) : strings.marks.topicKeep(name));
      },
      /** A post's own choice; `null` goes back to following its topic. */
      markPost(postId: string, mark: Mark | null): void {
        actions.updateProject(mark === "delete" ? "Delete post" : mark === "keep" ? "Keep post" : "Reset post", (draft) => setPostMark(draft, postId, mark));
        if (mark === "delete") say(strings.marks.postDelete);
      },
      /** Throws `CoreError` when core refuses the name. */
      rename(id: number, text: string): string {
        const m = modelRef.current!;
        let name = "";
        actions.updateProject("Rename topic", (draft) => {
          name = renameTopic(m, draft, id, text);
        });
        say(strings.edit.renamed(name));
        return name;
      },
      merge(source: number, target: number): void {
        const m = modelRef.current!;
        const a = m.lens.names[source] ?? "";
        const b = m.lens.names[target] ?? "";
        actions.updateProject("Merge topics", (draft) => mergeTopics(m, draft, source, target));
        say(strings.edit.merged(a, b));
      },
      hide(id: number): void {
        const m = modelRef.current!;
        const name = m.lens.names[id] ?? "";
        actions.updateProject("Hide topic", (draft) => hideTopic(m, draft, id));
        say(strings.edit.hidden(name));
      },
    };
  }, [actions]);
}

/** `/` focuses the given input unless something is already being typed in. */
export function useSlashFocus(target: { current: HTMLInputElement | null }): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      event.preventDefault();
      target.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [target]);
}
