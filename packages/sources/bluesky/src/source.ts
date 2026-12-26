import type { SourceDefinition } from "@erase/core";
import { blueskyCleanupMethods } from "./cleanup.ts";
import { BLUESKY_EXPORT_GUIDE } from "./guide.ts";
import { looksLikeBlueskyExport, parseBlueskyExport } from "./import.ts";
import { isBlueskyHandle, isBlueskyItemId, postUrl, profileUrl, REPOST_PREFIX } from "./ids.ts";

export const BLUESKY_HOSTS = ["bsky.app"] as const;

/** Bluesky as a source. Importer and links only; not registered in the app yet. */
export const blueskySource: SourceDefinition = {
  id: "bluesky",
  name: "Bluesky",
  hosts: BLUESKY_HOSTS,
  importer: {
    detect: looksLikeBlueskyExport,
    parse: (input, limits) => parseBlueskyExport(input, limits),
    guide: BLUESKY_EXPORT_GUIDE,
  },
  ids: {
    isItemId: (id) => isBlueskyItemId(id),
    isHandle: (handle) => isBlueskyHandle(handle),
  },
  links: {
    // A repost has no page of its own, so its id gives no link.
    itemUrl: (post, account) => (post.id.startsWith(REPOST_PREFIX) ? null : postUrl(account?.handle, post.id)),
    profileUrl,
  },
  kinds: { post: "post", reply: "reply", repost: "repost" },
  cleanup: blueskyCleanupMethods,
  exports: [],
};
