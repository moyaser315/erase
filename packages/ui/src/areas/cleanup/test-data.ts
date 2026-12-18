// Test helpers only (never imported by the app): a real analysis of the synthetic archive, made-up labels and posts.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { FakeEmbedder, SourceRegistry, analyze, newProject, nullRecord, type Analysis, type PostLabel, type ProjectState } from "@erase/core";
import { xSource } from "@erase/source-x";

const FIXTURE = join(import.meta.dirname, "../../../../../fixtures/synthetic/small/data");

let cached: Promise<Analysis> | null = null;

/** Analysis of `fixtures/synthetic/small` with the hash-based fake embedder. Made-up posts only. */
export function syntheticAnalysis(): Promise<Analysis> {
  cached ??= (async () => {
    const files = new Map<string, string>();
    for (const name of readdirSync(FIXTURE)) files.set(`data/${name}`, readFileSync(join(FIXTURE, name), "utf8"));
    return analyze(files, { embedder: new FakeEmbedder(), sources: new SourceRegistry([xSource]), k: 6 });
  })();
  return cached;
}

export function freshProject(analysis: Analysis): ProjectState {
  return newProject({ k: 6, account_id: analysis.archive.account?.id ?? "", username: analysis.archive.account?.handle ?? "" });
}

/** Two AI topics, "Football" for posts with an even index and "Work" for the rest. */
export function withAiLabels(project: ProjectState, analysis: Analysis): ProjectState {
  project.taxonomy = {
    categories: [
      { name: "Football", description: "", group_ids: [], builtin: false },
      { name: "Work", description: "", group_ids: [], builtin: false },
    ],
    groups: [],
    provider: "test",
    model: "test",
  };
  project.labels = nullRecord<PostLabel>();
  analysis.archive.posts.forEach((p, i) => {
    project.labels[p.id] = { categories: [i % 2 === 0 ? "Football" : "Work"], has_topic: true, relevance: "keep", confidence: "high", source: "llm", error: null };
  });
  return project;
}
