import { filterPosts } from "@erase/core";
import { Sparkles } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Badge, EmptyState } from "../../components/index.ts";
import { useApp } from "../../state/services.tsx";
import { EditDialogs, type EditDialog } from "./EditDialogs.tsx";
import { PostList } from "./PostList.tsx";
import { SearchField } from "./SearchField.tsx";
import { markKey } from "./model.ts";
import { strings } from "./strings.ts";
import { useTopicsStore } from "./store.ts";
import { TopicTile } from "./TopicTile.tsx";
import { useSlashFocus, useTopicActions, useTopicData } from "./use-topics.ts";

/** The topics grid, with a box to search every post. */
export function TopicsScreen() {
  const project = useApp((s) => s.project);
  const { model, statuses, owner, waiting } = useTopicData();
  const act = useTopicActions(model);
  const query = useTopicsStore((s) => s.globalQuery);
  const setQuery = useTopicsStore((s) => s.setGlobalQuery);
  const deferred = useDeferredValue(query);
  const searchRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchRef);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [dialog, setDialog] = useState<EditDialog>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const results = useMemo(
    () => (model && project && deferred.trim() !== "" ? filterPosts(model.posts, model.lens, project.labels, { query: deferred, sort: "newest" }) : null),
    [model, project, deferred],
  );

  if (waiting !== null || model === null || project === null) {
    return (
      <div data-testid="area-topics">
        <EmptyState
          title={waiting === "account" ? strings.noAccount : strings.loading}
          description={waiting === "account" ? strings.noAccountHint : strings.loadingHint}
        />
      </div>
    );
  }

  const onGridKey = (event: KeyboardEvent<HTMLUListElement>): void => {
    const keys: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
    const move = keys[event.key];
    if (!move) return;
    const links = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-tile-link]"));
    const at = links.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    let next = at;
    if (move[0] !== 0) next = at + move[0];
    else {
      // Up and down: the tile in the same column of the next row (columns = tiles on the first row).
      const top = links[0]!.getBoundingClientRect().top;
      const columns = Math.max(1, links.filter((l) => l.getBoundingClientRect().top === top).length);
      next = at + move[1] * columns;
    }
    links[Math.min(links.length - 1, Math.max(0, next))]?.focus();
  };

  const searching = deferred.trim() !== "";
  const real = model.profiles.filter((p) => !p.builtin).length;

  return (
    <div className="flex h-full flex-col" data-testid="area-topics">
      <header className="flex flex-col gap-4 px-6 pb-4 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-black tracking-tight">{strings.title}</h1>
            <p className="mt-1 max-w-2xl text-fg-muted">{strings.subtitle}</p>
          </div>
          <Badge className="gap-1.5 px-3 py-1" data-testid="topic-source">
            <Sparkles className="size-3.5" aria-hidden />
            {model.source === "ai" ? strings.aiBadge : strings.basicBadge}
          </Badge>
        </div>
        <SearchField
          inputRef={searchRef}
          value={query}
          onChange={setQuery}
          label={strings.search.label}
          placeholder={strings.search.placeholder}
          clearLabel={strings.search.clear}
        />
        {model.source === "clusters" ? <p className="text-sm text-fg-muted">{strings.basicHint}</p> : null}
        {searching && results ? (
          <p role="status" className="text-sm font-semibold" data-testid="search-count">
            {strings.search.results(results.length)}
          </p>
        ) : null}
      </header>

      {searching && results ? (
        <PostList
          posts={results}
          model={model}
          project={project}
          owner={owner}
          showTopic
          label={strings.search.list}
          onMark={act.markPost}
          empty={<EmptyState title={strings.search.none} description={strings.search.noneHint} />}
        />
      ) : real === 0 && model.profiles.length === 0 ? (
        <EmptyState title={strings.noPosts} description={strings.noPostsHint} />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-8">
          <ul
            onKeyDown={onGridKey}
            aria-label={strings.title}
            className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4"
            data-testid="topic-grid"
          >
            {model.profiles.map((profile) => (
              <TopicTile
                key={profile.id}
                model={model}
                profile={profile}
                status={statuses.get(profile.id) ?? { total: profile.count, deleting: 0, own: 0 }}
                canMark={markKey(model, profile.id) !== null}
                renaming={renaming === profile.id}
                dragging={dragging === profile.id}
                dropTarget={over === profile.id && dragging !== null && dragging !== profile.id}
                onToggleDelete={(all) => act.markTopic(profile.id, all ? "delete" : "keep")}
                onStartRename={() => setRenaming(profile.id)}
                onRename={(text) => {
                  act.rename(profile.id, text);
                  setRenaming(null);
                }}
                onCancelRename={() => setRenaming(null)}
                onMerge={() => setDialog({ kind: "merge", source: profile.id, target: null })}
                onHide={() => setDialog({ kind: "hide", id: profile.id })}
                onDragStart={() => setDragging(profile.id)}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
                onDragOver={() => setOver(profile.id)}
                onDragLeave={() => setOver((o) => (o === profile.id ? null : o))}
                onDrop={() => {
                  if (dragging !== null && dragging !== profile.id && !profile.builtin) setDialog({ kind: "merge", source: dragging, target: profile.id });
                  setDragging(null);
                  setOver(null);
                }}
              />
            ))}
          </ul>
        </div>
      )}
      <EditDialogs model={model} dialog={dialog} onClose={() => setDialog(null)} onMerge={act.merge} onHide={act.hide} />
    </div>
  );
}
