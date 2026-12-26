import type { ReactNode } from "react";

export interface AreaRoute {
  /** Router path, e.g. `/topics/:id`. A trailing `/*` lets the area own its subroutes. */
  path: string;
  element: ReactNode;
}

/** What an area folder exports from its `index.tsx`. */
export interface AreaDefinition {
  id: "onboarding" | "story" | "topics" | "review" | "cleanup" | "profile" | "settings";
  /** Full-screen areas (onboarding) are shown without the sidebar. */
  fullScreen?: boolean;
  routes: AreaRoute[];
}
