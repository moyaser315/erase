import type { AreaDefinition } from "../types.ts";
import { ReviewScreen } from "./ReviewScreen.tsx";

export const area: AreaDefinition = {
  id: "review",
  routes: [
    { path: "/review", element: <ReviewScreen /> },
  ],
};
