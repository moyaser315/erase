import { RELEVANCES, filterPosts, type PostKind, type PostSort, type Relevance } from "@erase/core";
import { ArrowLeft, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, EmptyState, Switch } from "../../components/index.ts";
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
        "h-7 cursor-pointer rounded-full border px-3 text-[13px] font-semibold transition-colors",
        pressed ? "border-accent bg-accent text-white" : "border-line bg-bg text-fg hover:bg-surface-2",
      )}
    >
      {children}
    </button>
  );
}

/** One topic: a compact header (name, one-line summary, delete switch), a sticky toolbar, then its posts as dense rows. */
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
  const scrollRef = useRef<HTMLDivElement>(null);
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

  const summary = t.summary({
    count: profile.count,
    share: strings.tile.share(profile.share),
    first: monthYear(profile.first),
    last: monthYear(profile.last),
    peakYear: profile.peak_year,
    peakCount: profile.per_year[profile.peak_year] ?? 0,
    likes: profile.likes,
  });

  return (
    <div ref={scrollRef} className="relative h-full overflow-auto" data-testid="area-topic">
      <header className="mx-auto flex w-full max-w-[52rem] flex-col gap-2 px-6 pb-3 pt-4">
        <Link to="/topics" className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {t.back}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: color }} />
            {renaming ? (
              <div className="max-w-md flex-1">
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
              <h1 dir="auto" className="min-w-0 break-words text-2xl font-black leading-tight tracking-tight" data-testid="topic-name">
                {profile.name}
              </h1>
            )}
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
              title={t.deleteTopicHint}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-full border py-1.5 pe-3.5 ps-2",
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
                <span className="text-sm font-bold">{t.deleteShort}</span>
                <span className={cn("text-xs font-semibold", deleting > 0 ? "text-danger" : "text-fg-muted")} data-testid="topic-deleting">
                  {deleting === 0 ? strings.tile.keeping : deleting === profile.count ? strings.tile.deletingAll(profile.count) : strings.tile.deletingSome(deleting, profile.count)}
                </span>
              </span>
            </label>
          ) : null}
        </div>
        <p className="text-sm text-fg-muted" data-testid="topic-stats">
          {summary}
          {hasFocus ? ` · ${t.fitsSummary(profile.relevance.keep, fitTotal)}` : ""}
        </p>
        {profile.description !== "" && !renaming ? (
          <p dir="auto" className="text-xs text-fg-muted">
            {profile.description}
          </p>
        ) : null}
      </header>
      {/* One toolbar that stays at the top while the posts scroll under it. */}
      <div className="sticky top-0 z-10 border-y border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[52rem] flex-wrap items-center gap-x-3 gap-y-2 px-6 py-2" role="search">
          <div className="min-w-48 flex-1">
            <SearchField
              inputRef={searchRef}
              value={topicQuery}
              onChange={ui.setTopicQuery}
              label={t.searchLabel}
              placeholder={t.searchPlaceholder}
              clearLabel={strings.search.clear}
            />
          </div>
          <div className="flex items-center gap-1" role="group" aria-label={t.kind}>
            {KINDS.map((k) => (
              <Chip key={k} pressed={kinds.includes(k)} onClick={() => ui.toggleKind(k)}>
                {t.kinds[k]}
              </Chip>
            ))}
          </div>
          {hasFocus ? (
            <div className="flex items-center gap-1" role="group" aria-label={t.focus}>
              {RELEVANCES.map((r: Relevance) => (
                <Chip key={r} pressed={relevance.includes(r)} onClick={() => ui.toggleRelevance(r)}>
                  {t.focusLevels[r]}
                </Chip>
              ))}
            </div>
          ) : null}
          <label className="flex items-center gap-2 text-sm text-fg-muted">
            <span className="sr-only">{t.sort}</span>
            <select
              value={sort}
              onChange={(e) => ui.setSort(e.target.value as PostSort)}
              className="h-8 cursor-pointer rounded-full border border-line bg-bg px-3 text-[13px] text-fg"
            >
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t.sortOptions[s]}
                </option>
              ))}
            </select>
          </label>
          <p role="status" className="ms-auto text-xs text-fg-muted" data-testid="shown-count">
            {t.shown(shown.length, profile.count)}
          </p>
          {filtered ? (
            <Button variant="ghost" size="sm" onClick={() => ui.resetTopicFilters()}>
              <X /> {t.clearFilters}
            </Button>
          ) : null}
        </div>
      </div>
      <PostList
        posts={shown}
        model={model}
        project={project}
        owner={owner}
        showTopic={false}
        label={t.list}
        onMark={act.markPost}
        scrollRef={scrollRef}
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
