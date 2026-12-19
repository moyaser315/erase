import { BookOpen, Share2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, EmptyState, StatTile } from "../../components/index.ts";
import { useApp } from "../../state/index.ts";
import { PALETTE } from "../../theme/index.ts";
import { Chapters } from "./Chapters.tsx";
import { Chart, Panel, useChartTheme } from "./Chart.tsx";
import { deriveStory, localZone, storyLens, type StoryData, type StoryProject } from "./derive.ts";
import { erasChart, focusDonut, heatmapChart, kindsDonut, languagesChart, perYearChart, topicBars, wordsChart } from "./options.ts";
import { strings } from "./strings.ts";
import { buildTiles, summaryTiles, type TileSpec } from "./tiles.ts";
import { PostCard } from "../../components/index.ts";
import { AiSetupBanner } from "../../features/ai/index.ts";
import { ShareCardDialog } from "../../features/share-card/index.ts";

function Tiles({ tiles }: { tiles: TileSpec[] }) {
  return (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))]" data-testid="story-tiles">
      {tiles.map((tile) => (
        <StatTile key={tile.id} title={tile.title} value={tile.value} {...(tile.detail ? { detail: tile.detail } : {})} color={tile.color} />
      ))}
    </div>
  );
}

function Charts({ data, focusText }: { data: StoryData; focusText: string }) {
  const owner = useOwner();
  const source = useSource();
  const theme = useChartTheme();
  const c = strings.charts;
  const specs = useMemo(
    () => ({
      eras: erasChart(data, theme),
      topics: topicBars(data, theme),
      kinds: kindsDonut(data, theme),
      focus: focusDonut(data, theme),
      perYear: perYearChart(data, theme),
      heat: heatmapChart(data, theme),
      languages: languagesChart(data, theme),
      up: wordsChart(data.drift.rising.map((w) => ({ word: w.word, change: w.change })), PALETTE[2], theme),
      down: wordsChart(data.drift.falling.map((w) => ({ word: w.word, change: w.change })), PALETTE[1], theme),
    }),
    [data, theme],
  );
  const zone = useMemo(() => localZone(), []);
  return (
    <>
      {/* No chart at all when no topic clearly led for long enough: an empty timeline says nothing. */}
      {specs.eras ? (
        <Panel>
          <h2 className="text-xl font-extrabold">{strings.eras.title}</h2>
          <p className="mb-3 text-fg-muted">{strings.eras.description}</p>
          <Chart spec={specs.eras} title={strings.eras.title} testId="chart-eras" hideTitle />
        </Panel>
      ) : null}

      <Chapters data={data} owner={owner} {...source} />

      <div className="grid gap-4 min-[980px]:grid-cols-2">
        {specs.topics ? <Panel className="min-[980px]:col-span-2"><Chart spec={specs.topics} title={c.topics.title} testId="chart-topics" /></Panel> : null}
        <Panel className={specs.focus ? "" : "min-[980px]:col-span-2"}><Chart spec={specs.kinds} title={c.kinds.title} testId="chart-kinds" /></Panel>
        {specs.focus ? <Panel><Chart spec={specs.focus} title={c.focus.title(focusText)} testId="chart-focus" /></Panel> : null}
        {specs.perYear ? <Panel className="min-[980px]:col-span-2"><Chart spec={specs.perYear} title={c.perYear.title} testId="chart-per-year" /></Panel> : null}
        <Panel className="min-[980px]:col-span-2">
          <Chart spec={specs.heat} title={c.heatmap.title} testId="chart-heatmap" />
          <p className="mt-1 text-sm text-fg-muted">{strings.timeZoneNote(zone.name)}</p>
        </Panel>
        {specs.languages ? <Panel className="min-[980px]:col-span-2"><Chart spec={specs.languages} title={c.languages.title} testId="chart-languages" /></Panel> : null}
        <Panel className="min-[980px]:col-span-2" >
          <h3 className="text-base font-bold">{c.words.title}</h3>
          {specs.up || specs.down ? (
            <>
              <p className="mb-3 text-sm text-fg-muted">{c.words.description(data.drift.firstYear ?? 0, data.drift.lastYear ?? 0)}</p>
              <div className="grid gap-6 min-[980px]:grid-cols-2" data-testid="story-words">
                {specs.up ? <Chart spec={specs.up} title={c.words.up} testId="chart-words-up" /> : null}
                {specs.down ? <Chart spec={specs.down} title={c.words.down} testId="chart-words-down" /> : null}
              </div>
            </>
          ) : (
            <p className="py-4 text-fg-muted">{c.words.none}</p>
          )}
        </Panel>
      </div>
    </>
  );
}

function useOwner(): { username: string; displayName?: string | null } {
  const summary = useApp((s) => s.summary);
  return { username: summary?.handle ?? "", displayName: summary?.displayName ?? null };
}

function useSource(): { sourceId?: string } {
  const sourceId = useApp((s) => s.account?.sourceId);
  return sourceId ? { sourceId } : {};
}

function MostLiked({ data }: { data: StoryData }) {
  const owner = useOwner();
  const source = useSource();
  if (data.mostLiked.length === 0) return null;
  return (
    <section aria-labelledby="story-liked" data-testid="story-liked">
      <h2 id="story-liked" className="mb-3 text-xl font-extrabold">
        {strings.liked.title}
      </h2>
      <div className="grid gap-4 min-[980px]:grid-cols-3">
        {data.mostLiked.map((post) => (
          <PostCard key={post.id} post={post} owner={owner} {...source} category={data.categoryOf(post)} />
        ))}
      </div>
    </section>
  );
}

/** Your story: headline tiles, eras, chapters and charts. Updates by itself as AI topics arrive. */
export function StoryScreen({ offsetHours }: { offsetHours?: number } = {}) {
  const navigate = useNavigate();
  const summary = useApp((s) => s.summary);
  const analysis = useApp((s) => s.analysis);
  const project = useApp((s) => s.project);
  const [shareOpen, setShareOpen] = useState(false);

  const storyProject: StoryProject | null = useMemo(
    () => (project ? { taxonomy: project.taxonomy, labels: project.labels, merges: project.merges, renames: project.renames, llm_focus: project.llm_focus } : null),
    // Only the parts the story reads: other project edits (marks, brand) don't recompute it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project?.taxonomy, project?.labels, project?.merges, project?.renames, project?.llm_focus],
  );
  const data = useMemo(() => {
    if (analysis === null || analysis.archive.posts.length === 0) return null;
    const lens = storyLens(analysis, storyProject);
    return deriveStory(analysis.archive.posts, lens, storyProject, offsetHours ?? localZone().offsetHours);
  }, [analysis, storyProject, offsetHours]);
  const tiles = useMemo(() => (data ? buildTiles(data) : summary ? summaryTiles(summary) : []), [data, summary]);

  if (summary === null) {
    return (
      <div className="mx-auto max-w-5xl p-8" data-testid="area-story">
        <EmptyState
          icon={<BookOpen />}
          title={strings.noArchiveTitle}
          description={strings.noArchiveDescription}
          action={<Button onClick={() => navigate("/welcome")}>{strings.noArchiveAction}</Button>}
        />
      </div>
    );
  }
  if (analysis !== null && analysis.archive.posts.length === 0) {
    return (
      <div className="mx-auto max-w-5xl p-8" data-testid="area-story">
        <EmptyState icon={<BookOpen />} title={strings.noPostsTitle} description={strings.noPostsDescription} />
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-6 min-[980px]:p-8" data-testid="area-story">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">{strings.title}</h1>
          <p className="text-fg-muted">{strings.subtitle}</p>
        </div>
        <Button
          variant="secondary"
          disabled={data === null}
          onClick={() => setShareOpen(true)}
          data-testid="share-story"
        >
          <Share2 aria-hidden /> {strings.shareButton}
        </Button>
        <ShareCardDialog open={shareOpen} onOpenChange={setShareOpen} />
      </header>

      <AiSetupBanner />

      <Tiles tiles={tiles} />

      {data === null ? (
        <p role="status" className="rounded-card border border-line bg-surface p-6 text-center text-fg-muted" data-testid="story-loading">
          {strings.loading}
        </p>
      ) : (
        <>
          <Charts data={data} focusText={project?.llm_focus ?? ""} />
          <MostLiked data={data} />
        </>
      )}
    </div>
  );
}
