// Parity with the Python prototype for the project file (version 2), browse, story and review,
// from the golden files in fixtures/golden (made from fixtures/synthetic/small by
// `uv run python scripts/make_golden.py --app-only`). They need no embedding model.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseArchive } from "../sources.ts";
import { aiLens, categoryProfiles, clusterLens, filterPosts, topicIds } from "../../src/browse.ts";
import { computeEras } from "../../src/insights.ts";
import { archiveFingerprint, loadProject, saveProject } from "../../src/project.ts";
import type { Mark, ProjectState } from "../../src/project.ts";
import {
  categorySummaries,
  decide,
  decideClusters,
  dropCategory,
  mergeCategories,
  renameCategory,
  reviewQueue,
  selectedForDeletion,
  unclassified,
} from "../../src/review.ts";
import { eraTopPost, highlights, hourWeekday, trends } from "../../src/story.ts";
import type { SourceArchive } from "../../src/sources/types.ts";
import { compareIds } from "../../src/util.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const GOLDEN = process.env.ERASE_GOLDEN_DIR ?? join(ROOT, "fixtures/golden");
const ARCHIVE = process.env.ERASE_ARCHIVE_DIR ?? join(ROOT, "fixtures/synthetic/small");
const READY = existsSync(join(GOLDEN, "project_v2.json")) && existsSync(join(ARCHIVE, "data"));

const text = (name: string) => readFileSync(join(GOLDEN, name), "utf8");
const golden = <T>(name: string): T => JSON.parse(text(name)) as T;
/** Plain JSON, so null-prototype records and Maps compare with the parsed golden data. */
const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));
const asObject = (m: ReadonlyMap<string, Mark>) => Object.fromEntries(m);

function loadArchive(): SourceArchive {
  const dir = join(ARCHIVE, "data");
  const files = new Map<string, string>();
  for (const f of readdirSync(dir)) if (f.endsWith(".js")) files.set(`data/${f}`, readFileSync(join(dir, f), "utf8"));
  return parseArchive(files);
}

describe.skipIf(!READY)("project file parity", () => {
  it("loads and saves the Python file byte for byte", () => {
    const original = text("project_v2.json");
    expect(saveProject(loadProject(original))).toBe(original);
  });

  it("reads version 1 files from both writers as the same version 2 bytes", () => {
    for (const name of ["project_v1_python", "project_v1_core"]) {
      expect(saveProject(loadProject(text(`${name}.json`)))).toBe(text(`${name}.v2.json`));
    }
  });

  it("fingerprints the archive like Python", () => {
    const archive = loadArchive();
    const state = loadProject(text("project_v2.json"));
    expect(archiveFingerprint(archive.posts)).toBe(state.fingerprint);
    expect(state.post_count).toBe(archive.posts.length);
  });
});

describe.skipIf(!READY)("browse, story and review parity", () => {
  const archive = READY ? loadArchive() : (null as unknown as SourceArchive);
  const posts = archive?.posts ?? [];
  const state: ProjectState = READY ? loadProject(text("project_v2.json")) : (null as unknown as ProjectState);
  const clusters = READY ? golden<Record<string, number>>("categories-k12.json") : {};
  const ids = posts.map((p) => p.id);

  it("browse: lens, profiles and every filter", () => {
    const g = golden<Record<string, any>>("browse.json");
    const lens = aiLens(posts, state);
    expect(plain(lens)).toEqual(g.lens);
    expect(topicIds(lens)).toEqual(g.topic_ids);
    expect(plain(categoryProfiles(posts, lens, state.labels))).toEqual(g.profiles);
    for (const q of g.queries) {
      expect(filterPosts(posts, lens, state.labels, q.filter).map((p) => p.id), JSON.stringify(q.filter)).toEqual(q.ids);
    }
    const byCluster = clusterLens(clusters, g.cluster_lens.names);
    expect(plain(byCluster)).toEqual(g.cluster_lens);
    expect(plain(categoryProfiles(posts, byCluster, {}))).toEqual(g.cluster_profiles);
  });

  it("story: eras, highlights, rhythm, trends and the best post of each era", () => {
    const g = golden<Record<string, any>>("story.json");
    const topics = topicIds(aiLens(posts, state));
    const primary = posts.map((p) => topics[p.id]!);
    const eras = computeEras(posts, primary);
    expect(eras).toEqual(g.eras);
    for (const [offset, expected] of Object.entries(g.highlights)) {
      expect(plain(highlights(posts, topics, eras, Number(offset))), `offset ${offset}`).toEqual(expected);
      expect(hourWeekday(posts, Number(offset)), `offset ${offset}`).toEqual(g.hour_weekday[offset]);
    }
    expect(plain(trends(posts, topics))).toEqual(g.trends);
    expect(eras.map((e) => eraTopPost(posts, topics, e)?.id ?? null)).toEqual(g.era_top);
  });

  it("review: decisions, summaries, queue and the rename, merge and hide edits", () => {
    const g = golden<Record<string, any>>("review.json");
    const decisions = decide(ids, state);
    expect(asObject(decisions)).toEqual(g.decisions);
    expect(selectedForDeletion(ids, decisions)).toEqual(g.selected);
    expect(plain(categorySummaries(state, 3))).toEqual(g.summaries);
    expect(reviewQueue(ids, state)).toEqual(g.review_queue);
    expect(unclassified(ids, state)).toEqual(g.unclassified);

    const edited = loadProject(text("project_v2.json"));
    renameCategory(edited, "Tech", "تقنية · tech");
    mergeCategories(edited, "Humor · نكت", "3ayesh el youm");
    const dropped = dropCategory(edited, "Faith · دين");
    const after = decide(ids, edited);
    expect(plain(edited.taxonomy)).toEqual(g.edited.taxonomy);
    expect(plain(edited.labels)).toEqual(g.edited.labels);
    expect(Object.keys(edited.labels).sort(compareIds)).toEqual(Object.keys(g.edited.labels));
    expect(plain(edited.llm_category_marks)).toEqual(g.edited.llm_category_marks);
    expect(dropped).toEqual(g.edited.dropped);
    expect(asObject(after)).toEqual(g.edited.decisions);
    expect(selectedForDeletion(ids, after)).toEqual(g.edited.selected);
  });

  it("review in cluster mode: the post mark, then the primary category's mark", () => {
    const g = golden<Record<string, any>>("review-clusters.json");
    const cats = new Map(ids.map((id) => [id, [clusters[id]!]]));
    expect(asObject(decideClusters(ids, cats, state))).toEqual(g.decisions);
  });
});
