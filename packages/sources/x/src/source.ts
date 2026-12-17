import { isXHandle, isXId, postUrl } from "./ids.ts";
import { looksLikeXArchive, parseArchive } from "./archive.ts";
import { xCleanupMethods } from "./cleanup/methods.ts";
import { xExportFormats } from "./export-formats.ts";
import { X_EXPORT_GUIDE } from "./guide.ts";
import { X_HOSTS } from "./origins.ts";
import type { SourceDefinition } from "@erase/core";

/** X as a source: the importer, ids and links, the API cleanup and the exports back to X's own format. */
export const xSource: SourceDefinition = {
  id: "x",
  name: "X",
  hosts: X_HOSTS,
  importer: {
    detect: looksLikeXArchive,
    parse: (input, limits) => parseArchive(input, limits),
    guide: X_EXPORT_GUIDE,
  },
  ids: {
    isItemId: (id) => isXId(id),
    isHandle: (handle) => isXHandle(handle),
  },
  links: {
    itemUrl: (post, account) => postUrl(account?.handle, post.id),
    profileUrl: (handle) => (isXHandle(handle) ? `https://x.com/${handle}` : null),
  },
  kinds: { post: "post", reply: "reply", repost: "repost" },
  cleanup: xCleanupMethods,
  exports: xExportFormats,
};
