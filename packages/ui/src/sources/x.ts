import { X_HOSTS, xSource as definition } from "@erase/source-x";
import { XLogo } from "../components/post/XLogo.tsx";
import { ACCENT } from "../theme/tokens.ts";
import type { SourceUiDescriptor } from "./types.ts";

/** How the UI shows X. The rules (ids, links, hosts) come from `@erase/source-x`, so they live in one place. */
export const xSource: SourceUiDescriptor = {
  id: definition.id,
  name: definition.name,
  icon: XLogo,
  accent: ACCENT,
  enabled: true,
  hosts: X_HOSTS,
  isHandle: (h) => definition.ids.isHandle(h),
  isItemId: (id) => typeof id === "string" && definition.ids.isItemId(id),
  itemUrl: (handle, id) => definition.links.itemUrl({ id }, handle ? { handle } : null),
  profileUrl: (handle) => definition.links.profileUrl(handle),
};
