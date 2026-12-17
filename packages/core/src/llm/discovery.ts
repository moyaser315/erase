// Candidate topics: Ward groups over the centered vectors of posts that have a topic, each with the posts
// nearest its centroid. Reuses the core's own clustering (`buildLinkage`, `cutTree`), so a group is cut
// exactly as the category slider cuts.

import { CoreError } from "../errors.ts";
import { buildLinkage, cutTree, type BuildLinkageOptions } from "../cluster.ts";
import type { EmbeddedArchive } from "../pipeline.ts";
import { hasTopic } from "./rules.ts";
import type { LlmSettings } from "./settings.ts";
import type { DiscoveryGroup, TopicRules } from "./types.ts";
import { throwIfAborted, truncate } from "./util.ts";

/** What discovery reads from an embedded archive. */
export type DiscoveryInput = Pick<EmbeddedArchive, "archive" | "embeddedIndex" | "embeddedIds" | "vectors" | "dim">;

/**
 * Cuts the embedded posts that pass the no-topic rule into `settings.discoveryGroups` Ward groups (id 0 is the
 * largest), each with its `samplesPerGroup` most central texts cut to `sampleChars`.
 * Throws `discovery_too_few_posts` when fewer than two posts have a topic.
 */
export function discoverGroups(
  input: DiscoveryInput,
  rules: TopicRules,
  settings: Pick<LlmSettings, "discoveryGroups" | "samplesPerGroup" | "sampleChars">,
  options: BuildLinkageOptions & { signal?: AbortSignal } = {},
): DiscoveryGroup[] {
  const { archive, embeddedIndex, embeddedIds, vectors, dim } = input;
  const rows: number[] = [];
  embeddedIndex.forEach((postIndex, row) => {
    if (hasTopic(archive.posts[postIndex]!, rules)) rows.push(row);
  });
  const n = rows.length;
  if (n < 2) throw new CoreError("discovery_too_few_posts", "too few posts with a topic to discover categories");
  const sub = new Float64Array(n * dim);
  rows.forEach((row, i) => sub.set(vectors.subarray(row * dim, (row + 1) * dim), i * dim));
  throwIfAborted(options.signal);
  const cut = cutTree(buildLinkage(sub, dim, options), Math.min(settings.discoveryGroups, n));

  const members = new Map<number, number[]>();
  cut.forEach((g, i) => {
    const list = members.get(g);
    if (list === undefined) members.set(g, [i]);
    else list.push(i);
  });
  const groups: DiscoveryGroup[] = [];
  for (const id of [...members.keys()].sort((a, b) => a - b)) {
    const idx = members.get(id)!;
    const centroid = new Float64Array(dim);
    for (const i of idx) for (let d = 0; d < dim; d++) centroid[d]! += sub[i * dim + d]!;
    for (let d = 0; d < dim; d++) centroid[d]! /= idx.length;
    let norm = 0;
    for (let d = 0; d < dim; d++) norm += centroid[d]! * centroid[d]!;
    const scale = 1 / Math.max(Math.sqrt(norm), 1e-12);
    const similarity = new Map<number, number>();
    for (const i of idx) {
      let dot = 0;
      for (let d = 0; d < dim; d++) dot += sub[i * dim + d]! * centroid[d]! * scale;
      similarity.set(i, dot);
    }
    // Stable, most similar first.
    const nearest = [...idx].sort((a, b) => similarity.get(b)! - similarity.get(a)!).slice(0, settings.samplesPerGroup);
    groups.push({
      id,
      post_ids: idx.map((i) => embeddedIds[rows[i]!]!),
      samples: nearest.map((i) => truncate(archive.posts[embeddedIndex[rows[i]!]!]!.clean_text, settings.sampleChars)),
    });
  }
  return groups;
}
