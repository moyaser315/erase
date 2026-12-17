// Group naming (one request per group) and the taxonomy request (one request over every group name).
// The built-in `No topic` category is added here, by code, never by the model.

import type { LlmClient } from "./client.ts";
import { estimateRun, NO_PRICES } from "./estimate.ts";
import { NAMING_SYSTEM, namingMessage, taxonomyListing, taxonomySystem, TAXONOMY_SYSTEM_TEMPLATE_LENGTH } from "./prompts.ts";
import { GROUP_NAME_SCHEMA, taxonomySchema, taxonomyValidator, validateGroupName } from "./schema.ts";
import { providerId, type LlmSettings } from "./settings.ts";
import {
  NO_TOPIC,
  NO_TOPIC_DESCRIPTION,
  type Category,
  type DiscoveryGroup,
  type LlmConnection,
  type LlmEstimate,
  type LlmPrices,
  type LlmProgress,
  type NamedGroup,
  type Taxonomy,
} from "./types.ts";
import { mapPool, pyLen, throwIfAborted } from "./util.ts";

export interface NamingOptions {
  onProgress?: (progress: LlmProgress) => void;
  signal?: AbortSignal;
}

/** One request per group, in parallel up to the connection's concurrency. Result order follows `groups`. */
export async function nameGroups(
  groups: readonly DiscoveryGroup[],
  client: LlmClient,
  options: NamingOptions = {},
): Promise<NamedGroup[]> {
  let done = 0;
  return mapPool(
    groups,
    client.connection.concurrency,
    async (group) => {
      const reply = await client.completeJson(
        NAMING_SYSTEM,
        namingMessage(group.samples),
        GROUP_NAME_SCHEMA,
        validateGroupName,
        { name: "GroupNameReply", ...(options.signal === undefined ? {} : { signal: options.signal }) },
      );
      done++;
      options.onProgress?.({ stage: "name", done, total: groups.length });
      return {
        id: group.id,
        size: group.post_ids.length,
        name: reply.name,
        description: reply.description,
        coherent: reply.coherent,
      };
    },
    options.signal,
  );
}

/** One request over every group name; `No topic` is appended by code. */
export async function buildTaxonomy(
  groups: readonly NamedGroup[],
  client: LlmClient,
  settings: Pick<LlmSettings, "taxonomyMin" | "taxonomyMax">,
  options: NamingOptions = {},
): Promise<Taxonomy> {
  throwIfAborted(options.signal);
  const lo = Math.max(1, Math.min(settings.taxonomyMin, groups.length));
  const hi = Math.max(lo, settings.taxonomyMax);
  const reply = await client.completeJson(
    taxonomySystem(lo, hi),
    taxonomyListing(groups),
    taxonomySchema(
      groups.map((g) => g.id),
      lo,
      hi,
    ),
    taxonomyValidator(lo, hi),
    { name: "Taxonomy", ...(options.signal === undefined ? {} : { signal: options.signal }) },
  );
  const known = new Set(groups.map((g) => g.id));
  const categories: Category[] = reply.categories.map((c) => ({
    name: c.name,
    description: c.description,
    group_ids: [...new Set(c.group_ids.filter((id) => known.has(id)))].sort((a, b) => a - b),
    builtin: false,
  }));
  categories.push({ name: NO_TOPIC, description: NO_TOPIC_DESCRIPTION, group_ids: [], builtin: true });
  options.onProgress?.({ stage: "taxonomy", done: 1, total: 1 });
  return {
    categories,
    groups: [...groups],
    provider: providerId(client.connection),
    model: client.connection.model,
  };
}

/** Name every group, then merge the names into the taxonomy. */
export async function discoverTaxonomy(
  groups: readonly DiscoveryGroup[],
  client: LlmClient,
  settings: Pick<LlmSettings, "taxonomyMin" | "taxonomyMax">,
  options: NamingOptions = {},
): Promise<Taxonomy> {
  return buildTaxonomy(await nameGroups(groups, client, options), client, settings, options);
}

/** What naming and the taxonomy request send: the sample texts of every group. */
export function estimateNaming(
  groups: readonly DiscoveryGroup[],
  connection: LlmConnection,
  settings: Pick<LlmSettings, "charsPerToken" | "outputTokensPerCall">,
  prices: LlmPrices = NO_PRICES,
): LlmEstimate {
  const sampleChars = groups.reduce((sum, g) => sum + g.samples.reduce((s, t) => s + pyLen(t), 0), 0);
  // The taxonomy request sends about one line per group.
  const promptChars = pyLen(NAMING_SYSTEM) * groups.length + TAXONOMY_SYSTEM_TEMPLATE_LENGTH + 150 * groups.length;
  return estimateRun(
    connection,
    {
      requests: groups.length + 1,
      posts: groups.reduce((sum, g) => sum + g.samples.length, 0),
      postChars: sampleChars,
      promptChars,
      outputTokens: settings.outputTokensPerCall * (groups.length + 1),
    },
    settings,
    prices,
  );
}
