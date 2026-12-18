import type { AreaDefinition } from "../types.ts";
import { TopicPage } from "./TopicPage.tsx";
import { TopicsScreen } from "./TopicsScreen.tsx";

export const area: AreaDefinition = {
  id: "topics",
  routes: [
    { path: "/topics", element: <TopicsScreen /> },
    { path: "/topics/:id", element: <TopicPage /> },
  ],
};
