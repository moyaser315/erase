// What a run would send, shown before it starts: requests, posts, characters, tokens and cost.

import { hostOf, type LlmSettings } from "./settings.ts";
import type { LlmConnection, LlmEstimate, LlmPrices } from "./types.ts";

export const NO_PRICES: LlmPrices = { input_usd_per_mtok: null, output_usd_per_mtok: null };

export interface EstimateInput {
  requests: number;
  posts: number;
  /** Characters (code points) of post text sent. */
  postChars: number;
  /** Characters of everything else sent: prompts and JSON framing. */
  promptChars: number;
  outputTokens: number;
}

/** Token counts from characters, and a cost when both prices are known. */
export function estimateRun(
  connection: Pick<LlmConnection, "base_url" | "local">,
  input: EstimateInput,
  settings: Pick<LlmSettings, "charsPerToken">,
  prices: LlmPrices = NO_PRICES,
): LlmEstimate {
  const inputTokens = Math.ceil((input.postChars + input.promptChars) / settings.charsPerToken);
  let cost: number | null = null;
  if (prices.input_usd_per_mtok !== null && prices.output_usd_per_mtok !== null) {
    cost = (inputTokens * prices.input_usd_per_mtok + input.outputTokens * prices.output_usd_per_mtok) / 1e6;
  }
  return {
    host: hostOf(connection.base_url),
    local: connection.local,
    requests: input.requests,
    posts: input.posts,
    characters: input.postChars,
    input_tokens: inputTokens,
    output_tokens: input.outputTokens,
    cost_usd: cost,
  };
}
