import type { CleanupMethod } from "@erase/core";

/**
 * Cleanup for Bluesky. Only guide-style methods exist for now.
 *
 * TODO (API method, not implemented): `com.atproto.repo.deleteRecord` (one record: `repo`, `collection`, `rkey`)
 * or `com.atproto.repo.applyWrites` with `delete` operations (up to 200 writes per call, which cuts requests), signed
 * in with an app password or OAuth on the user's own PDS. Ids are ready for it: a post or reply id is its record key
 * in `app.bsky.feed.post`; a repost id is `repost:` + the key in `app.bsky.feed.repost`.
 * Rate limits to honor (UNVERIFIED: recalled from https://docs.bsky.app/docs/advanced-guides/rate-limits, whose page
 * could not be fetched; read it again before implementing): writes are limited per account in points (create 3, update 2, delete 1 point):
 * 5,000 points per hour and 35,000 per day on the hosted PDS, plus per-IP limits on the API. A 429 answer carries
 * `ratelimit-reset`. Settings may only lower these, one request at a time, as for every source.
 */
export const blueskyExportCleanup: CleanupMethod = {
  id: "export",
  kind: "export",
  name: "Save a list",
  summary: "Saves the posts you chose as a list with links, so you can review them or delete them yourself on Bluesky.",
  setupSteps: ["Choose the posts to remove.", "Save the list as CSV or Markdown."],
  risks: ["Nothing is deleted from Bluesky by this step."],
};

export const blueskyManualCleanup: CleanupMethod = {
  id: "manual",
  kind: "manual",
  name: "Delete in the Bluesky app",
  summary: "Open each post from your list and delete it in the Bluesky app or website.",
  setupSteps: [
    "Save your list of posts first.",
    "Open a post from its link, press the three dots, and choose Delete post.",
    "To undo a repost or a like, press the repost or heart button again.",
  ],
  risks: ["Deleted posts cannot be brought back; keep your exported .car file as a backup."],
};

export const blueskyCleanupMethods: readonly CleanupMethod[] = [blueskyExportCleanup, blueskyManualCleanup];
