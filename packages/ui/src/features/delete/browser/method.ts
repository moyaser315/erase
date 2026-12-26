import { planDeletion, totalDeletions, type CleanupMethod, type DeletionPricing } from "@erase/core";
import { DEFAULT_SPEED, postsPerDay, type DeletionSpeed } from "../../../areas/settings/deletion-speed.ts";

/** Sources whose website the browser deleter knows how to drive (the sidecar's `sources`). */
export const BROWSER_SOURCES: readonly string[] = ["x"];

/** The browser method: free, paced by the sidecar. It has no per-request cost, so its estimate is only time. */
export function browserMethod(sourceName: string, speed: DeletionSpeed = DEFAULT_SPEED): CleanupMethod {
  const pricing: DeletionPricing = {
    estimate(counts) {
      const total = totalDeletions(counts);
      return {
        method: "browser",
        counts,
        requests: { browser_action: total },
        unitPrices: {},
        costLowUsd: 0,
        costHighUsd: 0,
        pricesVerified: "",
        pricingUrl: "",
        durationS: (total / postsPerDay(speed)) * 86_400,
      };
    },
    describe: (kind) => (kind === "repost" ? "Open the repost and undo it in the browser" : "Open the post and delete it in the browser"),
    costOf: () => 0,
  };
  return {
    id: "browser",
    kind: "browser",
    name: "Browser",
    summary: `Deletes in a browser window on ${sourceName}, one post at a time.`,
    setupSteps: ["Sign in in the window that opens."],
    risks: ["Automating the website is against its terms and can get the account limited or suspended."],
    plan: (input) => planDeletion(input.selection, input.view, input.entries, pricing),
    estimate: (input) => planDeletion(input.selection, input.view, input.entries, pricing).estimate,
  };
}
