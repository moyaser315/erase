import type { ComponentType } from "react";

/** How the UI shows and links one platform. The refactor to `@erase/source-x` etc. points descriptors at the source packages. */
export interface SourceUiDescriptor {
  id: string;
  name: string;
  /** Short word for the logo in cards ("X", "Instagram"). */
  icon: ComponentType<{ className?: string }>;
  accent: string;
  /** False for platforms shown as "coming soon". */
  enabled: boolean;
  /** Hosts `openExternal` may open for this platform (exact hostnames, https only). */
  hosts: readonly string[];
  isHandle(handle: string | null | undefined): boolean;
  isItemId(id: string | null | undefined): boolean;
  /** Link to one post, or null unless handle and id both validate. */
  itemUrl(handle: string | null | undefined, id: string): string | null;
  profileUrl(handle: string | null | undefined): string | null;
}
