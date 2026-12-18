import type { AreaDefinition } from "../types.ts";
import { StoryScreen } from "./StoryScreen.tsx";

export const area: AreaDefinition = {
  id: "story",
  routes: [
    { path: "/story", element: <StoryScreen /> },
  ],
};
