import { RELEVANCES, filterPosts, type PostKind, type PostSort, type Relevance } from "@erase/core";
import { ArrowLeft, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, EmptyState, StatTile, Switch } from "../../components/index.ts";
import { cn } from "../../lib/cn.ts";
import { safeColor } from "../../theme/tokens.ts";
import { useApp } from "../../state/services.tsx";
import { EditDialogs, type EditDialog } from "./EditDialogs.tsx";
import { monthYear } from "./format.ts";
import { InlineRename } from "./InlineRename.tsx";
import { markKey, renameProblem, topicMark } from "./model.ts";
import { PostList } from "./PostList.tsx";
import { SearchField } from "./SearchField.tsx";
import { strings } from "./strings.ts";
import { useTopicsStore } from "./store.ts";
import { TopicMenu } from "./TopicMenu.tsx";
import { useSlashFocus, useTopicActions, useTopicData } from "./use-topics.ts";

const KINDS: PostKind[] = ["post", "reply", "repost"];
const SORTS: PostSort[] = ["newest", "oldest", "most liked"];

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick(): void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "h-8 cursor-pointer rounded-full border px-3.5 text-sm font-semibold transition-colors",
        pressed ? "border-accent bg-accent text-white" : "border-line bg-bg text-fg hover:bg-surface-2",
      )}
    >
      {children}
    </button>
  );
}

/** One topic: its numbers, a keep or delete switch for all of it, and its posts as cards. */
export function TopicPage() {
  const { id: idParam } = useParams();
  const id = Number(idParam);
  const navigate = useNavigate();
  const project = useApp((s) => s.project);
  const { model, statuses, owner, waiting } = useTopicData();
  const act = useTopicActions(model);
  const { topicQuery, kinds, relevance, sort } = useTopicsStore((s) => s);
  const ui = useTopicsStore.store.getState();
  const deferred = useDeferredValue(topicQuery);
  const searchRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchRef);
  const [renaming, setRenaming] = useState(false);
  const [dialog, setDialog] = useState<EditDialog>(null);

  useEffect(() => {
    useTopicsStore.store.getState().resetTopicFilters();
  }, [id]);

  const profile = model?.profiles.find((p) => p.id === id) ?? null;
  const shown = useMemo(
    () =>
      model && project && profile
        ? filterPosts(model.posts, model.lens, project.labels, { category: id, kinds, relevance, query: deferred, sort })
        : [],
    [model, project, profile, id, kinds, relevance, deferred, sort],
  );

  if (waiting !== null || model === null || project === null) {
    return (
      <div data-testid="area-topic">
        <EmptyState title={strings.loading} description={strings.loadingHint} />
      </div>
    );
  }
  if (profile === null || Number.isNaN(id)) {
    return (
      <div data-testid="area-topic">
        <EmptyState
          title={strings.page.notFound}
          description={strings.page.notFoundHint}
          action={
            <Button asChild>
              <Link to="/topics">{strings.page.back}</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const color = safeColor(model.colors.get(String(profile.id)));
  const canMark = markKey(model, id) !== null;
  const mark = topicMark(model, project, id);
  const t = strings.page;
  const hasFocus = RELEVANCES.some((r) => profile.relevance[r] > 0);
  const fitTotal = RELEVANCES.reduce((n, r) => n + profile.relevance[r], 0);
  const filtered = topicQuery.trim() !== "" || kinds.length > 0 || relevance.length > 0;
  const deleting = statuses.get(id)?.deleting ?? 0;

  return (
    <div className="flex h-full flex-col" data-testid="area-topic">
      <header className="flex flex-col gap-4 px-6 pb-3 pt-5">
        <Link to="/topics" className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {t.back}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span aria-hidden className="mt-2 size-4 shrink-0 rounded-full" style={{ background: color }} />
            <div className="min-w-0 flex-1">
              {renaming ? (
                <div className="max-w-md">
                  <InlineRename
                    initial={profile.name}
                    validate={(text) => renameProblem(model, id, text)}
                    onSave={(text) => {
                      act.rename(id, text);
                      setRenaming(false);
                    }}
                    onCancel={() => setRenaming(false)}
                  />
                </div>
              ) : (
                <h1 dir="auto" className="break-words text-3xl font-black leading-tight tracking-tight" data-testid="topic-name">
                  {profile.name}
                </h1>
              )}
              {profile.description !== "" && !renaming ? (
                <p dir="auto" className="mt-1 max-w-2xl text-fg-muted">
                  {profile.description}
                </p>
              ) : null}
            </div>
            {profile.builtin || renaming ? null : (
              <TopicMenu
                name={profile.name}
                onRename={() => setRenaming(true)}
                onMerge={() => setDialog({ kind: "merge", source: id, target: null })}
                onHide={() => setDialog({ kind: "hide", id })}
              />
            )}
          </div>
          {canMark ? (
            <label
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-card border px-4 py-3",
                mark === "delete" ? "border-danger/60 bg-danger/5" : "border-line bg-surface",
              )}
            >
              <Switch
                aria-label={t.deleteTopic}
                checked={mark === "delete"}
                onCheckedChange={(on) => act.markTopic(id, on ? "delete" : "keep")}
                className="data-[state=checked]:bg-danger"
              />
              <span className="flex flex-col leading-tight">
                <span className="font-bold">{t.deleteTopic}</span>
                <span className="max-w-60 text-xs text-fg-muted">{t.deleteTopicHint}</span>
                <span className={cn("mt-0.5 text-xs font-semibold", deleting > 0 ? "text-danger" : "text-fg-muted")} data-testid="topic-deleting">
                  {deleting === 0 ? strings.tile.keeping : deleting === profile.count ? strings.tile.deletingAll(profile.count) : strings.tile.deletingSome(deleting, profile.count)}
                </span>
              </span>
            </label>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="topic-stats">
          <StatTile title={t.stats.posts} value={strings.number(profile.count)} detail={strings.tile.share(profile.share) + " of all posts"} color={color} />
          <StatTile title={t.stats.since} value={monthYear(profile.first)} detail={`until ${monthYear(profile.last)}`} color={color} />
          <StatTile title={t.stats.peak} value={String(profile.peak_year)} detail={t.peakDetail(profile.per_year[profile.peak_year] ?? 0)} color={color} />
          <StatTile
            title={t.stats.likes}
            value={strings.number(profile.likes)}
            detail={t.likesDetail(profile.count === 0 ? 0 : profile.likes / profile.count)}
            color={color}
          />
          <StatTile
            title={t.stats.fits}
            value={hasFocus ? strings.number(profile.relevance.keep) : t.stats.fitsNone}
            detail={hasFocus ? t.fitsDetail(profile.relevance.keep, fitTotal) : undefined}
            color={color}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="search">
          <SearchField
            inputRef={searchRef}
            value={topicQuery}
            onChange={ui.setTopicQuery}
            label={t.searchLabel}
            placeholder={t.searchPlaceholder}
            clearLabel={strings.search.clear}
          />
          <div className="flex items-center gap-1.5" role="group" aria-label={t.kind}>
            {KINDS.map((k) => (
              <Chip key={k} pressed={kinds.includes(k)} onClick={() => ui.toggleKind(k)}>
                {t.kinds[k]}
              </Chip>
            ))}
          </div>
          {hasFocus ? (
            <div className="flex items-center gap-1.5" role="group" aria-label={t.focus}>
              {RELEVANCES.map((r: Relevance) => (
                <Chip key={r} pressed={relevance.includes(r)} onClick={() => ui.toggleRelevance(r)}>
                  {t.focusLevels[r]}
                </Chip>
              ))}
            </div>
          ) : null}
          <label className="flex items-center gap-2 text-sm text-fg-muted">
            {t.sort}
            <select
              value={sort}
              onChange={(e) => ui.setSort(e.target.value as PostSort)}
              className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-fg"
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t.sortOptions[s]}
                </option>
              ))}
            </select>
          </label>
          {filtered ? (
            <Button variant="ghost" size="sm" onClick={() => ui.resetTopicFilters()}>
              <X /> {t.clearFilters}
            </Button>
          ) : null}
        </div>
        <p role="status" className="text-sm text-fg-muted" data-testid="shown-count">
          {t.shown(shown.length, profile.count)}
        </p>
      </header>
      <PostList
        posts={shown}
        model={model}
        project={project}
        owner={owner}
        showTopic={false}
        label={t.list}
        onMark={act.markPost}
        empty={<EmptyState title={t.emptyFiltered} description={t.emptyFilteredHint} />}
      />
      <EditDialogs
        model={model}
        dialog={dialog}
        onClose={() => setDialog(null)}
        onMerge={(source, target) => {
          act.merge(source, target);
          navigate("/topics");
        }}
        onHide={(hid) => {
          act.hide(hid);
          navigate("/topics");
        }}
      />
    </div>
  );
}
