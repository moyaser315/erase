import type { ComponentType } from "react";
import { xSource } from "./x.ts";
import type { SourceUiDescriptor } from "./types.ts";

function soon(id: string, name: string): SourceUiDescriptor {
  const Icon: ComponentType<{ className?: string }> = () => null;
  return {
    id,
    name,
    icon: Icon,
    accent: "#8B98A5",
    enabled: false,
    hosts: [],
    isHandle: () => false,
    isItemId: () => false,
    itemUrl: () => null,
    profileUrl: () => null,
  };
}

/** Platforms in the order the "Choose a platform" step shows them. */
export const SOURCES: readonly SourceUiDescriptor[] = [
  xSource,
  soon("instagram", "Instagram"),
  soon("facebook", "Facebook"),
  soon("bluesky", "Bluesky"),
  soon("linkedin", "LinkedIn"),
  soon("reddit", "Reddit"),
];

export const DEFAULT_SOURCE_ID = "x";

export function getSource(id: string): SourceUiDescriptor {
  return SOURCES.find((s) => s.id === id) ?? xSource;
}

/** Hostnames of every enabled platform (what `openExternal` may open besides the docs hosts). */
export function sourceHosts(): string[] {
  return SOURCES.filter((s) => s.enabled).flatMap((s) => [...s.hosts]);
}
